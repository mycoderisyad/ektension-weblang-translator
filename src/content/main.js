import { UI } from './ui.js';
import { TranslationEngine } from './translationEngine.js';
import { initQuickTranslate, disableQuickTranslate } from './quickTranslate.js';
import { TTS } from './tts.js';
import { Tooltip } from './tooltip.js';
import { createTranslationLifecycle } from './translationLifecycle.js';
import { getAnalysisContext } from './contentExtractor.js';
import { sendRuntimeMessage } from './translationEngine/api.js';
import { DEFAULT_SOURCE_LANG, DEFAULT_TARGET_LANG } from '../common/storage.js';

const __g = typeof window !== 'undefined' ? window : globalThis;

async function notifyBackground(type, payload = {}) {
  try {
    await chrome.runtime.sendMessage({ type, ...payload });
  } catch {
    // Extension context may have been invalidated — safe to ignore.
  }
}

const translationLifecycle = createTranslationLifecycle({
  notifyBackground,
  getTranslationData: () => TranslationEngine.getTranslationData(),
});

// Guards against a second injection into the same page. After an extension
// reload Chrome gives the re-injected script a fresh isolated world, so the
// flag does not carry over (verified in Chrome 148 with a reload + re-inject probe).
if (!__g.__WEBLANG_CS_INIT) {
  __g.__WEBLANG_CS_INIT = true;

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    switch (msg?.type) {
      case 'PING':
        sendResponse({ success: true, message: 'Content script is alive' });
        return false;

      case 'TRANSLATE_PAGE':
        handleTranslatePage(msg, sendResponse);
        return true;

      case 'STOP_TRANSLATION':
        handleStopTranslation(sendResponse);
        return true;

      case 'GET_TRANSLATION_STATUS':
        sendResponse({
          success: true,
          isTranslating: TranslationEngine.isTranslating(),
          state: TranslationEngine.getState(),
          data: TranslationEngine.getTranslationData(),
        });
        return false;

      case 'TRANSLATE_SELECTION':
        handleTranslateSelection(msg, sendResponse);
        return true;

      case 'SET_QUICK_TRANSLATE':
        setQuickTranslate(!!msg.enabled);
        sendResponse({ success: true });
        return false;

      case 'UPDATE_TRANSLATION_COLOR':
        if (msg.color) UI.updateTranslationColor(msg.color);
        sendResponse({ success: true });
        return false;

      case 'GET_TRANSLATION_DATA':
        sendResponse({
          success: true,
          data: TranslationEngine.getTranslationData(),
          page: { url: window.location.href, title: document.title },
        });
        return false;

      case 'GET_ANALYSIS_CONTEXT':
        sendResponse(handleAnalysisContext(msg));
        return false;

      case 'RESTORE_ORIGINAL':
        handleRestoreOriginal(sendResponse);
        return false;

      case 'SET_TOOLTIP_MODE':
        if (msg.enabled) Tooltip.enable();
        else Tooltip.disable();
        sendResponse({ success: true });
        return false;

      default:
        sendResponse({ success: false, error: 'Unknown message type' });
        return false;
    }
  });

  initializeFeatures();
}

// ── Message Handlers ──────────────────────────────────────────────

function pagePayload(base) {
  return {
    mode: base.mode || 'paragraph',
    sourceLang: base.sourceLang || DEFAULT_SOURCE_LANG,
    targetLang: base.targetLang || DEFAULT_TARGET_LANG,
    url: window.location.href,
    title: document.title,
  };
}

async function handleTranslatePage(msg, sendResponse) {
  const startedPayload = pagePayload(msg);
  const { sourceLang, targetLang, mode } = startedPayload;

  try {
    await notifyBackground('PAGE_TRANSLATION_STARTED', startedPayload);

    let lastProgressSentAt = 0;
    let activeNotified = false;
    const onProgress = (current, total, message) => {
      if (!activeNotified && current > 0) {
        activeNotified = true;
        notifyBackground('PAGE_TRANSLATION_ACTIVE', translationLifecycle.buildTranslationPayload(startedPayload));
      }
      const now = Date.now();
      if (now - lastProgressSentAt < 180 && current < total) return;
      lastProgressSentAt = now;
      notifyBackground('PAGE_TRANSLATION_PROGRESS', { ...startedPayload, current, total, message });
    };

    const options = { translationEngine: msg.translationEngine };
    let result;
    if (mode === 'paragraph') {
      result = await TranslationEngine.translateParagraphMode(sourceLang, targetLang, onProgress, options);
    } else if (mode === 'fullpage') {
      result = await TranslationEngine.translateFullPageMode(sourceLang, targetLang, onProgress, options);
    } else {
      result = { success: false, error: 'Invalid translation mode' };
    }

    if (result?.success && !result.keepAlive) {
      await notifyBackground('PAGE_TRANSLATION_FINISHED', {
        ...translationLifecycle.buildTranslationPayload(startedPayload),
        success: true,
      });
    } else if (!result?.success && !result?.superseded) {
      // A superseded start must not end the session that replaced it.
      await notifyBackground('PAGE_TRANSLATION_FINISHED', {
        ...startedPayload,
        success: false,
        stopped: !!result?.stopped,
        error: result?.error || 'Translation failed',
      });
    }

    sendResponse(result);
  } catch (error) {
    TranslationEngine.resetState();
    await notifyBackground('PAGE_TRANSLATION_FINISHED', {
      ...startedPayload,
      success: false,
      error: error.message,
    });
    sendResponse({ success: false, error: error.message });
  }
}

async function handleStopTranslation(sendResponse) {
  const data = TranslationEngine.getTranslationData();
  const wasRunning = TranslationEngine.isTranslating();
  const result = TranslationEngine.stopTranslation();

  if (wasRunning) {
    const payload = pagePayload(data);
    if (data.translatedTexts.length > 0) {
      await notifyBackground('PAGE_TRANSLATION_ACTIVE', translationLifecycle.buildTranslationPayload(payload));
    }
    await notifyBackground('PAGE_TRANSLATION_FINISHED', {
      ...payload,
      success: false,
      stopped: true,
      error: 'Translation stopped',
    });
  }

  sendResponse({ success: true, message: 'Translation stopped', ...result });
}

async function handleTranslateSelection(msg, sendResponse) {
  const selectedText = (msg.text || window.getSelection()?.toString() || '').trim();
  if (!selectedText) {
    sendResponse({ success: false, error: 'No text selected' });
    return;
  }

  const response = await sendRuntimeMessage({
    type: 'TRANSLATE_TEXT',
    text: selectedText,
    from: msg.sourceLang || DEFAULT_SOURCE_LANG,
    to: msg.targetLang || DEFAULT_TARGET_LANG,
  });
  if (!response?.success || !response.translation) {
    sendResponse({ success: false, error: response?.error || 'Selection translation failed' });
    return;
  }
  sendResponse({ success: true, translation: response.translation, identical: !!response.identical });
}

function handleAnalysisContext(msg) {
  try {
    const context = getAnalysisContext(msg.kind || 'page');
    if (context.text) return { success: true, context };
    return {
      success: false,
      context,
      code: context.kind === 'selection' ? 'no_selection' : 'no_content',
      error: context.kind === 'selection' ? 'No text selected' : 'No readable page content found',
    };
  } catch (error) {
    return { success: false, code: 'extract_failed', error: error?.message || 'Could not read this page' };
  }
}

function handleRestoreOriginal(sendResponse) {
  try {
    TranslationEngine.restoreOriginalText();
    UI.updateTranslationColor();
    TTS.stop();
    notifyBackground('PAGE_TRANSLATION_RESTORED', { url: window.location.href });
    sendResponse({ success: true, message: 'Original text restored' });
  } catch (e) {
    sendResponse({ success: false, error: e.message });
  }
}

function setQuickTranslate(enabled) {
  try {
    if (enabled) initQuickTranslate();
    else disableQuickTranslate();
  } catch {
    // Ignore toggle errors on pages that block our UI.
  }
}

// ── Initialization ────────────────────────────────────────────────

function initializeFeatures() {
  UI.updateTranslationColor();

  try {
    chrome.storage.sync.get(['quickTranslateEnabled'], (data) => {
      if (chrome.runtime.lastError) return;
      if (data.quickTranslateEnabled !== false) setQuickTranslate(true);
    });
  } catch { /* ignore */ }

  // Reactively toggle quick-translate when settings change from another context
  let toggleTimeout = null;
  try {
    chrome.storage.onChanged.addListener((changes, namespace) => {
      if (namespace === 'sync' && changes.quickTranslateEnabled) {
        clearTimeout(toggleTimeout);
        toggleTimeout = setTimeout(() => {
          setQuickTranslate(changes.quickTranslateEnabled.newValue !== false);
        }, 100);
      }
    });
  } catch { /* ignore */ }
}
