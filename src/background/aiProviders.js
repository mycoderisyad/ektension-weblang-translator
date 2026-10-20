import { DEFAULT_MODELS, resolveModel } from '../common/aiModels.js';

export const GEMINI_DEFAULT_MODEL = DEFAULT_MODELS.gemini;
export const AI_REQUEST_TIMEOUT_MS = 45_000;

const RETRY_DELAY_MS = 500;
const MAX_RETRY_AFTER_MS = 5_000;
const CANCEL_MARKER_TTL_MS = 10 * 60_000;

const activeRequests = new Map(); // requestId -> AbortController of the fetch in flight
const cancelledRequests = new Map(); // requestId -> time of cancellation

export class AiProviderError extends Error {
  constructor(message, { provider, model, status = 0, code = 'provider_error', retryable = false, retryAfterMs } = {}) {
    super(message);
    this.name = 'AiProviderError';
    this.provider = provider || 'unknown';
    this.model = model || '';
    this.status = status;
    this.code = code;
    this.retryable = retryable;
    this.retryAfterMs = retryAfterMs;
  }

  toJSON() {
    return {
      message: this.message,
      provider: this.provider,
      model: this.model,
      status: this.status,
      code: this.code,
      retryable: this.retryable,
    };
  }
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const isRetryableStatus = (status) => status === 429 || status >= 500;

function extractErrorMessage(payload, fallback) {
  return payload?.error?.message || payload?.message || fallback;
}

function parseRetryAfter(value) {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return seconds * 1000;
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : undefined;
}

function pruneCancelled() {
  const now = Date.now();
  for (const [id, at] of cancelledRequests) {
    if (now - at > CANCEL_MARKER_TTL_MS) cancelledRequests.delete(id);
  }
}

export function isRequestCancelled(requestId) {
  return !!requestId && cancelledRequests.has(requestId);
}

/** Forgets a finished job's cancellation marker. */
export function finishAiRequest(requestId) {
  if (requestId) cancelledRequests.delete(requestId);
}

export function cancelledError(provider, model) {
  return new AiProviderError('Request cancelled', { provider, model, code: 'cancelled' });
}

/**
 * Marks a job as cancelled and aborts its request in flight, if any. The mark
 * also stops requests that have not started yet (the next chunk, a retry).
 */
export function cancelAiRequest(requestId) {
  if (!requestId) return false;
  pruneCancelled();
  cancelledRequests.set(requestId, Date.now());
  const controller = activeRequests.get(requestId);
  activeRequests.delete(requestId);
  controller?.abort('cancelled');
  return true;
}

async function requestJson(url, init, {
  provider,
  model,
  requestId,
  timeout = AI_REQUEST_TIMEOUT_MS,
  signal,
} = {}) {
  let lastError;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (isRequestCancelled(requestId) || (signal?.aborted && signal.reason !== 'timeout')) {
      throw cancelledError(provider, model);
    }
    if (signal?.aborted) {
      throw new AiProviderError('Request timed out', { provider, model, code: 'timeout' });
    }

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort('timeout');
    }, timeout);
    const onParentAbort = () => controller.abort(signal.reason);
    signal?.addEventListener('abort', onParentAbort, { once: true });
    if (requestId) activeRequests.set(requestId, controller);

    try {
      const response = await fetch(url, { ...init, signal: controller.signal });
      const raw = await response.text();
      let payload;
      try { payload = raw ? JSON.parse(raw) : {}; }
      catch { payload = { message: raw.slice(0, 500) }; }

      if (!response.ok) {
        throw new AiProviderError(
          extractErrorMessage(payload, `${provider} returned HTTP ${response.status}`),
          {
            provider,
            model,
            status: response.status,
            code: 'http_error',
            retryable: isRetryableStatus(response.status),
            retryAfterMs: parseRetryAfter(response.headers?.get?.('retry-after')),
          }
        );
      }
      // OpenRouter reports some upstream failures with HTTP 200.
      if (payload?.error && !payload.choices && !payload.candidates) {
        const status = Number(payload.error.code) || 0;
        throw new AiProviderError(extractErrorMessage(payload, `${provider} returned an error`), {
          provider, model, status, code: 'provider_error', retryable: isRetryableStatus(status),
        });
      }
      return payload;
    } catch (error) {
      if (error instanceof AiProviderError) {
        lastError = error;
      } else if (controller.signal.aborted) {
        // fetch rejects with the abort reason itself, so the cause is decided
        // here rather than from the error's name.
        const cancelled = isRequestCancelled(requestId) || (!timedOut && signal?.reason !== 'timeout');
        lastError = cancelled
          ? cancelledError(provider, model)
          : new AiProviderError('Request timed out', { provider, model, code: 'timeout' });
      } else {
        lastError = new AiProviderError(error?.message || 'Network request failed', {
          provider, model, code: 'network_error', retryable: true,
        });
      }

      if (attempt === 0 && lastError.retryable) {
        const wait = Math.min(MAX_RETRY_AFTER_MS, Math.max(RETRY_DELAY_MS, lastError.retryAfterMs || 0));
        await delay(wait);
        continue;
      }
      throw lastError;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onParentAbort);
      if (requestId && activeRequests.get(requestId) === controller) activeRequests.delete(requestId);
    }
  }
  throw lastError;
}

export function extractGeminiText(data) {
  const parts = data?.candidates?.[0]?.content?.parts || [];
  return parts.map((part) => part?.text || '').join('').trim() || null;
}

export async function geminiRequest({ key, model = GEMINI_DEFAULT_MODEL, contents, generationConfig, requestId, signal, timeout }) {
  if (!key) {
    throw new AiProviderError('Gemini API key is not configured', {
      provider: 'gemini', model, code: 'missing_key',
    });
  }

  return requestJson(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ contents, ...(generationConfig ? { generationConfig } : {}) }),
    },
    { provider: 'gemini', model, requestId, signal, timeout }
  );
}

async function gemini(prompt, key, model, options = {}) {
  const modelName = model || GEMINI_DEFAULT_MODEL;
  const data = await geminiRequest({
    key,
    model: modelName,
    requestId: options.requestId,
    signal: options.signal,
    timeout: options.timeout,
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: options.generationConfig,
  });

  const blockReason = data?.promptFeedback?.blockReason;
  if (blockReason) {
    throw new AiProviderError(`Gemini blocked this content (${blockReason})`, {
      provider: 'gemini', model: modelName, code: 'blocked',
    });
  }
  const text = extractGeminiText(data);
  if (!text) {
    const finishReason = data?.candidates?.[0]?.finishReason;
    if (finishReason && finishReason !== 'STOP') {
      throw new AiProviderError(`Gemini stopped without a result (${finishReason})`, {
        provider: 'gemini', model: modelName, code: finishReason === 'MAX_TOKENS' ? 'truncated' : 'blocked',
      });
    }
    throw new AiProviderError('Gemini returned no text', {
      provider: 'gemini', model: modelName, code: 'empty_response',
    });
  }
  return text;
}

/** OpenAI o-series and GPT-5 or newer are reasoning models. */
export function isReasoningModel(model) {
  return /^(?:openai\/)?(?:o\d|gpt-(?:[5-9]|\d{2,}))/i.test(String(model || ''));
}

// Optional request fields a model may reject with HTTP 400; they are dropped
// and the request is sent once more.
const OPTIONAL_CHAT_FIELDS = ['reasoning_effort', 'response_format', 'max_completion_tokens', 'max_tokens'];

/**
 * Chat Completions body. `temperature` is never sent: current reasoning models
 * (gpt-6-luna, gpt-6.1-sol, claude-haiku-5.5 on OpenRouter) reject it, and the
 * default suits translation and analysis.
 */
export function buildChatBody(provider, model, prompt, { json = false } = {}) {
  const body = { model, messages: [{ role: 'user', content: prompt }] };
  const reasoning = isReasoningModel(model);
  if (provider === 'openai') {
    // max_tokens is deprecated on OpenAI Chat Completions; the replacement
    // also covers reasoning tokens, hence the larger budget.
    body.max_completion_tokens = reasoning ? 16_000 : 4096;
    if (reasoning) body.reasoning_effort = 'low';
  } else {
    body.max_tokens = reasoning ? 16_000 : 4096;
  }
  // JSON mode only accepts objects, so it is used for analysis, not for the
  // array-shaped translation output.
  if (json) body.response_format = { type: 'json_object' };
  return body;
}

/** The optional field a 400 error complains about, if any. */
export function rejectedOptionalField(error, body) {
  if (!(error instanceof AiProviderError) || error.status !== 400) return null;
  const message = String(error.message || '');
  return OPTIONAL_CHAT_FIELDS.find((field) => field in body && message.includes(field)) || null;
}

async function openaiCompatible(prompt, key, model, baseUrl, provider, extraHeaders = {}, options = {}) {
  if (!key) {
    throw new AiProviderError(`${provider} API key is not configured`, {
      provider, model, code: 'missing_key',
    });
  }

  const body = buildChatBody(provider, model, prompt, options);
  const send = () => requestJson(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}`, ...extraHeaders },
    body: JSON.stringify(body),
  }, { provider, model, requestId: options.requestId, signal: options.signal, timeout: options.timeout });

  let data;
  try {
    data = await send();
  } catch (error) {
    const field = rejectedOptionalField(error, body);
    if (!field) throw error;
    delete body[field];
    data = await send();
  }

  const choice = data?.choices?.[0];
  const text = choice?.message?.content?.trim();
  if (!text) {
    const finishReason = choice?.finish_reason;
    if (finishReason === 'content_filter') {
      throw new AiProviderError(`${provider} blocked this content`, { provider, model, code: 'blocked' });
    }
    throw new AiProviderError(
      finishReason === 'length' ? `${provider} ran out of output tokens` : `${provider} returned no text`,
      { provider, model, code: finishReason === 'length' ? 'truncated' : 'empty_response' }
    );
  }
  return text;
}

const openai = (prompt, key, model, options) => openaiCompatible(
  prompt, key, model || DEFAULT_MODELS.openai, 'https://api.openai.com/v1', 'openai', {}, options
);

const openrouter = (prompt, key, model, options) => openaiCompatible(
  prompt,
  key,
  model || DEFAULT_MODELS.openrouter,
  'https://openrouter.ai/api/v1',
  'openrouter',
  {
    'HTTP-Referer': 'https://github.com/mycoderisyad/weblang-translator',
    'X-Title': 'WebLang Translator',
  },
  options
);

export const PROVIDERS = {
  gemini: { generate: gemini, keyField: 'geminiKey', modelField: 'geminiModel', defaultModel: GEMINI_DEFAULT_MODEL },
  openai: { generate: openai, keyField: 'openaiKey', modelField: 'openaiModel', defaultModel: DEFAULT_MODELS.openai },
  openrouter: { generate: openrouter, keyField: 'openrouterKey', modelField: 'openrouterModel', defaultModel: DEFAULT_MODELS.openrouter },
};

export function getAiProviderInfo(settings = {}) {
  const name = PROVIDERS[settings.aiProvider] ? settings.aiProvider : 'gemini';
  const provider = PROVIDERS[name];
  // Shut-down models are swapped for the provider's recommended replacement.
  const model = resolveModel(name, settings[provider.modelField]);
  return {
    name,
    model,
    key: settings[provider.keyField] || '',
    provider,
  };
}

export function resolveProvider(settings = {}, options = {}) {
  const info = getAiProviderInfo(settings);
  return (prompt, requestOptions = {}) => info.provider.generate(
    prompt,
    info.key,
    info.model,
    { ...options, ...requestOptions }
  );
}
