import { TranslateProvider } from './providers.js';

export const UniversalTranslator = (() => {
  const PROVIDER_TIMEOUT_MS = 15000;
  const DEFAULT_BATCH_SEPARATOR = '\n\u200B\n';

  function withTimeout(promise, providerName, timeoutMs = PROVIDER_TIMEOUT_MS) {
    return Promise.race([
      promise,
      new Promise((_, reject) => {
        setTimeout(() => reject(new Error(`${providerName} request timed out after ${timeoutMs}ms`)), timeoutMs);
      })
    ]);
  }

  async function translate({ text, from = 'auto', to = 'id', provider, apiKeys, useFreeMode }) {
    if (!text || text.length < 2 || /^\s*$/.test(text) || /^\d+$/.test(text)) {
      return { text, detectedLang: from, usedService: 'NONE' };
    }
    if (from !== 'auto' && from === to) {
      return { text, detectedLang: from, usedService: 'SAME_LANG' };
    }

    let apis = [];
    if (useFreeMode) {
      apis = [
        { name: 'googleFree', func: TranslateProvider.googleFree },
        { name: 'myMemory', func: TranslateProvider.myMemory },
        { name: 'libre', func: TranslateProvider.libre },
      ];
    } else {
      if (provider === 'google' && apiKeys.googleKey) apis.push({ name: 'googlePaid', func: TranslateProvider.googlePaid, key: apiKeys.googleKey });
      if (provider === 'azure' && apiKeys.azureKey) apis.push({ name: 'azure', func: TranslateProvider.azure, key: apiKeys.azureKey });
      if (apis.length === 0) {
        if (apiKeys.googleKey) apis.push({ name: 'googlePaid', func: TranslateProvider.googlePaid, key: apiKeys.googleKey });
        if (apiKeys.azureKey) apis.push({ name: 'azure', func: TranslateProvider.azure, key: apiKeys.azureKey });
      }
      apis.push({ name: 'googleFree', func: TranslateProvider.googleFree });
      apis.push({ name: 'myMemory', func: TranslateProvider.myMemory });
      apis.push({ name: 'libre', func: TranslateProvider.libre });
    }

    for (let api of apis) {
      try {
        const providerPromise = api.key
          ? api.func(text, from, to, api.key)
          : api.func(text, from, to);
        const result = await withTimeout(providerPromise, api.name);
        if (result && typeof result === 'object' && result.text && result.text !== text && result.text.length > 0) {
          return result;
        }
      } catch (error) {
        console.warn(`[Translator] ${api.name} failed:`, error?.message || error);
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

    // Try batch API first (Google free batch)
    if (useFreeMode || !apiKeys?.googleKey) {
      try {
        const batchResult = await withTimeout(
          TranslateProvider.googleFreeBatch(texts, from, to),
          'googleFreeBatch'
        );
        if (batchResult && Array.isArray(batchResult) && batchResult.length === texts.length) {
          return batchResult;
        }
      } catch (err) {
        console.warn('[Translator] Batch API failed, falling back to joined:', err?.message || err);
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
        if (split.length === texts.length) {
          return split;
        }
        // If split length doesn't match, try to salvage what we can
        if (split.length > 0) {
          console.warn(`[Translator] Batch split mismatch: expected ${texts.length}, got ${split.length}`);
          // Return what we have, pad with nulls if needed
          const result = split.slice(0, texts.length);
          while (result.length < texts.length) {
            result.push(null);
          }
          return result;
        }
      }
    } catch (err) {
      console.warn('[Translator] Joined batch fallback failed:', err?.message || err);
    }

    // Fallback: translate one by one
    const results = [];
    for (const text of texts) {
      try {
        const result = await translate({ text, from, to, provider, apiKeys, useFreeMode });
        results.push(result?.text || null);
      } catch {
        results.push(null);
      }
    }
    return results;
  }

  return { translate, translateBatch };
})();
