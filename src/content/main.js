import { UI } from './ui.js';
import { TranslationEngine } from './translationEngine.js';
import { initQuickTranslate, disableQuickTranslate } from './quickTranslate.js';
import { DomUtils } from './domUtils.js';
import { AIPopup } from './aiPopup.js';
import { TTS } from './tts.js';
import { Tooltip } from './tooltip.js';

// Guard against duplicate listener registration across frames
const __g = typeof window !== 'undefined' ? window : globalThis;

async function notifyBackground(type, payload = {}) {
  try {
    await chrome.runtime.sendMessage({ type, ...payload });
  } catch (error) {
    console.debug('Background notification skipped:', error);
  }
}

function getWordCount(texts = []) {
  return texts
    .join(' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
}

let persistentCompletionMonitor = null;
let persistentMonitorToken = 0;

function stopPersistentCompletionMonitor() {
  if (persistentCompletionMonitor) {
    clearInterval(persistentCompletionMonitor);
    persistentCompletionMonitor = null;
  }
  persistentMonitorToken += 1;
}

function startPersistentCompletionMonitor(startedPayload) {
  stopPersistentCompletionMonitor();
  const token = persistentMonitorToken;

  persistentCompletionMonitor = setInterval(async () => {
    if (token !== persistentMonitorToken) {
      return;
    }

    if (TranslationEngine.isTranslating() || TranslationEngine.getState() === 'stopping') {
      return;
    }

    const data = TranslationEngine.getTranslationData();
    stopPersistentCompletionMonitor();
    await notifyBackground('PAGE_TRANSLATION_FINISHED', {
      ...startedPayload,
      success: true,
      translatedCount: data.translatedTexts.length,
      wordCount: getWordCount(data.translatedTexts)
    });
  }, 500);
}

if (!__g.__WEBLANG_CS_INIT) {
  __g.__WEBLANG_CS_INIT = true;

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'PING') {
      sendResponse({ success: true, message: 'Content script is alive' });
      return;
    }

    if (msg.type === 'TRANSLATE_PAGE') {
      (async () => {
        const startedPayload = {
          mode: msg.mode || 'paragraph',
          sourceLang: msg.sourceLang || 'auto',
          targetLang: msg.targetLang || 'id',
          url: window.location.href,
          title: document.title
        };
        try {
          await notifyBackground('PAGE_TRANSLATION_STARTED', startedPayload);

          let result;
          if (msg.mode === 'paragraph') {
            result = await TranslationEngine.translateParagraphMode(
              msg.sourceLang || 'auto',
              msg.targetLang || 'id'
            );
          } else if (msg.mode === 'fullpage') {
            result = await TranslationEngine.translateFullPageMode(
              msg.sourceLang || 'auto',
              msg.targetLang || 'id'
            );
          } else {
            result = { success: false, error: 'Invalid translation mode' };
          }
          const data = TranslationEngine.getTranslationData();
          if (result?.success) {
            if (result?.keepAlive) {
              if (msg.mode === 'fullpage') {
                await notifyBackground('PAGE_TRANSLATION_ACTIVE', {
                  ...startedPayload,
                  translatedCount: data.translatedTexts.length,
                  wordCount: getWordCount(data.translatedTexts)
                });
              } else {
                startPersistentCompletionMonitor(startedPayload);
              }
            } else {
              await notifyBackground('PAGE_TRANSLATION_FINISHED', {
                ...startedPayload,
                success: true,
                translatedCount: data.translatedTexts.length,
                wordCount: getWordCount(data.translatedTexts)
              });
            }
          } else {
            await notifyBackground('PAGE_TRANSLATION_FINISHED', {
              ...startedPayload,
              success: false,
              stopped: !!result?.stopped,
              error: result?.error || 'Translation failed'
            });
          }
          sendResponse(result);
        } catch (error) {
          console.error('Translation error:', error);
          TranslationEngine.resetState();
          await notifyBackground('PAGE_TRANSLATION_FINISHED', {
            ...startedPayload,
            success: false,
            error: error.message
          });
          sendResponse({ success: false, error: error.message });
        }
      })();
      return true;
    }

    if (msg.type === 'STOP_TRANSLATION') {
      (async () => {
        stopPersistentCompletionMonitor();
        const data = TranslationEngine.getTranslationData();
        const result = TranslationEngine.stopTranslation();

        if (result?.finalized && (data.mode === 'fullpage' || data.mode === 'paragraph')) {
          if (data.mode === 'fullpage' && data.translatedTexts.length > 0) {
            await notifyBackground('PAGE_TRANSLATION_ACTIVE', {
              mode: data.mode || 'fullpage',
              sourceLang: data.sourceLang || 'auto',
              targetLang: data.targetLang || 'id',
              url: window.location.href,
              title: document.title,
              translatedCount: data.translatedTexts.length,
              wordCount: getWordCount(data.translatedTexts)
            });
          }

          await notifyBackground('PAGE_TRANSLATION_FINISHED', {
            mode: data.mode || 'paragraph',
            sourceLang: data.sourceLang || 'auto',
            targetLang: data.targetLang || 'id',
            url: window.location.href,
            title: document.title,
            success: false,
            stopped: true,
            error: 'Translation stopped'
          });
        }

        sendResponse({ success: true, message: 'Translation stopped', ...result });
      })();
      return true;
    }

    if (msg.type === 'GET_TRANSLATION_STATUS' || msg.action === 'getTranslationStatus') {
      const data = TranslationEngine.getTranslationData();
      sendResponse({
        success: true,
        isTranslating: TranslationEngine.isTranslating(),
        state: TranslationEngine.getState(),
        data
      });
      return;
    }

    if (msg.type === 'TRANSLATE_SELECTION') {
      (async () => {
        const selectedText = (msg.text || window.getSelection()?.toString() || '').trim();
        if (!selectedText) {
          sendResponse({ success: false, error: 'No text selected' });
          return;
        }

        try {
          const translation = await new Promise((resolve) => {
            chrome.runtime.sendMessage(
              {
                type: 'TRANSLATE_TEXT',
                text: selectedText,
                from: msg.sourceLang || 'auto',
                to: msg.targetLang || 'id'
              },
              (resp) => {
                if (chrome.runtime.lastError) {
                  resolve(null);
                  return;
                }
                resolve(resp?.translation || null);
              }
            );
          });

          if (!translation || translation === selectedText) {
            sendResponse({ success: false, error: 'Selection translation failed' });
            return;
          }

          UI.showNotification(translation, 'info');
          sendResponse({ success: true, translation });
        } catch (error) {
          sendResponse({ success: false, error: error.message });
        }
      })();
      return true;
    }

    if (msg.type === 'SET_QUICK_TRANSLATE') {
      try {
        const enabled = !!msg.enabled;
        chrome.storage.sync.set({ quickTranslateEnabled: enabled }, () => {
          try {
            if (enabled) initQuickTranslate();
            else disableQuickTranslate();
          } catch (e) {
            console.error('Quick translate toggle error:', e);
          }
          sendResponse({ success: true });
        });
      } catch (e) {
        console.error('Quick translate setup error:', e);
        sendResponse({ success: false });
      }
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

    if (msg.type === 'GET_TRANSLATION_STATS') {
      const data = TranslationEngine.getTranslationData();
      sendResponse({
        success: true,
        stats: {
          totalOriginal: data.originalTexts.length,
          totalTranslated: data.translatedTexts.length,
          mode: data.mode,
          sourceLang: data.sourceLang,
          targetLang: data.targetLang
        }
      });
      return;
    }

    if (msg.type === 'SHOW_AI_POPUP') {
      (async () => {
        try {
          if (!__g.__WEBLANG_AI_CSS_READY) {
            const cssInjectResult = await new Promise((resolve) => {
              chrome.runtime.sendMessage(
                { type: 'INJECT_CONTENT_CSS', file: 'styles/content/aiPopup.css' },
                (response) => {
                  if (chrome.runtime.lastError) {
                    resolve({ success: false, error: chrome.runtime.lastError.message });
                    return;
                  }
                  resolve(response || { success: false, error: 'No response' });
                }
              );
            });

            if (!cssInjectResult.success) {
              throw new Error(cssInjectResult.error || 'Failed to inject AI popup CSS');
            }

            __g.__WEBLANG_AI_CSS_READY = true;
          }

          const aiPopup = new AIPopup();
          await aiPopup.show(msg.result, msg.aiType, msg.targetLang);
          sendResponse({ success: true });
        } catch (e) {
          console.error('AI popup error:', e);
          sendResponse({ success: false, error: e.message });
        }
      })();
      return true;
    }

    if (msg.type === 'RESTORE_ORIGINAL') {
      try {
        stopPersistentCompletionMonitor();
        TranslationEngine.restoreOriginalText();
        DomUtils.resetProcessedElements();
        UI.updateTranslationColor();
        TTS.stop();
        Tooltip.disable();
        notifyBackground('PAGE_TRANSLATION_RESTORED', { url: window.location.href });
        sendResponse({ success: true, message: 'Original text restored' });
      } catch (e) {
        console.error('Restore error:', e);
        sendResponse({ success: false, error: e.message });
      }
      return;
    }

    if (msg.type === 'SPEAK_TEXT') {
      (async () => {
        try {
          await TTS.speak(msg.text, msg.lang || 'en');
          sendResponse({ success: true });
        } catch (e) {
          console.error('TTS error:', e);
          sendResponse({ success: false, error: e.message });
        }
      })();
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

  // Initialize UI and quick-translate on startup
  const initializeFeatures = () => {
    UI.updateTranslationColor();
    try {
      chrome.storage.sync.get(['quickTranslateEnabled'], (d) => {
        try {
          if (chrome.runtime.lastError) return;
          if (d.quickTranslateEnabled !== false) {
            initQuickTranslate();
          }
        } catch (e) {
          console.error('Quick translate initialization error:', e);
        }
      });
    } catch (e) {
      console.error('Error accessing storage during initialization:', e);
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initializeFeatures);
  } else {
    initializeFeatures();
  }

  // Reactively toggle quick-translate when the setting changes in another context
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
          } catch (e) {
            console.error('Quick translate storage change error:', e);
          }
        }, 100);
      }
    });
  } catch (e) {
    console.error('Error setting up storage listener:', e);
  }
}
