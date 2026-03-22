import { StorageUtils } from '../../common/storage.js';
import { RuntimeEvents } from '../../common/runtimeEvents.js';

function updateTranslateButton(isTranslating) {
  const button = document.getElementById('translateBtn');
  if (!button) return;

  if (isTranslating) {
    button.textContent = 'Translating...';
    button.classList.add('translating');
    button.disabled = true;
    return;
  }

  button.textContent = 'Translate';
  button.classList.remove('translating');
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
  async function checkTranslationStatus() {
    try {
      const ready = await ensureContentScript();
      if (!ready) {
        updateTranslateButton(false);
        setControlsDisabled(false);
        return;
      }

      const response = await sendToContent({ action: 'getTranslationStatus' }, 1500);
      const isTranslating = !!response?.isTranslating;
      updateTranslateButton(isTranslating);
      setControlsDisabled(isTranslating);

      if (isTranslating) {
        const progress = response?.data?.progress || {};
        if (progress.message) {
          setStatus(progress.message);
        }
      }
    } catch {
      updateTranslateButton(false);
      setControlsDisabled(false);
    }
  }

  async function onTranslateClick() {
    const ready = await ensureContentScript();
    if (!ready) {
      setStatus('This page cannot be translated right now');
      setTimeout(() => setStatus(''), 2500);
      return;
    }

    const status = await sendToContent({ type: 'GET_TRANSLATION_STATUS' });
    if (status?.isTranslating) {
      return;
    }

    const mode = document.getElementById('mode')?.value || 'paragraph';
    const sourceLang = document.getElementById('sourceLang')?.value || 'auto';
    const targetLang = document.getElementById('targetLang')?.value || 'id';

    await StorageUtils.set({ sourceLang, targetLang, translationMode: mode });

    updateTranslateButton(true);
    setControlsDisabled(true);
    setStatus('Starting translation...');

    const result = await sendToContent({ type: 'TRANSLATE_PAGE', mode, sourceLang, targetLang });

    updateTranslateButton(false);
    setControlsDisabled(false);
    if (result?.success) {
      setStatus('Translation complete!');
      setTimeout(() => setStatus(''), 2000);
      return;
    }

    setStatus('Translation failed: ' + (result?.error || 'Unknown error'));
    setTimeout(() => setStatus(''), 3000);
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
    chrome.runtime.onMessage.addListener((message) => {
      if (message?.type === RuntimeEvents.PAGE_TRANSLATION_STARTED) {
        updateTranslateButton(true);
        setControlsDisabled(true);
        setStatus('Starting translation...');
      }

      if (message?.type === RuntimeEvents.PAGE_TRANSLATION_FINISHED) {
        updateTranslateButton(false);
        setControlsDisabled(false);
        if (message.success) {
          setStatus('Translation complete!');
          setTimeout(() => setStatus(''), 2000);
        } else if (message.error) {
          setStatus('Translation failed: ' + message.error);
          setTimeout(() => setStatus(''), 3000);
        }
      }

      if (message?.type === RuntimeEvents.PAGE_TRANSLATION_RESTORED) {
        updateTranslateButton(false);
        setControlsDisabled(false);
        setStatus('');
      }
    });
  }

  return { bind };
}
