import { TranslateProvider } from './providers.js';
import { AiService } from './aiService.js';
import { RateLimiter } from './rateLimiter.js';
import { DEFAULT_TARGET_LANG } from '../common/storage.js';

export const PROVIDER_TIMEOUT_MS = 15000;
// Stays under the content script's 45 s message timeout.
export const BATCH_DEADLINE_MS = 40000;
const PER_ITEM_CONCURRENCY = 3;

function hasAiProviderKey(apiKeys = {}) {
  const aiProvider = apiKeys.aiProvider || 'gemini';
  if (aiProvider === 'openai') return !!apiKeys.openaiKey?.trim();
  if (aiProvider === 'openrouter') return !!apiKeys.openrouterKey?.trim();
  return !!apiKeys.geminiKey?.trim();
}

/** Signal that aborts on `parent` abort or after `ms`. Call `done()` to release it. */
export function linkedDeadline(parent, ms) {
  const controller = new AbortController();
  const onAbort = () => controller.abort(parent.reason);
  if (parent?.aborted) controller.abort(parent.reason);
  else parent?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => controller.abort('timeout'), ms);
  return {
    signal: controller.signal,
    done() {
      clearTimeout(timer);
      parent?.removeEventListener('abort', onAbort);
    },
  };
}

/**
 * Runs `run(signal)` with a timeout. Unlike a plain Promise.race, the timeout
 * also aborts the underlying fetch.
 */
export async function withDeadline(run, name, ms, parentSignal) {
  const deadline = linkedDeadline(parentSignal, ms);
  const aborted = new Promise((_, reject) => {
    deadline.signal.addEventListener('abort', () => reject(new Error(`${name} aborted (${deadline.signal.reason})`)), { once: true });
  });
  aborted.catch(() => {});
  try {
    return await Promise.race([Promise.resolve().then(() => run(deadline.signal)), aborted]);
  } finally {
    deadline.done();
  }
}

/** Providers to try, in order, for the current settings. */
function providerChain({ provider, apiKeys = {}, useFreeMode, strictProvider, from }) {
  const P = TranslateProvider;
  const google = apiKeys.googleKey ? {
    name: 'googlePaid',
    single: (text, f, t, o) => P.googlePaid(text, f, t, apiKeys.googleKey, o),
    batch: (texts, f, t, o) => P.googlePaidBatch(texts, f, t, apiKeys.googleKey, o),
  } : null;
  const azure = apiKeys.azureKey ? {
    name: 'azure',
    single: (text, f, t, o) => P.azure(text, f, t, apiKeys.azureKey, apiKeys.azureRegion, o),
    batch: (texts, f, t, o) => P.azureBatch(texts, f, t, apiKeys.azureKey, apiKeys.azureRegion, o),
  } : null;
  const libre = apiKeys.libreEndpoint ? {
    name: 'libre',
    single: (text, f, t, o) => P.libre(text, f, t, apiKeys.libreEndpoint, apiKeys.libreKey, o),
  } : null;
  const googleFree = {
    name: 'googleFree',
    single: (text, f, t, o) => P.googleFree(text, f, t, o),
    batch: (texts, f, t, o) => P.googleFreeBatch(texts, f, t, o),
    batchName: 'googleFreeBatch',
  };
  const myMemory = from === 'auto' ? null : {
    name: 'myMemory',
    single: (text, f, t, o) => P.myMemory(text, f, t, o),
    markupUnsafe: true,
  };

  if (strictProvider) return [{ google, azure, libre }[provider]].filter(Boolean);
  if (useFreeMode) return [googleFree, myMemory].filter(Boolean);
  if (provider === 'libre') return apiKeys.libreEnabled && libre ? [libre] : [];

  const chosen = provider === 'azure' ? azure : provider === 'google' ? google : null;
  const keyed = chosen ? [chosen] : [google, azure].filter(Boolean);
  return [...keyed, googleFree, myMemory].filter(Boolean);
}

/**
 * Providers allowed for this format, skipping those in backoff (but never all
 * of them). `forBatch` checks the batch endpoint's backoff, which is tracked
 * separately from the single-text endpoint.
 */
function usableProviders(chain, format, { forBatch = false } = {}) {
  const allowed = chain.filter((entry) => !(format === 'markup' && entry.markupUnsafe) && (!forBatch || entry.batch));
  const ready = allowed.filter((entry) => !RateLimiter.isBackingOff(forBatch ? (entry.batchName || entry.name) : entry.name));
  return ready.length ? ready : allowed;
}

async function callProvider(name, run, signal) {
  try {
    await RateLimiter.acquire(name, signal);
    const result = await withDeadline(run, name, PROVIDER_TIMEOUT_MS, signal);
    if (result) RateLimiter.recordProviderSuccess(name);
    else if (!signal?.aborted) RateLimiter.recordProviderFailure(name);
    return result;
  } catch {
    if (!signal?.aborted) RateLimiter.recordProviderFailure(name);
    return null;
  }
}

async function mapWithConcurrency(items, limit, worker) {
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      await worker(items[index], index);
    }
  });
  await Promise.all(runners);
}

export const UniversalTranslator = (() => {
  /**
   * Translates one text. `usedService` is 'IDENTITY' when the provider
   * returned the text unchanged (names, text already in the target language)
   * and 'FAILED' when every provider failed.
   */
  async function translate({
    text,
    from = 'auto',
    to = DEFAULT_TARGET_LANG,
    provider,
    apiKeys = {},
    useFreeMode,
    strictProvider = false,
    signal,
    format = 'text',
  }) {
    if (!text || text.length < 2 || /^\s*$/.test(text) || /^\d+$/.test(text)) {
      return { text, detectedLang: from, usedService: 'NONE' };
    }
    if (from !== 'auto' && from === to) {
      return { text, detectedLang: from, usedService: 'SAME_LANG' };
    }

    if (!strictProvider && apiKeys.translationEngine === 'ai') {
      const usedService = `ai:${apiKeys.aiProvider || 'gemini'}`;
      if (!hasAiProviderKey(apiKeys)) return { text: null, detectedLang: from, usedService };
      const aiDeadline = linkedDeadline(signal, BATCH_DEADLINE_MS);
      const translations = await AiService.translateTexts([text], from, to, apiKeys, { signal: aiDeadline.signal, format })
        .finally(() => aiDeadline.done());
      const translated = translations?.[0];
      return { text: translated?.trim() ? translated : null, detectedLang: from, usedService };
    }

    const chain = providerChain({ provider, apiKeys, useFreeMode, strictProvider, from });
    if (!chain.length) {
      return { text: null, detectedLang: from, usedService: provider === 'libre' ? 'LIBRE_NOT_CONFIGURED' : 'FAILED' };
    }

    for (const entry of usableProviders(chain, format)) {
      if (signal?.aborted) break;
      const result = await callProvider(entry.name, (s) => entry.single(text, from, to, { signal: s, format }), signal);
      const translated = result?.text?.trim();
      if (!translated) continue;
      if (translated === text.trim()) {
        return { text, detectedLang: result.detectedLang || from, usedService: 'IDENTITY' };
      }
      return { ...result, text: translated };
    }
    return { text, detectedLang: from, usedService: 'FAILED' };
  }

  /**
   * Translates several texts, preserving order. Returns one entry per input:
   * the translation (possibly identical to the input) or null on failure.
   */
  async function translateBatch({
    texts,
    from = 'auto',
    to = DEFAULT_TARGET_LANG,
    provider,
    apiKeys = {},
    useFreeMode,
    format = 'text',
    signal,
  }) {
    if (!Array.isArray(texts) || texts.length === 0) return [];
    const results = texts.map(() => null);

    if (apiKeys.translationEngine === 'ai') {
      if (!hasAiProviderKey(apiKeys)) return results;
      // Retries and adaptive splitting must still finish before the content
      // script's message timeout.
      const aiDeadline = linkedDeadline(signal, BATCH_DEADLINE_MS);
      try {
        const aiResults = await AiService.translateTexts(texts, from, to, apiKeys, { signal: aiDeadline.signal, format });
        return Array.isArray(aiResults) ? aiResults.map((value) => (value?.trim() ? value : null)) : results;
      } finally {
        aiDeadline.done();
      }
    }

    const deadline = linkedDeadline(signal, BATCH_DEADLINE_MS);
    try {
      const chain = providerChain({ provider, apiKeys, useFreeMode, from });
      const fill = (values) => values.forEach((value, index) => {
        if (results[index] === null && typeof value === 'string' && value.trim()) results[index] = value;
      });

      // 1. One request for the whole batch, with the first batch-capable provider that answers.
      for (const entry of usableProviders(chain, format, { forBatch: true })) {
        if (deadline.signal.aborted) break;
        const name = entry.batchName || entry.name;
        const values = await callProvider(name, (s) => entry.batch(texts, from, to, { signal: s, format }), deadline.signal);
        if (Array.isArray(values) && values.length === texts.length) {
          fill(values);
          break;
        }
      }

      // 2. One request per missing text, a few at a time, until the deadline.
      const missing = results.map((value, index) => (value === null ? index : -1)).filter((index) => index >= 0);
      await mapWithConcurrency(missing, PER_ITEM_CONCURRENCY, async (index) => {
        if (deadline.signal.aborted) return;
        const result = await translate({
          text: texts[index], from, to, provider, apiKeys, useFreeMode, format, signal: deadline.signal,
        });
        if (result?.text && result.usedService !== 'FAILED' && result.usedService !== 'LIBRE_NOT_CONFIGURED') {
          results[index] = result.text;
        }
      });
      return results;
    } finally {
      deadline.done();
    }
  }

  return { translate, translateBatch };
})();
