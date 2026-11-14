import { StorageUtils } from '../../common/storage.js';
import { RuntimeEvents } from '../../common/runtimeEvents.js';
import { setButtonLabel } from '../utils/buttonLabel.js';
import { t } from '../../common/i18n.js';

function updateTranslateButton(state = 'idle') {
  const button = document.getElementById('translateBtn');
  if (!button) {
    return;
  }

  button.classList.remove('translating', 'stopping');

  if (state === 'translating') {
    setButtonLabel(button, t('stopTranslation', 'Stop'));
    button.classList.add('translating');
    button.disabled = false;
    return;
  }

  if (state === 'stopping') {
    setButtonLabel(button, t('stoppingTranslation', 'Stopping...'));
    button.classList.add('translating', 'stopping');
    button.disabled = true;
    return;
  }

  setButtonLabel(button, t('translatePage', 'Translate'));
  button.disabled = false;
}

function setControlsDisabled(disabled) {
  ['mode', 'homeTranslationEngine', 'sourceLang', 'targetLang', 'restoreBtn'].forEach((id) => {
    const element = document.getElementById(id);
    if (element) {
      element.disabled = disabled;
    }
  });
}

const MODE_HINTS = {
  paragraph: ['modeHintParagraph', 'Keeps the original text and adds the translation below each paragraph.'],
  paragraphReplace: ['modeHintParagraphReplace', 'Replaces the text of each paragraph in the main content.'],
  fullpage: ['modeHintFullPage', 'Replaces the text of the whole page, including menus and buttons.'],
};

function updateModeHint() {
  const hint = document.getElementById('modeHint');
  if (!hint) return;
  const mode = document.getElementById('mode')?.value || 'paragraph';
  const bilingualSwitch = document.getElementById('bilingualSwitch');
  // The switch only affects paragraph mode.
  if (bilingualSwitch) bilingualSwitch.disabled = mode !== 'paragraph';
  const variant = mode === 'paragraph' && bilingualSwitch && !bilingualSwitch.checked ? 'paragraphReplace' : mode;
  const [key, fallback] = MODE_HINTS[variant] || MODE_HINTS.paragraph;
  hint.textContent = t(key, fallback);
}

/** Progress shown right under the Translate button. */
function updateProgress({ active, current = 0, total = 0, message = '' }) {
  const box = document.getElementById('translateProgress');
  if (!box) return;
  box.hidden = !active;
  if (!active) return;
  const done = total > 0 && current >= total;
  const ratio = total > 0 ? Math.min(1, current / total) : 0;
  const bar = document.getElementById('translateProgressBar');
  bar.style.width = `${Math.round(ratio * 100)}%`;
  box.classList.toggle('is-indeterminate', total === 0);
  box.classList.toggle('is-done', done);
  document.getElementById('translateProgressText').textContent = message;
  document.getElementById('translateProgressCount').textContent = total > 0 ? `${current}/${total}` : '';
}

export function createTranslateController({
  sendToContent,
  ensureContentScript,
  setStatus,
  getActiveTab,
}) {
  let translateState = 'idle';
  let activeTranslationTabId = null;
  let statusMisses = 0;

  function isTimeoutError(response) {
    return /Timeout waiting for content script response/i.test(response?.error || '');
  }

  function isTransientStatusError(response) {
    return (
      isTimeoutError(response) ||
      /Receiving end does not exist/i.test(response?.error || '') ||
      /No active tab/i.test(response?.error || '')
    );
  }

  function applyUiState(nextState) {
    translateState = nextState;
    updateTranslateButton(nextState);
    setControlsDisabled(nextState !== 'idle');
    if (nextState === 'idle') updateProgress({ active: false });
  }

  async function getSessionTabId() {
    if (activeTranslationTabId) {
      return activeTranslationTabId;
    }

    const tab = await getActiveTab?.();
    return tab?.id || null;
  }

  async function checkTranslationStatus() {
    try {
      const sessionTabId = await getSessionTabId();
      let response;

      if (sessionTabId) {
        response = await sendToContent(
          { type: 'GET_TRANSLATION_STATUS' },
          1500,
          sessionTabId
        );
      } else {
        const ready = await ensureContentScript();
        if (!ready) {
          if (translateState !== 'idle') {
            statusMisses += 1;
            if (statusMisses < 3) {
              return;
            }
          }

          activeTranslationTabId = null;
          applyUiState('idle');
          setStatus('');
          return;
        }

        response = await sendToContent({ type: 'GET_TRANSLATION_STATUS' }, 1500);
      }

      if (!response?.success && isTransientStatusError(response)) {
        if (translateState !== 'idle') {
          statusMisses += 1;
          if (statusMisses < 3) {
            return;
          }
        }
      } else {
        statusMisses = 0;
      }

      const isTranslating = !!response?.isTranslating;
      const progressMessage = response?.data?.progress?.message || '';
      const isStopping =
        response?.state === 'stopping' ||
        (isTranslating && /^Stopping/i.test(progressMessage));

      if (response?.success && sessionTabId) {
        activeTranslationTabId = sessionTabId;
      }

      applyUiState(isStopping ? 'stopping' : isTranslating ? 'translating' : 'idle');
      if (isTranslating) {
        const progress = response?.data?.progress || {};
        updateProgress({ active: true, current: progress.current, total: progress.total, message: progressMessage });
      }

      if (progressMessage) {
        setStatus(progressMessage);
      } else if (!isTranslating) {
        setStatus('');
        activeTranslationTabId = null;
      }
    } catch {
      if (translateState === 'idle') {
        setStatus('');
        activeTranslationTabId = null;
        applyUiState('idle');
      }
    }
  }

  async function stopTranslation() {
    applyUiState('stopping');
    setStatus('Stopping translation...');

    const sessionTabId = await getSessionTabId();
    const response = await sendToContent(
      { type: 'STOP_TRANSLATION' },
      5000,
      sessionTabId
    );
    if (!response?.success) {
      applyUiState('idle');
      setStatus('Failed to stop translation');
      setTimeout(() => setStatus(''), 2500);
      activeTranslationTabId = null;
      return;
    }

    if (response.finalized) {
      applyUiState('idle');
      setStatus('Translation stopped');
      setTimeout(() => setStatus(''), 1800);
      activeTranslationTabId = null;
    }
  }

  async function startTranslation() {
    const ready = await ensureContentScript();
    if (!ready) {
      setStatus('This page cannot be translated right now');
      setTimeout(() => setStatus(''), 2500);
      return;
    }

    const status = await sendToContent({ type: 'GET_TRANSLATION_STATUS' });
    if (status?.isTranslating) {
      await stopTranslation();
      return;
    }

    const mode = document.getElementById('mode')?.value || 'paragraph';
    const selectedEngine = document.getElementById('homeTranslationEngine')?.value || 'default';
    const translationEngine = selectedEngine;
    const sourceLang = document.getElementById('sourceLang')?.value || 'auto';
    const targetLang = document.getElementById('targetLang')?.value || 'id';
    const activeTab = await getActiveTab?.();
    activeTranslationTabId = activeTab?.id || null;
    statusMisses = 0;

    await StorageUtils.set({ sourceLang, targetLang, translationMode: mode, translationEngine });

    applyUiState('translating');
    setStatus('Starting translation...');
    updateProgress({ active: true, message: 'Starting translation...' });

    const result = await sendToContent({
      type: 'TRANSLATE_PAGE',
      mode,
      sourceLang,
      targetLang,
      translationEngine,
    }, 20000);

    if (result?.success && result?.keepAlive) {
      applyUiState('translating');
      setStatus(
        mode === 'fullpage'
          ? 'Live translation active. Open dropdowns or scroll. Click Stop when done.'
          : 'Translation active. Wait for updates or click Stop.'
      );
      return;
    }

    // Both modes keep working in the page after they start; a slow first
    // response is not a failure.
    if (isTimeoutError(result)) {
      applyUiState('translating');
      setStatus('Translation still running. Click Stop to stop.');
      return;
    }

    applyUiState('idle');
    activeTranslationTabId = null;
    if (result?.success) {
      setStatus('Translation complete!');
      setTimeout(() => setStatus(''), 2000);
      return;
    }

    if (result?.stopped) {
      setStatus('Translation stopped');
      setTimeout(() => setStatus(''), 1800);
      return;
    }

    setStatus('Translation failed: ' + (result?.error || 'Unknown error'));
    setTimeout(() => setStatus(''), 3000);
  }

  async function onTranslateClick() {
    if (translateState === 'translating') {
      await stopTranslation();
      return;
    }

    if (translateState === 'stopping') {
      return;
    }

    await startTranslation();
  }

  async function restoreOriginal() {
    const ready = await ensureContentScript();
    if (!ready) {
      setStatus('No active page translation found');
      setTimeout(() => setStatus(''), 2000);
      return;
    }

    setStatus('Restoring original text...');
    const response = await sendToContent({ type: 'RESTORE_ORIGINAL' });
    if (response?.success) {
      setStatus('Text restored!');
    } else {
      setStatus('Restore failed');
    }
    setTimeout(() => setStatus(''), 2000);
  }

  function bind() {
    document.getElementById('translateBtn')?.addEventListener('click', onTranslateClick);
    document.getElementById('restoreBtn')?.addEventListener('click', restoreOriginal);
    document.getElementById('mode')?.addEventListener('change', updateModeHint);
    document.getElementById('bilingualSwitch')?.addEventListener('change', updateModeHint);
    updateModeHint();

    checkTranslationStatus();
    chrome.runtime.onMessage.addListener((message) => {
      if (
        activeTranslationTabId &&
        message?.tabId &&
        message.tabId !== activeTranslationTabId
      ) {
        return;
      }

      if (message?.type === RuntimeEvents.PAGE_TRANSLATION_STARTED) {
        activeTranslationTabId = message.tabId || activeTranslationTabId;
        applyUiState('translating');
        setStatus('Starting translation...');
      }

      if (message?.type === RuntimeEvents.PAGE_TRANSLATION_PROGRESS) {
        const total = Number(message.total) || 0;
        const current = Number(message.current) || 0;
        const progress = total > 0 ? ` (${current}/${total})` : '';
        setStatus(`${message.message || 'Translating...'}${progress}`);
        if (translateState !== 'idle') {
          updateProgress({ active: true, current, total, message: message.message || 'Translating...' });
        }
      }

      if (message?.type === RuntimeEvents.PAGE_TRANSLATION_FINISHED) {
        applyUiState('idle');
        activeTranslationTabId = null;
        if (message.success) {
          setStatus('Translation complete!');
          setTimeout(() => setStatus(''), 2000);
        } else if (message.stopped) {
          setStatus('Translation stopped');
          setTimeout(() => setStatus(''), 1800);
        } else if (message.error) {
          setStatus('Translation failed: ' + message.error);
          setTimeout(() => setStatus(''), 3000);
        }
      }

      if (message?.type === RuntimeEvents.PAGE_TRANSLATION_RESTORED) {
        applyUiState('idle');
        activeTranslationTabId = null;
        setStatus('');
      }
    });
  }

  return { bind };
}
