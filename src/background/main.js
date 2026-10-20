// Service worker entry: browser listeners (action, context menus, commands,
// tabs) and the runtime message router. Request handling lives in handlers/.

import { DEFAULT_SOURCE_LANG, DEFAULT_TARGET_LANG, StorageUtils } from '../common/storage.js';
import { TranslationHistory, isValidHistoryUrl } from '../common/history.js';
import { isFeatureEnabled } from '../common/featureFlags.js';
import { AI_KEEPALIVE_PORT, RuntimeEvents } from '../common/runtimeEvents.js';
import { t } from '../common/i18n.js';
import { getApiSettings } from './settingsCache.js';
import { sendMessageToTab, withActiveTab } from './tabs.js';
import { translationHandlers } from './handlers/translation.js';
import { aiHandlers } from './handlers/ai.js';
import { libraryHandlers } from './handlers/library.js';

const CONTEXT_MENU_IDS = {
  translateSelection: 'weblang-translate-selection',
  translatePage: 'weblang-translate-page',
};

const RUNTIME_EVENT_TYPES = new Set(Object.values(RuntimeEvents));
const HANDLERS = { ...translationHandlers, ...aiHandlers, ...libraryHandlers };
const autoAppliedTabs = new Map();

// ── Translation preferences ───────────────────────────────────────

async function getTranslationPrefs() {
  const prefs = await StorageUtils.get([
    'sourceLang',
    'targetLang',
    'translationMode',
    'translationEngine',
    'quickTranslateEnabled',
    'autoTranslateFromHistory',
  ]);
  return {
    sourceLang: prefs.sourceLang || DEFAULT_SOURCE_LANG,
    targetLang: prefs.targetLang || DEFAULT_TARGET_LANG,
    mode: prefs.translationMode || 'paragraph',
    translationEngine: prefs.translationEngine || 'default',
    quickTranslateEnabled: prefs.quickTranslateEnabled !== false,
    autoTranslateFromHistory: prefs.autoTranslateFromHistory !== false,
  };
}

async function triggerPageTranslation(tab, overrides = {}) {
  const prefs = await getTranslationPrefs();
  return sendMessageToTab(tab.id, {
    type: 'TRANSLATE_PAGE',
    mode: overrides.mode || prefs.mode,
    sourceLang: overrides.sourceLang || prefs.sourceLang,
    targetLang: overrides.targetLang || prefs.targetLang,
    translationEngine: prefs.translationEngine,
  });
}

async function maybeAutoApplyFromHistory(tabId, url, status) {
  if (!tabId || status !== 'complete' || !isValidHistoryUrl(url)) return;

  const { homeFeatureFlags } = await StorageUtils.get(['homeFeatureFlags']);
  if (!isFeatureEnabled(homeFeatureFlags, 'history')) return;
  if (!(await getTranslationPrefs()).autoTranslateFromHistory) return;

  const cacheKey = `${tabId}:${url}`;
  if (autoAppliedTabs.get(tabId) === cacheKey) return;

  const entry = await TranslationHistory.findLatestByUrl(url);
  if (!entry) {
    autoAppliedTabs.delete(tabId);
    return;
  }

  // Re-query the tab: it may have navigated while the lookups ran.
  let freshTab;
  try {
    freshTab = await chrome.tabs.get(tabId);
  } catch {
    return;
  }
  if (!freshTab?.id || freshTab.url !== url) return;

  const result = await triggerPageTranslation(freshTab, {
    mode: entry.mode || 'paragraph',
    sourceLang: entry.sourceLang || DEFAULT_SOURCE_LANG,
    targetLang: entry.targetLang || DEFAULT_TARGET_LANG,
  });
  if (result?.success) autoAppliedTabs.set(tabId, cacheKey);
}

async function toggleQuickTranslate(tab) {
  const nextValue = !(await getTranslationPrefs()).quickTranslateEnabled;
  await StorageUtils.set({ quickTranslateEnabled: nextValue });
  return sendMessageToTab(tab.id, { type: 'SET_QUICK_TRANSLATE', enabled: nextValue });
}

// ── Browser listeners ─────────────────────────────────────────────

function createContextMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: CONTEXT_MENU_IDS.translateSelection,
      title: t('translateSelection', 'Translate Selection with WebLang'),
      contexts: ['selection'],
    });
    chrome.contextMenus.create({
      id: CONTEXT_MENU_IDS.translatePage,
      title: t('translateThisPage', 'Translate This Page with WebLang'),
      contexts: ['page'],
    });
  });
}

chrome.action.onClicked.addListener(async (tab) => {
  await chrome.sidePanel.open({ tabId: tab.id });
});

chrome.runtime.onInstalled.addListener(createContextMenus);
chrome.runtime.onStartup.addListener(createContextMenus);

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === 'loading' || changeInfo.url) autoAppliedTabs.delete(tabId);
  maybeAutoApplyFromHistory(tabId, tab.url || changeInfo.url || '', changeInfo.status);
});

chrome.tabs.onRemoved.addListener((tabId) => {
  autoAppliedTabs.delete(tabId);
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab?.id) return;
  if (info.menuItemId === CONTEXT_MENU_IDS.translateSelection) {
    const prefs = await getTranslationPrefs();
    await sendMessageToTab(tab.id, {
      type: 'TRANSLATE_SELECTION',
      text: info.selectionText || '',
      sourceLang: prefs.sourceLang,
      targetLang: prefs.targetLang,
    });
  } else if (info.menuItemId === CONTEXT_MENU_IDS.translatePage) {
    await triggerPageTranslation(tab);
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command === 'translate-page') await withActiveTab(triggerPageTranslation);
  else if (command === 'toggle-quick-translate') await withActiveTab(toggleQuickTranslate);
});

// The side panel keeps a port open (and pings it) while an AI request runs,
// so the worker is not shut down during a long provider call.
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== AI_KEEPALIVE_PORT) return;
  port.onMessage.addListener(() => {});
});

// ── Message router ────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message?.type || RUNTIME_EVENT_TYPES.has(message.type)) return false;

  const handler = HANDLERS[message.type];
  if (!handler) {
    sendResponse({ success: false, error: 'Unknown request type.' });
    return false;
  }

  const context = { sender, getSettings: getApiSettings };
  Promise.resolve()
    .then(() => handler(message, context))
    .then((response) => sendResponse(response))
    .catch((error) => {
      console.error('Background script error:', error);
      sendResponse({ success: false, error: `Internal error: ${error?.message || error}` });
    });
  return true;
});
