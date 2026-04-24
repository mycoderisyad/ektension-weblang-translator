import { GoogleGenAI } from '@google/genai';

const OPENAI_COMPATIBLE_DEFAULTS = {
  temperature: 0.3,
  max_tokens: 4096,
};

const GEMINI_DEFAULT_MODEL = 'gemini-2.5-flash-lite';
const geminiClients = new Map();

function createGeminiClient(key) {
  if (!key) {
    return null;
  }

  const existing = geminiClients.get(key);
  if (existing) {
    return existing;
  }

  const client = new GoogleGenAI({ apiKey: key });
  geminiClients.set(key, client);
  return client;
}

function extractGeminiText(data) {
  if (!data) {
    return null;
  }

  if (typeof data.text === 'function') {
    const value = data.text();
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
  }

  if (typeof data.text === 'string' && data.text.trim()) {
    return data.text.trim();
  }

  const parts = data?.candidates?.[0]?.content?.parts || [];
  const textPart = parts.find((part) => typeof part?.text === 'string' && part.text.trim());
  return textPart?.text?.trim() || null;
}

async function gemini(prompt, key, model) {
  const client = createGeminiClient(key);
  const modelName = model || GEMINI_DEFAULT_MODEL;
  if (!client) {
    return null;
  }

  try {
    const data = await client.models.generateContent({
      model: modelName,
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
    });
    return extractGeminiText(data);
  } catch (error) {
    console.error('[AIProviders] Gemini request failed:', error);
    return null;
  }
}

async function openaiCompatible(prompt, key, model, baseUrl, extraHeaders = {}) {
  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
        ...extraHeaders,
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: prompt }],
        ...OPENAI_COMPATIBLE_DEFAULTS,
      }),
    });

    if (!res.ok) {
      const errorText = await res.text();
      throw new Error(`API Error: ${res.status} - ${errorText}`);
    }

    const data = await res.json();
    return data?.choices?.[0]?.message?.content || null;
  } catch (error) {
    console.error('[AIProviders] OpenAI-compatible request failed:', error);
    return null;
  }
}

function openai(prompt, key, model) {
  return openaiCompatible(
    prompt,
    key,
    model || 'gpt-4o-mini',
    'https://api.openai.com/v1'
  );
}

function openrouter(prompt, key, model) {
  return openaiCompatible(
    prompt,
    key,
    model || 'openai/gpt-4o-mini',
    'https://openrouter.ai/api/v1',
    {
      'HTTP-Referer': 'https://github.com/mycoderisyad/weblang-translator',
      'X-Title': 'WebLang Translator',
    }
  );
}

const PROVIDERS = {
  gemini: { generate: gemini, keyField: 'geminiKey', modelField: 'geminiModel' },
  openai: { generate: openai, keyField: 'openaiKey', modelField: 'openaiModel' },
  openrouter: { generate: openrouter, keyField: 'openrouterKey', modelField: 'openrouterModel' },
};

export function resolveProvider(settings) {
  const providerName = settings.aiProvider || 'gemini';
  const provider = PROVIDERS[providerName] || PROVIDERS.gemini;
  const key = settings[provider.keyField];
  const model = settings[provider.modelField];

  if (!key) return null;

  return (prompt) => provider.generate(prompt, key, model);
}

export { gemini, openai, openrouter, PROVIDERS, createGeminiClient, extractGeminiText, GEMINI_DEFAULT_MODEL };
