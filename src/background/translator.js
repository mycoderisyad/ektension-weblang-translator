import { TranslateProvider } from './providers.js';
import { GeminiAI } from './aiService.js';

export const UniversalTranslator = (() => {
  const PROVIDER_TIMEOUT_MS = 15000;
  const DEFAULT_BATCH_SEPARATOR = '\n\u200B\n';

  function hasAiProviderKey(apiKeys = {}) {
    const aiProvider = apiKeys.aiProvider || 'gemini';
    if (aiProvider === 'openai') {
      return !!apiKeys.openaiKey?.trim();
    }
    if (aiProvider === 'openrouter') {
      return !!apiKeys.openrouterKey?.trim();
    }
    return !!apiKeys.geminiKey?.trim();
  }

  function shouldUseAiEngine(apiKeys = {}) {
    return apiKeys.translationEngine === 'ai' && hasAiProviderKey(apiKeys);
  }

  function withTimeout(promise, providerName, timeoutMs = PROVIDER_TIMEOUT_MS) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`${providerName} request timed out after ${timeoutMs}ms`)),
        timeoutMs
      );
      Promise.resolve(promise).then(
        (value) => { clearTimeout(timer); resolve(value); },
        (error) => { clearTimeout(timer); reject(error); }
      );
    });
  }

  async function translate({ text, from = 'auto', to = 'id', provider, apiKeys, useFreeMode, strictProvider = false }) {
    if (!text || text.length < 2 || /^\s*$/.test(text) || /^\d+$/.test(text)) {
      return { text, detectedLang: from, usedService: 'NONE' };
    }
    if (from !== 'auto' && from === to) {
      return { text, detectedLang: from, usedService: 'SAME_LANG' };
    }

    const aiEngineSelected = !strictProvider && apiKeys?.translationEngine === 'ai';

    if (aiEngineSelected && !hasAiProviderKey(apiKeys)) {
      return {
        text: null,
        detectedLang: from,
        usedService: `ai:${apiKeys?.aiProvider || 'gemini'}`,
      };
    }

    if (shouldUseAiEngine(apiKeys)) {
      const translations = await GeminiAI.translateTexts([text], from, to, apiKeys);
      const translated = translations?.[0];
      if (translated && translated.trim()) {
        return {
          text: translated,
          detectedLang: from,
          usedService: `ai:${apiKeys.aiProvider || 'gemini'}`,
        };
      }

      return {
        text: null,
        detectedLang: from,
        usedService: `ai:${apiKeys.aiProvider || 'gemini'}`,
      };
    }

    let apis = [];
    if (strictProvider) {
      if (provider === 'google' && apiKeys.googleKey) apis.push({ name: 'googlePaid', func: TranslateProvider.googlePaid, key: apiKeys.googleKey });
      if (provider === 'azure' && apiKeys.azureKey) apis.push({ name: 'azure', func: TranslateProvider.azure, key: apiKeys.azureKey, region: apiKeys.azureRegion });
      if (provider === 'libre' && apiKeys.libreEndpoint) apis.push({ name: 'libre', func: TranslateProvider.libre, endpoint: apiKeys.libreEndpoint, key: apiKeys.libreKey });
    } else if (useFreeMode) {
      apis = [
        { name: 'googleFree', func: TranslateProvider.googleFree },
        { name: 'myMemory', func: TranslateProvider.myMemory },
      ];
    } else {
      if (provider === 'google' && apiKeys.googleKey) apis.push({ name: 'googlePaid', func: TranslateProvider.googlePaid, key: apiKeys.googleKey });
      if (provider === 'azure' && apiKeys.azureKey) apis.push({ name: 'azure', func: TranslateProvider.azure, key: apiKeys.azureKey, region: apiKeys.azureRegion });
      if (provider === 'libre' && apiKeys.libreEnabled && apiKeys.libreEndpoint) apis.push({ name: 'libre', func: TranslateProvider.libre, endpoint: apiKeys.libreEndpoint, key: apiKeys.libreKey });
      if (provider === 'libre') {
        if (!apis.length) return { text: null, detectedLang: from, usedService: 'LIBRE_NOT_CONFIGURED' };
      } else {
        if (apis.length === 0) {
          if (apiKeys.googleKey) apis.push({ name: 'googlePaid', func: TranslateProvider.googlePaid, key: apiKeys.googleKey });
          if (apiKeys.azureKey) apis.push({ name: 'azure', func: TranslateProvider.azure, key: apiKeys.azureKey, region: apiKeys.azureRegion });
        }
        apis.push({ name: 'googleFree', func: TranslateProvider.googleFree });
        apis.push({ name: 'myMemory', func: TranslateProvider.myMemory });
      }
    }

    for (let api of apis) {
      try {
        let providerPromise;
        if (api.name === 'azure') providerPromise = api.func(text, from, to, api.key, api.region);
        else if (api.name === 'libre') providerPromise = api.func(text, from, to, api.endpoint, api.key);
        else providerPromise = api.key ? api.func(text, from, to, api.key) : api.func(text, from, to);
        const result = await withTimeout(providerPromise, api.name);
        if (result && typeof result === 'object' && result.text && result.text !== text && result.text.length > 0) {
          return result;
        }
      } catch {
        continue;
      }
    }
    return { text, detectedLang: from, usedService: 'FAILED' };
  }

  // Batch translate function — uses Google's batch endpoint for faster multi-text translation
  async function translateBatch({ texts, from = 'auto', to = 'id', provider, apiKeys, useFreeMode, separator }) {
    if (!texts || !Array.isArray(texts) || texts.length === 0) {
      return [];
    }

    const batchSeparator = separator || DEFAULT_BATCH_SEPARATOR;

    const aiEngineSelected = apiKeys?.translationEngine === 'ai';

    if (aiEngineSelected && !hasAiProviderKey(apiKeys)) {
      return Array(texts.length).fill(null);
    }

    if (shouldUseAiEngine(apiKeys)) {
      const aiResults = await GeminiAI.translateTexts(texts, from, to, apiKeys);
      const hasAiResults = aiResults && aiResults.some((result) => typeof result === 'string' && result.trim());
      if (hasAiResults) {
        return aiResults;
      }

      return Array(texts.length).fill(null);
    }

    // Try batch API first (Google free batch)
    if (provider !== 'libre' && (useFreeMode || !apiKeys?.googleKey)) {
      try {
        const batchResult = await withTimeout(
          TranslateProvider.googleFreeBatch(texts, from, to),
          'googleFreeBatch'
        );
        if (batchResult && Array.isArray(batchResult) && batchResult.length === texts.length) {
          return batchResult;
        }
      } catch {
        // Fall through to the next strategy.
      }
    }

    // Fallback #2: translate all batch text in a single request, then split.
    // This is more resilient on long article pages where provider-specific
    // multi-q endpoints can fail intermittently.
    try {
      const joined = texts.join(batchSeparator);
      const joinedResult = await translate({
        text: joined,
        from,
        to,
        provider,
        apiKeys,
        useFreeMode,
      });

      const translatedJoined = joinedResult?.text;
      if (translatedJoined && translatedJoined !== joined) {
        const split = translatedJoined.split(batchSeparator);
        // Only an exact segment count can be mapped back to the inputs. A
        // partial slice would shift every later translation onto the wrong
        // text, so anything else falls through to one request per text.
        if (split.length === texts.length) {
          return split;
        }
      }
    } catch {
      // Fall through to single translation fallback.
    }

    // Fallback: translate one by one
    const results = [];
    for (const text of texts) {
      try {
        const result = await translate({ text, from, to, provider, apiKeys, useFreeMode });
        // `translate` echoes the input back when every provider failed; that is
        // a miss, not a translation.
        const failed = !result?.text || result.usedService === 'FAILED';
        results.push(failed ? null : result.text);
      } catch {
        results.push(null);
      }
    }
    return results;
  }

  return { translate, translateBatch };
})();
