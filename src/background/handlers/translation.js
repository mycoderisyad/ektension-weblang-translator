// Translation requests from content scripts, provider tests and the
// page-translation lifecycle events that drive the badge and history.

import { DEFAULT_SOURCE_LANG, DEFAULT_TARGET_LANG, StorageUtils, isFreeModeEnabled } from '../../common/storage.js';
import { TranslationHistory } from '../../common/history.js';
import { RuntimeEvents } from '../../common/runtimeEvents.js';
import { UniversalTranslator } from '../translator.js';
import { TranslateProvider } from '../providers.js';
import { addApiLog } from '../apiLog.js';
import { cacheScopeOf, getCachedTranslations, storeTranslations } from '../translationCache.js';
import { broadcastRuntimeEvent } from '../events.js';
import { clearBadge, setBadge } from '../tabs.js';

// `${tabId}:${requestId}` -> AbortController; requestId is `${sessionId}:${n}`.
const batchControllers = new Map();

function engineSettings(settings, engine) {
  return engine ? { ...settings, translationEngine: engine } : settings;
}

function usedProviderLabel(settings) {
  return settings.translationEngine === 'ai' ? `ai-${settings.aiProvider || 'gemini'}` : (settings.provider || 'google');
}

async function recordHistory(message, sender, defaultMode) {
  await TranslationHistory.addEntry({
    url: message.url || sender?.tab?.url || '',
    title: message.title || sender?.tab?.title || '',
    sourceLang: message.sourceLang || DEFAULT_SOURCE_LANG,
    targetLang: message.targetLang || DEFAULT_TARGET_LANG,
    mode: message.mode || defaultMode,
    timestamp: new Date().toISOString(),
    wordCount: message.wordCount || 0,
  });
  broadcastRuntimeEvent(RuntimeEvents.HISTORY_UPDATED, { tabId: sender?.tab?.id });
}

export const translationHandlers = {
  async TRANSLATE_TEXT(message, { getSettings }) {
    const settings = await getSettings();
    const result = await UniversalTranslator.translate({
      text: message.text,
      from: message.from,
      to: message.to,
      provider: settings.provider || 'google',
      apiKeys: settings,
      useFreeMode: isFreeModeEnabled(settings),
    });
    const provider = typeof result?.usedService === 'string' && result.usedService.startsWith('ai:')
      ? result.usedService.replace('ai:', 'ai-')
      : usedProviderLabel(settings);
    const success = !!result?.text && result.usedService !== 'FAILED' && result.usedService !== 'LIBRE_NOT_CONFIGURED';
    addApiLog({ type: 'TRANSLATE_TEXT', provider, success, from: message.from, to: message.to });
    if (!success) return { success: false, error: 'Translation failed' };
    return {
      success: true,
      translation: result.text,
      detectedLang: result.detectedLang,
      identical: result.usedService === 'IDENTITY',
    };
  },

  async TRANSLATE_BATCH(message, { getSettings, sender }) {
    const texts = Array.isArray(message.texts) ? message.texts.map(String) : [];
    if (!texts.length) return { success: false, error: 'No texts to translate', translations: [] };

    const settings = engineSettings(await getSettings(), message.engine);
    const format = message.format === 'markup' ? 'markup' : 'text';
    const key = `${sender?.tab?.id ?? 'x'}:${message.requestId || Date.now()}`;
    const controller = new AbortController();
    batchControllers.set(key, controller);
    try {
      // Text seen earlier in this browser session (page reloads, history
      // auto-translate) is answered without a provider request.
      const scope = cacheScopeOf(settings, { from: message.from, to: message.to, format });
      const translations = await getCachedTranslations(scope, texts);
      const missing = translations.map((value, index) => (value === null ? index : -1)).filter((index) => index >= 0);
      if (!missing.length) return { success: true, translations, cached: true };

      const missingTexts = missing.map((index) => texts[index]);
      const fetched = await UniversalTranslator.translateBatch({
        texts: missingTexts,
        from: message.from,
        to: message.to,
        format,
        provider: settings.provider || 'google',
        apiKeys: settings,
        useFreeMode: isFreeModeEnabled(settings),
        signal: controller.signal,
      });
      if (controller.signal.aborted) return { success: false, cancelled: true, translations: texts.map(() => null) };
      missing.forEach((index, position) => {
        translations[index] = fetched[position] ?? null;
      });
      await storeTranslations(scope, missingTexts, fetched);
      const success = translations.some((value) => value !== null);
      addApiLog({
        type: 'TRANSLATE_BATCH',
        provider: usedProviderLabel(settings),
        success,
        from: message.from,
        to: message.to,
        count: texts.length,
      });
      return { success, translations, error: success ? undefined : 'Batch translation failed' };
    } finally {
      // A resent batch may have replaced this entry; only remove our own.
      if (batchControllers.get(key) === controller) batchControllers.delete(key);
    }
  },

  CANCEL_TRANSLATION_REQUESTS(message, { sender }) {
    const prefix = `${sender?.tab?.id ?? 'x'}:${message.sessionId}:`;
    let cancelled = 0;
    for (const [key, controller] of batchControllers) {
      if (!key.startsWith(prefix)) continue;
      controller.abort('cancelled');
      batchControllers.delete(key);
      cancelled++;
    }
    return { success: true, cancelled };
  },

  async TEST_TRANSLATION_PROVIDER(message, { getSettings }) {
    const settings = await getSettings();
    const provider = message.provider || settings.provider || 'google';
    const testSettings = { ...settings, ...(message.settings || {}), provider };
    // The key typed in the form is tested before it is saved.
    if (message.apiKey) {
      const keyField = { azure: 'azureKey', libre: 'libreKey' }[provider] || 'googleKey';
      testSettings[keyField] = message.apiKey;
    }
    const result = await UniversalTranslator.translate({
      text: 'Hello world',
      from: 'en',
      to: 'id',
      provider,
      apiKeys: testSettings,
      useFreeMode: false,
      strictProvider: true,
    });
    if (result?.text && result.usedService !== 'FAILED' && result.text !== 'Hello world') {
      return { success: true, result: result.text };
    }
    return { success: false, error: 'API returned empty or unchanged result' };
  },

  async GET_PROVIDER_LANGUAGES(message, { getSettings }) {
    const settings = await getSettings();
    const provider = message.provider || settings.provider || 'google';
    const stored = await StorageUtils.getLocal(['providerLanguageCapabilities']);
    const cache = stored.providerLanguageCapabilities || {};
    const cached = cache[provider];
    if (cached && Date.now() - cached.updatedAt < 24 * 60 * 60 * 1000) {
      return { success: true, languages: cached.languages, cached: true };
    }

    let languages = null;
    let etag = cached?.etag || '';
    if (provider === 'azure') {
      const result = await TranslateProvider.getAzureLanguages(etag);
      if (result?.notModified && cached) languages = cached.languages;
      else if (result) ({ languages, etag } = result);
    } else if (provider === 'libre' && settings.libreEndpoint) {
      languages = await TranslateProvider.getLibreLanguages(settings.libreEndpoint);
    }

    if (!languages) return { success: false, error: 'Provider language list is unavailable' };
    cache[provider] = { languages, etag, updatedAt: Date.now() };
    await StorageUtils.setLocal({ providerLanguageCapabilities: cache });
    return { success: true, languages, cached: false };
  },

  async PAGE_TRANSLATION_STARTED(message, { sender }) {
    const tabId = sender?.tab?.id;
    await setBadge(tabId, { text: '...', color: '#f59e0b' });
    broadcastRuntimeEvent(RuntimeEvents.PAGE_TRANSLATION_STARTED, { tabId, url: message.url || sender?.tab?.url || '' });
    return { success: true };
  },

  PAGE_TRANSLATION_PROGRESS(message, { sender }) {
    broadcastRuntimeEvent(RuntimeEvents.PAGE_TRANSLATION_PROGRESS, {
      tabId: sender?.tab?.id || null,
      current: Number(message.current) || 0,
      total: Number(message.total) || 0,
      message: message.message || 'Translating...',
    });
    return { success: true };
  },

  async PAGE_TRANSLATION_ACTIVE(message, { sender }) {
    await recordHistory(message, sender, 'fullpage');
    return { success: true };
  },

  async PAGE_TRANSLATION_FINISHED(message, { sender }) {
    const tabId = sender?.tab?.id;
    if (message.success) {
      await setBadge(tabId, { text: 'OK', color: '#16a34a' });
      await recordHistory(message, sender, 'paragraph');
      setTimeout(() => clearBadge(tabId), 5000);
    } else if (message.stopped) {
      await clearBadge(tabId);
    } else {
      await setBadge(tabId, { text: 'ERR', color: '#dc2626' });
    }
    broadcastRuntimeEvent(RuntimeEvents.PAGE_TRANSLATION_FINISHED, {
      tabId,
      success: !!message.success,
      stopped: !!message.stopped,
      error: message.error || '',
    });
    return { success: true };
  },

  async PAGE_TRANSLATION_RESTORED(_message, { sender }) {
    await clearBadge(sender?.tab?.id);
    broadcastRuntimeEvent(RuntimeEvents.PAGE_TRANSLATION_RESTORED, { tabId: sender?.tab?.id || null });
    return { success: true };
  },
};
