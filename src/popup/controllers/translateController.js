import { StorageUtils } from '../../common/storage.js';
import { RuntimeEvents } from '../../common/runtimeEvents.js';

function updateTranslateButton(state = 'idle') {
  const button = document.getElementById('translateBtn');
  if (!button) {
    return;
  }

  button.classList.remove('translating', 'stopping');

  if (state === 'translating') {
    button.textContent = 'Stop';
    button.classList.add('translating');
    button.disabled = false;
    return;
  }

  if (state === 'stopping') {
    button.textContent = 'Stopping...';
    button.classList.add('translating', 'stopping');
    button.disabled = true;
    return;
  }

  button.textContent = 'Translate';
  button.disabled = false;
}

function setControlsDisabled(disabled) {
  ['mode', 'sourceLang', 'targetLang', 'cleanupBtn', 'restoreBtn'].forEach((id) => {
    const element = document.getElementById(id);
    if (element) {
      element.disabled = disabled;
    }
  });
}

export function createTranslateController({ sendToContent, ensureContentScript, setStatus }) {
  let translateState = 'idle';
  let statusPollTimer = null;

  function applyUiState(nextState) {
    translateState = nextState;
    updateTranslateButton(nextState);
    setControlsDisabled(nextState !== 'idle');
  }

  async function checkTranslationStatus() {
    try {
      const ready = await ensureContentScript();
      if (!ready) {
        applyUiState('idle');
        return;
      }

      const response = await sendToContent({ action: 'getTranslationStatus' }, 1500);
      const isTranslating = !!response?.isTranslating;
      const progressMessage = response?.data?.progress?.message || '';
      const isStopping =
        response?.state === 'stopping' ||
        (isTranslating && /^Stopping/i.test(progressMessage));

      applyUiState(isStopping ? 'stopping' : isTranslating ? 'translating' : 'idle');

      if (progressMessage) {
        setStatus(progressMessage);
      }
    } catch {
      applyUiState('idle');
    }
  }

  async function stopTranslation() {
    applyUiState('stopping');
    setStatus('Stopping translation...');

    const response = await sendToContent({ type: 'STOP_TRANSLATION' });
    if (!response?.success) {
      applyUiState('idle');
      setStatus('Failed to stop translation');
      setTimeout(() => setStatus(''), 2500);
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
    const sourceLang = document.getElementById('sourceLang')?.value || 'auto';
    const targetLang = document.getElementById('targetLang')?.value || 'id';

    await StorageUtils.set({ sourceLang, targetLang, translationMode: mode });

    applyUiState('translating');
    setStatus('Starting translation...');

    const result = await sendToContent({
      type: 'TRANSLATE_PAGE',
      mode,
      sourceLang,
      targetLang,
    }, mode === 'fullpage' ? 20000 : 15000);

    if (result?.success && result?.keepAlive) {
      applyUiState('translating');
      setStatus('Translation active. Click Stop to stop.');
      return;
    }

    applyUiState('idle');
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
    document.getElementById('cleanupBtn')?.addEventListener('click', restoreOriginal);

    checkTranslationStatus();
    statusPollTimer = setInterval(checkTranslationStatus, 1200);
    chrome.runtime.onMessage.addListener((message) => {
      if (message?.type === RuntimeEvents.PAGE_TRANSLATION_STARTED) {
        applyUiState('translating');
        setStatus('Starting translation...');
      }

      if (message?.type === RuntimeEvents.PAGE_TRANSLATION_FINISHED) {
        applyUiState('idle');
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
        setStatus('');
      }
    });
  }

  return { bind };
}
