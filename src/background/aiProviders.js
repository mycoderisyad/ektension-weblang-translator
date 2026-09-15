const OPENAI_COMPATIBLE_DEFAULTS = { temperature: 0.3, max_tokens: 4096 };

export const GEMINI_DEFAULT_MODEL = 'gemini-2.5-flash-lite';
export const AI_REQUEST_TIMEOUT_MS = 45_000;

const activeRequests = new Map();
const cancelledRequests = new Set();

export class AiProviderError extends Error {
  constructor(message, { provider, model, status = 0, code = 'provider_error', retryable = false } = {}) {
    super(message);
    this.name = 'AiProviderError';
    this.provider = provider || 'unknown';
    this.model = model || '';
    this.status = status;
    this.code = code;
    this.retryable = retryable;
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

async function requestJson(url, init, { provider, model, requestId, timeout = AI_REQUEST_TIMEOUT_MS } = {}) {
  let lastError;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (requestId && cancelledRequests.has(requestId)) {
      cancelledRequests.delete(requestId);
      throw new AiProviderError('Request cancelled', { provider, model, code: 'cancelled' });
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort('timeout'), timeout);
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
          }
        );
      }
      if (requestId) cancelledRequests.delete(requestId);
      return payload;
    } catch (error) {
      if (error instanceof AiProviderError) {
        lastError = error;
      } else if (error?.name === 'AbortError') {
        const cancelled = requestId && cancelledRequests.has(requestId);
        lastError = new AiProviderError(cancelled ? 'Request cancelled' : 'Request timed out', {
          provider,
          model,
          code: cancelled ? 'cancelled' : 'timeout',
          retryable: !cancelled,
        });
      } else {
        lastError = new AiProviderError(error?.message || 'Network request failed', {
          provider,
          model,
          code: 'network_error',
          retryable: true,
        });
      }

      if (attempt === 0 && lastError.retryable && lastError.code !== 'cancelled') {
        await delay(500);
        continue;
      }
      if (requestId) cancelledRequests.delete(requestId);
      throw lastError;
    } finally {
      clearTimeout(timer);
      if (requestId && activeRequests.get(requestId) === controller) activeRequests.delete(requestId);
    }
  }
  throw lastError;
}

export function cancelAiRequest(requestId) {
  if (!requestId) return false;
  const controller = activeRequests.get(requestId);
  if (!controller) return false;
  cancelledRequests.add(requestId);
  activeRequests.delete(requestId);
  controller.abort('cancelled');
  return true;
}

export function extractGeminiText(data) {
  const parts = data?.candidates?.[0]?.content?.parts || [];
  return parts.map((part) => part?.text || '').join('').trim() || null;
}

export async function geminiRequest({ key, model = GEMINI_DEFAULT_MODEL, contents, generationConfig, requestId }) {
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
    { provider: 'gemini', model, requestId }
  );
}

async function gemini(prompt, key, model, options = {}) {
  const modelName = model || GEMINI_DEFAULT_MODEL;
  const data = await geminiRequest({
    key,
    model: modelName,
    requestId: options.requestId,
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: options.generationConfig,
  });
  const text = extractGeminiText(data);
  if (!text) {
    throw new AiProviderError('Gemini returned no text', {
      provider: 'gemini', model: modelName, code: 'empty_response',
    });
  }
  return text;
}

async function openaiCompatible(prompt, key, model, baseUrl, provider, extraHeaders = {}, options = {}) {
  if (!key) {
    throw new AiProviderError(`${provider} API key is not configured`, {
      provider, model, code: 'missing_key',
    });
  }

  const data = await requestJson(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}`, ...extraHeaders },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: prompt }],
      ...OPENAI_COMPATIBLE_DEFAULTS,
    }),
  }, { provider, model, requestId: options.requestId });

  const text = data?.choices?.[0]?.message?.content?.trim();
  if (!text) {
    throw new AiProviderError(`${provider} returned no text`, {
      provider, model, code: 'empty_response',
    });
  }
  return text;
}

const openai = (prompt, key, model, options) => openaiCompatible(
  prompt, key, model || 'gpt-4o-mini', 'https://api.openai.com/v1', 'openai', {}, options
);

const openrouter = (prompt, key, model, options) => openaiCompatible(
  prompt,
  key,
  model || 'openai/gpt-4o-mini',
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
  openai: { generate: openai, keyField: 'openaiKey', modelField: 'openaiModel', defaultModel: 'gpt-4o-mini' },
  openrouter: { generate: openrouter, keyField: 'openrouterKey', modelField: 'openrouterModel', defaultModel: 'openai/gpt-4o-mini' },
};

export function getAiProviderInfo(settings = {}) {
  const name = PROVIDERS[settings.aiProvider] ? settings.aiProvider : 'gemini';
  const provider = PROVIDERS[name];
  return {
    name,
    model: settings[provider.modelField] || provider.defaultModel,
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
