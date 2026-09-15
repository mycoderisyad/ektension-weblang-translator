import { UI } from './ui.js';
import { TranslationEngine } from './translationEngine.js';
import { initQuickTranslate, disableQuickTranslate } from './quickTranslate.js';
import { TTS } from './tts.js';
import { Tooltip } from './tooltip.js';
import { createTranslationLifecycle } from './translationLifecycle.js';
import { getAnalysisContext } from './contentExtractor.js';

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
  isTranslating: () => TranslationEngine.isTranslating(),
  getState: () => TranslationEngine.getState(),
});

if (!__g.__WEBLANG_CS_INIT) {
  __g.__WEBLANG_CS_INIT = true;

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === 'PING') {
      sendResponse({ success: true, message: 'Content script is alive' });
      return;
    }

    if (msg.type === 'TRANSLATE_PAGE') {
      handleTranslatePage(msg, sendResponse);
      return true;
    }

    if (msg.type === 'STOP_TRANSLATION') {
      handleStopTranslation(msg, sendResponse);
      return true;
    }

    if (msg.type === 'GET_TRANSLATION_STATUS' || msg.action === 'getTranslationStatus') {
      sendResponse({
        success: true,
        isTranslating: TranslationEngine.isTranslating(),
        state: TranslationEngine.getState(),
        data: TranslationEngine.getTranslationData(),
      });
      return;
    }

    if (msg.type === 'TRANSLATE_SELECTION') {
      handleTranslateSelection(msg, sendResponse);
      return true;
    }

    if (msg.type === 'SET_QUICK_TRANSLATE') {
      handleSetQuickTranslate(msg, sendResponse);
      return true;
    }

    if (msg.action === 'updateTranslationColor' && msg.color) {
      UI.updateTranslationColor(msg.color);
      sendResponse({ success: true });
      return;
    }

    if (msg.type === 'GET_TRANSLATION_DATA') {
      sendResponse({ success: true, data: TranslationEngine.getTranslationData() });
      return;
    }

    if (msg.type === 'GET_ANALYSIS_CONTEXT') {
      const context = getAnalysisContext(msg.kind || 'page');
      sendResponse({
        success: Boolean(context.text),
        context,
        error: context.text ? '' : (context.kind === 'selection' ? 'No text selected' : 'No readable page content found'),
      });
      return;
    }

    if (msg.type === 'GET_TRANSLATION_STATS') {
      const data = TranslationEngine.getTranslationData();
      sendResponse({
        success: true,
        stats: {
          totalOriginal: data.originalTexts.length,
          totalTranslated: data.translatedTexts.length,
          mode: data.mode,
          sourceLang: data.sourceLang,
          targetLang: data.targetLang,
        },
      });
      return;
    }

    if (msg.type === 'RESTORE_ORIGINAL') {
      handleRestoreOriginal(sendResponse);
      return;
    }

    if (msg.type === 'SPEAK_TEXT') {
      handleSpeakText(msg, sendResponse);
      return true;
    }

    if (msg.type === 'STOP_TTS') {
      TTS.stop();
      sendResponse({ success: true });
      return;
    }

    if (msg.type === 'SET_TOOLTIP_MODE') {
      try {
        if (msg.enabled) Tooltip.enable();
        else Tooltip.disable();
        sendResponse({ success: true });
      } catch (e) {
        sendResponse({ success: false, error: e.message });
      }
      return;
    }

    sendResponse({ success: false, error: 'Unknown message type' });
  });

  initializeFeatures();
}

// ── Message Handlers ──────────────────────────────────────────────

async function handleTranslatePage(msg, sendResponse) {
  const startedPayload = {
    mode: msg.mode || 'paragraph',
    sourceLang: msg.sourceLang || 'auto',
    targetLang: msg.targetLang || 'id',
    url: window.location.href,
    title: document.title,
  };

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
      notifyBackground('PAGE_TRANSLATION_PROGRESS', {
        ...startedPayload,
        current,
        total,
        message,
      });
    };

    let result;
    if (msg.mode === 'paragraph') {
      result = await TranslationEngine.translateParagraphMode(msg.sourceLang || 'auto', msg.targetLang || 'id', onProgress);
    } else if (msg.mode === 'fullpage') {
      result = await TranslationEngine.translateFullPageMode(msg.sourceLang || 'auto', msg.targetLang || 'id', onProgress);
    } else {
      result = { success: false, error: 'Invalid translation mode' };
    }

    if (result?.success) {
      if (result.keepAlive) {
        if (msg.mode === 'fullpage' && !activeNotified) {
          activeNotified = true;
          await notifyBackground('PAGE_TRANSLATION_ACTIVE', translationLifecycle.buildTranslationPayload(startedPayload));
        }
      } else {
        await notifyBackground('PAGE_TRANSLATION_FINISHED', {
          ...translationLifecycle.buildTranslationPayload(startedPayload),
          success: true,
        });
      }
    } else {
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

async function handleStopTranslation(_msg, sendResponse) {
  translationLifecycle.stopCompletionMonitor();
  const data = TranslationEngine.getTranslationData();
  const result = TranslationEngine.stopTranslation();

  if (result?.finalized && (data.mode === 'fullpage' || data.mode === 'paragraph')) {
    if (data.mode === 'fullpage' && data.translatedTexts.length > 0) {
      await notifyBackground('PAGE_TRANSLATION_ACTIVE', translationLifecycle.buildTranslationPayload({
        mode: data.mode,
        sourceLang: data.sourceLang || 'auto',
        targetLang: data.targetLang || 'id',
        url: window.location.href,
        title: document.title,
      }));
    }

    await notifyBackground('PAGE_TRANSLATION_FINISHED', {
      mode: data.mode || 'paragraph',
      sourceLang: data.sourceLang || 'auto',
      targetLang: data.targetLang || 'id',
      url: window.location.href,
      title: document.title,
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

  try {
    const translation = await new Promise((resolve) => {
      chrome.runtime.sendMessage(
        { type: 'TRANSLATE_TEXT', text: selectedText, from: msg.sourceLang || 'auto', to: msg.targetLang || 'id' },
        (resp) => {
          if (chrome.runtime.lastError) { resolve(null); return; }
          resolve(resp?.translation || null);
        }
      );
    });

    if (!translation || translation === selectedText) {
      sendResponse({ success: false, error: 'Selection translation failed' });
      return;
    }

    sendResponse({ success: true, translation });
  } catch (error) {
    sendResponse({ success: false, error: error.message });
  }
}

function handleSetQuickTranslate(msg, sendResponse) {
  try {
    const enabled = !!msg.enabled;
    chrome.storage.sync.set({ quickTranslateEnabled: enabled }, () => {
      try {
        if (enabled) initQuickTranslate();
        else disableQuickTranslate();
      } catch { /* ignore toggle errors */ }
      sendResponse({ success: true });
    });
  } catch {
    sendResponse({ success: false });
  }
}

function handleRestoreOriginal(sendResponse) {
  try {
    translationLifecycle.stopCompletionMonitor();
    TranslationEngine.restoreOriginalText();
    UI.updateTranslationColor();
    TTS.stop();
    Tooltip.disable();
    notifyBackground('PAGE_TRANSLATION_RESTORED', { url: window.location.href });
    sendResponse({ success: true, message: 'Original text restored' });
  } catch (e) {
    sendResponse({ success: false, error: e.message });
  }
}

async function handleSpeakText(msg, sendResponse) {
  try {
    await TTS.speak(msg.text, msg.lang || 'en');
    sendResponse({ success: true });
  } catch (e) {
    sendResponse({ success: false, error: e.message });
  }
}

// ── Initialization ────────────────────────────────────────────────

function initializeFeatures() {
  UI.updateTranslationColor();

  try {
    chrome.storage.sync.get(['quickTranslateEnabled'], (data) => {
      try {
        if (chrome.runtime.lastError) return;
        if (data.quickTranslateEnabled !== false) initQuickTranslate();
      } catch { /* ignore */ }
    });
  } catch { /* ignore */ }

  // Reactively toggle quick-translate when settings change from another context
  let toggleTimeout = null;
  try {
    chrome.storage.onChanged.addListener((changes, namespace) => {
      if (namespace === 'sync' && changes.quickTranslateEnabled) {
        clearTimeout(toggleTimeout);
        toggleTimeout = setTimeout(() => {
          const enabled = changes.quickTranslateEnabled.newValue !== false;
          try {
            if (enabled) initQuickTranslate();
            else disableQuickTranslate();
          } catch { /* ignore */ }
        }, 100);
      }
    });
  } catch { /* ignore */ }
}
