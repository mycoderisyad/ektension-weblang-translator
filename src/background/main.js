import { StorageUtils } from "../common/storage.js";
import { RateLimiter } from "../common/rateLimiter.js";
import { TranslationHistory, isValidHistoryUrl } from "../common/history.js";
import { ExportUtils } from "./export.js";
import { UniversalTranslator } from "./translator.js";
import { GeminiAI } from "./aiService.js";
import {
  DEFAULT_GEMINI_TTS_VOICE,
  normalizeGeminiTtsVoice,
} from "../common/geminiTts.js";
import { isFeatureEnabled } from "../common/featureFlags.js";
import { RuntimeEvents } from "../common/runtimeEvents.js";

const CONTEXT_MENU_IDS = {
  translateSelection: "weblang-translate-selection",
  translatePage: "weblang-translate-page",
};
const KEEPALIVE_ALARM = "weblang-keepalive";
const RUNTIME_EVENT_TYPES = new Set(Object.values(RuntimeEvents));
const autoAppliedTabs = new Map();

// Open side panel when clicking the extension icon
chrome.action.onClicked.addListener(async (tab) => {
  await chrome.sidePanel.open({ tabId: tab.id });
});

const apiLogs = [];

function broadcastRuntimeEvent(type, payload = {}) {
  try {
    chrome.runtime.sendMessage({ type, ...payload });
  } catch {
    // Ignore when no extension page is listening.
  }
}

async function ensureContentScript(tabId) {
  if (!tabId) {
    return false;
  }

  try {
    const ping = await chrome.tabs.sendMessage(tabId, { type: "PING" });
    if (ping?.success) {
      return true;
    }
  } catch {
    // Fall through to injection.
  }

  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["content.js"],
    });
    await new Promise((resolve) => setTimeout(resolve, 350));
    const secondPing = await chrome.tabs.sendMessage(tabId, { type: "PING" });
    return !!secondPing?.success;
  } catch {
    return false;
  }
}

async function sendMessageToTab(tabId, message) {
  const ready = await ensureContentScript(tabId);
  if (!ready) {
    return { success: false, error: "Content script unavailable" };
  }

  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch (error) {
    return { success: false, error: error.message };
  }
}

function shouldHandleTabUrl(url) {
  return isValidHistoryUrl(url);
}

async function getTranslationPrefs() {
  const prefs = await StorageUtils.get([
    "sourceLang",
    "targetLang",
    "translationMode",
    "translationEngine",
    "quickTranslateEnabled",
    "autoTranslateFromHistory",
  ]);

  return {
    sourceLang: prefs.sourceLang || "auto",
    targetLang: prefs.targetLang || "id",
    mode: prefs.translationMode || "paragraph",
    translationEngine: prefs.translationEngine || "default",
    quickTranslateEnabled: prefs.quickTranslateEnabled !== false,
    autoTranslateFromHistory: prefs.autoTranslateFromHistory !== false,
  };
}

async function withActiveTab(callback) {
  const [tab] = await chrome.tabs.query({
    active: true,
    lastFocusedWindow: true,
  });
  if (!tab?.id) {
    return { success: false, error: "No active tab found" };
  }
  return callback(tab);
}

async function setBadge(tabId, { text = "", color = "#64748b" } = {}) {
  if (!tabId) {
    return;
  }
  await chrome.action.setBadgeBackgroundColor({ tabId, color });
  await chrome.action.setBadgeText({ tabId, text });
}

async function clearBadge(tabId) {
  if (!tabId) {
    return;
  }
  await chrome.action.setBadgeText({ tabId, text: "" });
}

async function startKeepalive() {
  await chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 0.5 });
}

async function stopKeepalive() {
  await chrome.alarms.clear(KEEPALIVE_ALARM);
}

async function triggerPageTranslation(tab) {
  const prefs = await getTranslationPrefs();
  return sendMessageToTab(tab.id, {
    type: "TRANSLATE_PAGE",
    mode: prefs.mode,
    sourceLang: prefs.sourceLang,
    targetLang: prefs.targetLang,
    translationEngine: prefs.translationEngine,
  });
}

async function triggerHistoryTranslation(tab, entry) {
  const prefs = await getTranslationPrefs();
  return sendMessageToTab(tab.id, {
    type: "TRANSLATE_PAGE",
    mode: entry.mode || "paragraph",
    sourceLang: entry.sourceLang || "auto",
    targetLang: entry.targetLang || "id",
    translationEngine: prefs.translationEngine,
  });
}

async function maybeAutoApplyFromHistory(tabId, url, status) {
  if (!tabId || status !== "complete" || !shouldHandleTabUrl(url)) {
    return;
  }

  const prefs = await StorageUtils.get(["homeFeatureFlags"]);
  if (!isFeatureEnabled(prefs.homeFeatureFlags, "history")) {
    return;
  }

  const translationPrefs = await getTranslationPrefs();
  if (!translationPrefs.autoTranslateFromHistory) {
    return;
  }

  const cacheKey = `${tabId}:${url}`;
  if (autoAppliedTabs.get(tabId) === cacheKey) {
    return;
  }

  const entry = await TranslationHistory.findLatestByUrl(url);
  if (!entry) {
    autoAppliedTabs.delete(tabId);
    return;
  }

  // Re-query fresh tab state after all async operations to guard against
  // race conditions where the tab may have navigated or redirected.
  let freshTab;
  try {
    freshTab = await chrome.tabs.get(tabId);
  } catch {
    // Tab was closed or is no longer accessible.
    return;
  }

  if (!freshTab?.id || freshTab.url !== url) {
    return;
  }

  const result = await triggerHistoryTranslation(freshTab, entry);
  if (result?.success) {
    autoAppliedTabs.set(tabId, cacheKey);
  }
}

async function toggleQuickTranslate(tab) {
  const prefs = await getTranslationPrefs();
  const nextValue = !prefs.quickTranslateEnabled;
  await StorageUtils.set({ quickTranslateEnabled: nextValue });
  return sendMessageToTab(tab.id, {
    type: "SET_QUICK_TRANSLATE",
    enabled: nextValue,
  });
}

function createContextMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: CONTEXT_MENU_IDS.translateSelection,
      title: "Translate Selection with WebLang",
      contexts: ["selection"],
    });

    chrome.contextMenus.create({
      id: CONTEXT_MENU_IDS.translatePage,
      title: "Translate This Page with WebLang",
      contexts: ["page"],
    });
  });
}

chrome.runtime.onInstalled.addListener(() => {
  createContextMenus();
});

chrome.runtime.onStartup.addListener(() => {
  createContextMenus();
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === "loading" || changeInfo.url) {
    autoAppliedTabs.delete(tabId);
  }

  maybeAutoApplyFromHistory(
    tabId,
    tab.url || changeInfo.url || "",
    changeInfo.status,
  );
});

chrome.tabs.onRemoved.addListener((tabId) => {
  autoAppliedTabs.delete(tabId);
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab?.id) {
    return;
  }

  const prefs = await getTranslationPrefs();

  if (info.menuItemId === CONTEXT_MENU_IDS.translateSelection) {
    await sendMessageToTab(tab.id, {
      type: "TRANSLATE_SELECTION",
      text: info.selectionText || "",
      sourceLang: prefs.sourceLang,
      targetLang: prefs.targetLang,
    });
    return;
  }

  if (info.menuItemId === CONTEXT_MENU_IDS.translatePage) {
    await triggerPageTranslation(tab);
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command === "translate-page") {
    await withActiveTab(triggerPageTranslation);
    return;
  }

  if (command === "toggle-quick-translate") {
    await withActiveTab(toggleQuickTranslate);
  }
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === KEEPALIVE_ALARM) {
    await chrome.runtime.getPlatformInfo();
  }
});

function addApiLog(entry) {
  apiLogs.unshift({
    timestamp: new Date().toISOString(),
    ...entry,
  });
  if (apiLogs.length > 50) {
    apiLogs.length = 50;
  }
  broadcastRuntimeEvent(RuntimeEvents.API_LOG_UPDATED, {
    currentApi: apiLogs[0]?.provider || "None",
  });
}

/**
 * Generic handler for all AI analysis requests.
 * @param {'AI_SUMMARIZE'|'AI_ANALYZE'|'AI_KEYWORDS'} type
 * @param {string} text
 * @param {string} targetLang
 * @param {object} apiSettings
 */
async function handleAiRequest(type, text, targetLang, apiSettings) {
  const { geminiKey, geminiModel } = apiSettings;

  const methodMap = {
    AI_SUMMARIZE: GeminiAI.summarize,
    AI_ANALYZE: GeminiAI.analyze,
    AI_KEYWORDS: GeminiAI.keywords,
  };

  const method = methodMap[type];
  if (!method) {
    return { success: false, error: `Unknown AI request type: ${type}` };
  }

  const result = await method(text, geminiKey, targetLang, geminiModel, apiSettings);

  const providerName = apiSettings.aiProvider || "gemini";
  addApiLog({ type, provider: providerName, success: !!result, targetLang });

  if (result) {
    return { success: true, result };
  }
  return { success: false, error: `${type} failed` };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (RUNTIME_EVENT_TYPES.has(message?.type)) {
    return false;
  }

  (async () => {
    try {
      // Rate limiting applies only to translation requests
      if (
        (message.type === "TRANSLATE_TEXT" ||
          message.type === "TRANSLATE_BATCH") &&
        RateLimiter.isLimited()
      ) {
        sendResponse({
          success: false,
          error: "Rate limited. Please try again shortly.",
        });
        return;
      }

      const apiKeys = await StorageUtils.get([
        "googleKey",
        "azureKey",
        "geminiKey",
        "enableAiService",
        "enableGeminiTts",
        "geminiModel",
        "geminiTtsVoice",
        "provider",
        "rateLimit",
        "useFreeMode",
        "homeFeatureFlags",
        "openaiKey",
        "openaiModel",
        "openrouterKey",
        "openrouterModel",
        "aiProvider",
        "translationEngine",
        "geminiModels",
        "openaiModels",
        "openrouterModels",
      ]);
      const provider = apiKeys.provider || "google";

      // ----- API test -----
      if (message.action === "testAPI") {
        const result = await UniversalTranslator.translate({
          text: "Hello world",
          from: "en",
          to: "id",
          provider,
          apiKeys,
          useFreeMode: false,
        });
        if (result?.text && result.text !== "Hello world") {
          sendResponse({ success: true, result: result.text });
        } else {
          sendResponse({
            success: false,
            error: "API returned empty or unchanged result",
          });
        }
        return;
      }

      // ----- Single text translation -----
      if (message.type === "TRANSLATE_TEXT") {
        const t = await UniversalTranslator.translate({
          text: message.text,
          from: message.from,
          to: message.to,
          provider,
          apiKeys,
          useFreeMode: apiKeys.useFreeMode !== false,
        });
        const usedProvider =
          typeof t?.usedService === "string" && t.usedService.startsWith("ai:")
            ? t.usedService.replace("ai:", "ai-")
            : provider;
        if (t?.text) {
          addApiLog({
            type: "TRANSLATE_TEXT",
            provider: usedProvider,
            success: true,
            from: message.from,
            to: message.to,
          });
          sendResponse({
            success: true,
            translation: t.text,
            detectedLang: t.detectedLang,
          });
        } else {
          addApiLog({
            type: "TRANSLATE_TEXT",
            provider: usedProvider,
            success: false,
            from: message.from,
            to: message.to,
          });
          sendResponse({
            success: false,
            error: "Translation failed",
            translation: message.text,
          });
        }
        return;
      }

      if (message.type === "PAGE_TRANSLATION_STARTED") {
        const tabId = sender?.tab?.id;
        await startKeepalive();
        await setBadge(tabId, { text: "...", color: "#f59e0b" });
        broadcastRuntimeEvent(RuntimeEvents.PAGE_TRANSLATION_STARTED, {
          tabId,
          url: message.url || sender?.tab?.url || "",
        });
        sendResponse({ success: true });
        return;
      }

      if (message.type === "PAGE_TRANSLATION_ACTIVE") {
        const tabId = sender?.tab?.id;
        await TranslationHistory.addEntry({
          url: message.url || sender?.tab?.url || "",
          title: message.title || sender?.tab?.title || "",
          sourceLang: message.sourceLang || "auto",
          targetLang: message.targetLang || "id",
          mode: message.mode || "fullpage",
          timestamp: new Date().toISOString(),
          wordCount: message.wordCount || 0,
        });
        broadcastRuntimeEvent(RuntimeEvents.HISTORY_UPDATED, { tabId });
        sendResponse({ success: true });
        return;
      }

      if (message.type === "PAGE_TRANSLATION_FINISHED") {
        const tabId = sender?.tab?.id;
        await stopKeepalive();

        if (message.success) {
          await setBadge(tabId, { text: "OK", color: "#16a34a" });
          await TranslationHistory.addEntry({
            url: message.url || sender?.tab?.url || "",
            title: message.title || sender?.tab?.title || "",
            sourceLang: message.sourceLang || "auto",
            targetLang: message.targetLang || "id",
            mode: message.mode || "paragraph",
            timestamp: new Date().toISOString(),
            wordCount: message.wordCount || 0,
          });
          broadcastRuntimeEvent(RuntimeEvents.HISTORY_UPDATED, { tabId });
          setTimeout(() => {
            clearBadge(tabId);
          }, 5000);
        } else if (message.stopped) {
          await clearBadge(tabId);
        } else {
          await setBadge(tabId, { text: "ERR", color: "#dc2626" });
        }

        broadcastRuntimeEvent(RuntimeEvents.PAGE_TRANSLATION_FINISHED, {
          tabId,
          success: !!message.success,
          stopped: !!message.stopped,
          error: message.error || "",
        });

        sendResponse({ success: true });
        return;
      }

      if (message.type === "PAGE_TRANSLATION_RESTORED") {
        await stopKeepalive();
        await clearBadge(sender?.tab?.id);
        broadcastRuntimeEvent(RuntimeEvents.PAGE_TRANSLATION_RESTORED, {
          tabId: sender?.tab?.id || null,
        });
        sendResponse({ success: true });
        return;
      }

      // ----- Batch translation -----
      if (message.type === "TRANSLATE_BATCH") {
        const separator = message.separator || "\n\u200B\n";
        const texts = message.text.split(separator);
        const results = await UniversalTranslator.translateBatch({
          texts,
          from: message.from,
          to: message.to,
          provider,
          apiKeys,
          useFreeMode: apiKeys.useFreeMode !== false,
          separator,
        });
        const batchProvider =
          apiKeys.translationEngine === "ai"
            ? `ai-${apiKeys.aiProvider || "gemini"}`
            : provider;

        const hasResults = results && results.some(r => r !== null && r !== undefined);
        if (hasResults) {
          addApiLog({
            type: "TRANSLATE_BATCH",
            provider: batchProvider,
            success: true,
            from: message.from,
            to: message.to,
            count: texts.length,
          });
          sendResponse({
            success: true,
            translations: results.join(separator),
            detectedLang: "auto",
            count: texts.length,
          });
        } else {
          addApiLog({
            type: "TRANSLATE_BATCH",
            provider: batchProvider,
            success: false,
            from: message.from,
            to: message.to,
            count: texts.length,
          });
          sendResponse({
            success: false,
            error: "Batch translation failed",
            translations: message.text,
          });
        }
        return;
      }

      // ----- AI Analysis (Summarize / Analyze / Keywords) -----
      if (
        message.type === "AI_SUMMARIZE" ||
        message.type === "AI_ANALYZE" ||
        message.type === "AI_KEYWORDS"
      ) {
        if (!isFeatureEnabled(apiKeys.homeFeatureFlags, "aiAnalysis")) {
          sendResponse({
            success: false,
            error: "AI Analysis is disabled in settings",
          });
          return;
        }

        if (apiKeys.enableAiService === false) {
          sendResponse({
            success: false,
            error: "AI service is disabled in settings",
          });
          return;
        }

        const response = await handleAiRequest(
          message.type,
          message.text,
          message.targetLang || "id",
          apiKeys,
        );
        sendResponse(response);
        return;
      }

      if (message.type === "GENERATE_TTS") {
        if (!apiKeys.geminiKey) {
          sendResponse({
            success: false,
            error: "Gemini API key not configured",
          });
          return;
        }

        if (apiKeys.enableGeminiTts === false) {
          sendResponse({
            success: false,
            error: "Gemini TTS is disabled in settings",
          });
          return;
        }

        const result = await GeminiAI.generateSpeech(
          message.text,
          apiKeys.geminiKey,
          message.lang || "en",
          normalizeGeminiTtsVoice(
            apiKeys.geminiTtsVoice || DEFAULT_GEMINI_TTS_VOICE,
          ),
        );

        addApiLog({
          type: "GENERATE_TTS",
          provider: "gemini",
          success: !!result,
          targetLang: message.lang || "en",
        });

        if (!result) {
          sendResponse({ success: false, error: "Gemini TTS failed" });
          return;
        }

        sendResponse({ success: true, ...result });
        return;
      }

      // ----- CSS injection for AI popup -----
      if (message.type === "INJECT_CONTENT_CSS") {
        const ALLOWED_CSS_FILES = ["styles/content/aiPopup.css"];
        const tabId = sender?.tab?.id;
        if (!tabId || !message.file) {
          sendResponse({ success: false, error: "Missing tabId or file" });
          return;
        }
        if (!ALLOWED_CSS_FILES.includes(message.file)) {
          sendResponse({ success: false, error: "CSS file not permitted" });
          return;
        }
        try {
          await chrome.scripting.insertCSS({
            target: { tabId },
            files: [message.file],
          });
          sendResponse({ success: true });
        } catch (e) {
          sendResponse({ success: false, error: e.message });
        }
        return;
      }

      // ----- API logs -----
      if (message.type === "GET_API_LOGS") {
        sendResponse({
          success: true,
          logs: apiLogs.slice(0, 10),
          currentApi: apiLogs[0]?.provider || "None",
          details: apiLogs[0]
            ? `${apiLogs[0].type} (${apiLogs[0].success ? "success" : "failed"})`
            : "No API request yet",
        });
        return;
      }

      if (message.type === "GET_TRANSLATION_HISTORY") {
        if (!isFeatureEnabled(apiKeys.homeFeatureFlags, "history")) {
          sendResponse({
            success: false,
            error: "History is disabled in settings",
            entries: [],
          });
          return;
        }

        const entries = await TranslationHistory.getEntries();
        sendResponse({ success: true, entries });
        return;
      }

      if (message.type === "CLEAR_TRANSLATION_HISTORY") {
        if (!isFeatureEnabled(apiKeys.homeFeatureFlags, "history")) {
          sendResponse({
            success: false,
            error: "History is disabled in settings",
          });
          return;
        }

        await TranslationHistory.clearHistory();
        broadcastRuntimeEvent(RuntimeEvents.HISTORY_UPDATED);
        sendResponse({ success: true });
        return;
      }

      if (message.type === "OPEN_HISTORY_URL") {
        if (!isFeatureEnabled(apiKeys.homeFeatureFlags, "history")) {
          sendResponse({
            success: false,
            error: "History is disabled in settings",
          });
          return;
        }

        if (!isValidHistoryUrl(message.url)) {
          sendResponse({ success: false, error: "Invalid history URL" });
          return;
        }

        await chrome.tabs.create({ url: message.url });
        sendResponse({ success: true });
        return;
      }

      // ----- Export handlers -----
      if (message.type === "EXPORT_AI_PDF") {
        if (!isFeatureEnabled(apiKeys.homeFeatureFlags, "export")) {
          sendResponse({
            success: false,
            error: "Export is disabled in settings",
          });
          return;
        }

        try {
          const ok = await ExportUtils.doExport({
            fileType: "pdf",
            content: message.content,
            filename: `weblang-ai-result-${Date.now()}`,
            title: message.title || "WebLang AI Result",
            url: message.url || "",
          });
          sendResponse({ success: ok });
        } catch (e) {
          console.error("AI PDF export error:", e);
          sendResponse({ success: false, error: e.message });
        }
        return;
      }

      if (message.type === "EXPORT_CONTENT") {
        if (!isFeatureEnabled(apiKeys.homeFeatureFlags, "export")) {
          sendResponse({
            success: false,
            error: "Export is disabled in settings",
          });
          return;
        }

        const ok = await ExportUtils.doExport({
          fileType: message.fileType,
          content: message.content,
          filename: "ai-analysis-result",
          title: message.title || "AI Result",
          url: message.url || "",
        });
        sendResponse({ success: ok });
        return;
      }

      if (message.type === "EXPORT_TRANSLATION") {
        if (!isFeatureEnabled(apiKeys.homeFeatureFlags, "export")) {
          sendResponse({
            success: false,
            error: "Export is disabled in settings",
          });
          return;
        }

        try {
          const ok = await ExportUtils.exportTranslation(message);
          sendResponse({ success: ok });
        } catch (e) {
          console.error("Export translation error:", e);
          sendResponse({ success: false, error: e.message || "Export failed" });
        }
        return;
      }

      // ----- Direct PDF file download -----
      if (message.type === "DOWNLOAD_PDF_FILE") {
        if (!isFeatureEnabled(apiKeys.homeFeatureFlags, "pdfTranslator")) {
          sendResponse({
            success: false,
            error: "PDF Translator is disabled in settings",
          });
          return;
        }

        try {
          await chrome.downloads.download({
            url: message.dataUrl,
            filename: message.filename || "weblang-translation.pdf",
            conflictAction: "uniquify",
            saveAs: true,
          });
          sendResponse({ success: true });
        } catch (e) {
          console.error("PDF download error:", e);
          sendResponse({ success: false, error: e.message || "Download failed" });
        }
        return;
      }


      // ----- PDF batch translation -----
      if (message.type === "TRANSLATE_PDF_BATCH") {
        if (!isFeatureEnabled(apiKeys.homeFeatureFlags, "pdfTranslator")) {
          sendResponse({
            success: false,
            error: "PDF Translator is disabled in settings",
          });
          return;
        }

        const results = await UniversalTranslator.translateBatch({
          texts: message.texts,
          from: message.from,
          to: message.to,
          provider,
          apiKeys,
          useFreeMode: apiKeys.useFreeMode !== false,
        });
        const pdfProvider =
          apiKeys.translationEngine === "ai"
            ? `ai-${apiKeys.aiProvider || "gemini"}`
            : provider;

        const hasResults =
          results && results.some((r) => r !== null && r !== undefined);
        if (hasResults) {
          addApiLog({
            type: "TRANSLATE_PDF_BATCH",
            provider: pdfProvider,
            success: true,
            from: message.from,
            to: message.to,
            count: message.texts.length,
          });
          sendResponse({ success: true, translations: results });
        } else {
          addApiLog({
            type: "TRANSLATE_PDF_BATCH",
            provider: pdfProvider,
            success: false,
            from: message.from,
            to: message.to,
            count: message.texts.length,
          });
          sendResponse({
            success: false,
            error: "PDF batch translation failed",
          });
        }
        return;
      }

      sendResponse({ success: false, error: "Unknown request type." });
    } catch (e) {
      console.error("Background script error:", e);
      sendResponse({ success: false, error: "Internal error: " + e.message });
    }
  })();
  return true;
});
