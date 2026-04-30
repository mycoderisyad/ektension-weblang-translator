import {
  DEFAULT_GEMINI_TTS_VOICE,
  GEMINI_TTS_MODEL,
  normalizeGeminiTtsVoice
} from '../common/geminiTts.js';
import { getLanguageName } from '../common/languages.js';
import { resolveProvider, createGeminiClient } from './aiProviders.js';

const AI_TRANSLATE_MAX_SPLIT_DEPTH = 2;

function ensureProviderSettings(settings, key, model) {
  if (settings && settings.aiProvider) {
    return settings;
  }

  return {
    aiProvider: 'gemini',
    geminiKey: key,
    geminiModel: model,
  };
}

function parseJsonArrayOutput(rawText, expectedLength) {
  if (!rawText || typeof rawText !== 'string') {
    return null;
  }

  const trimmed = rawText.trim();

  const candidates = [trimmed];
  const firstBracket = trimmed.indexOf('[');
  const lastBracket = trimmed.lastIndexOf(']');
  if (firstBracket !== -1 && lastBracket !== -1 && lastBracket > firstBracket) {
    candidates.push(trimmed.slice(firstBracket, lastBracket + 1));
  }

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (!Array.isArray(parsed)) {
        continue;
      }
      const normalized = parsed
        .map((item) => (typeof item === 'string' ? item.trim() : ''));

      if (expectedLength === 1 && normalized.length > 0) {
        return [normalized[0]];
      }

      if (normalized.length !== expectedLength) {
        continue;
      }

      return normalized;
    } catch {
      continue;
    }
  }

  if (expectedLength === 1) {
    const plainText = trimmed
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, '')
      .trim();

    if (plainText) {
      return [plainText.replace(/^"|"$/g, '').trim()];
    }
  }

  return null;
}

function buildTranslatePrompt(texts, sourceLang, targetLang) {
  const sourceName = sourceLang === 'auto' ? 'auto-detected language' : getLanguageName(sourceLang);
  const targetName = getLanguageName(targetLang);
  const jsonInput = JSON.stringify(texts);

  return [
    `Translate each text from ${sourceName} to ${targetName}.`,
    'Return ONLY a valid JSON array of translated strings with the exact same item count and order.',
    'Do not add markdown, numbering, or extra explanations.',
    `Input JSON array: ${jsonInput}`,
  ].join('\n');
}

async function translateBatchOnce(generate, texts, sourceLang, targetLang) {
  try {
    const prompt = buildTranslatePrompt(texts, sourceLang, targetLang);
    const raw = await generate(prompt);
    if (!raw || typeof raw !== 'string') {
      return {
        translations: null,
        hardFailure: true,
      };
    }

    return {
      translations: parseJsonArrayOutput(raw, texts.length),
      hardFailure: false,
    };
  } catch (error) {
    console.error('[AIService] Batch AI translation failed:', error);
    return {
      translations: null,
      hardFailure: true,
    };
  }
}

async function translateWithAdaptiveSplit(generate, texts, sourceLang, targetLang, depth = 0) {
  const { translations, hardFailure } = await translateBatchOnce(
    generate,
    texts,
    sourceLang,
    targetLang
  );

  if (translations) {
    return translations;
  }

  if (hardFailure || texts.length <= 1 || depth >= AI_TRANSLATE_MAX_SPLIT_DEPTH) {
    return Array(texts.length).fill(null);
  }

  const splitIndex = Math.ceil(texts.length / 2);
  const left = texts.slice(0, splitIndex);
  const right = texts.slice(splitIndex);

  const leftResult = await translateWithAdaptiveSplit(
    generate,
    left,
    sourceLang,
    targetLang,
    depth + 1
  );
  const rightResult = await translateWithAdaptiveSplit(
    generate,
    right,
    sourceLang,
    targetLang,
    depth + 1
  );

  return [...leftResult, ...rightResult];
}

function extractAudioPayload(data) {
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const audioPart = parts.find((part) => part.inlineData?.data);

  if (!audioPart?.inlineData?.data) return null;

  const mimeType = audioPart.inlineData.mimeType || 'audio/L16;rate=24000';
  const rateMatch = mimeType.match(/rate=(\d+)/i);

  return {
    audioBase64: audioPart.inlineData.data,
    mimeType,
    sampleRate: rateMatch ? Number(rateMatch[1]) : 24000,
    channelCount: 1,
    bitsPerSample: 16,
  };
}

const GeminiAI = (() => {
  async function summarize(text, key, targetLang = 'id', model, settings) {
    const langName = getLanguageName(targetLang);
    const prompt = `Create a brief and easy-to-understand summary of the following text in ${langName}:\n\n${text}`;
    const generate = resolveProvider(ensureProviderSettings(settings, key, model));
    if (!generate) return null;
    return generate(prompt);
  }

  async function analyze(text, key, targetLang = 'id', model, settings) {
    const langName = getLanguageName(targetLang);
    const prompt = `Analyze the following text in ${langName}. Provide results including: sentiment, readability level, and main themes.\n\nText:\n${text}`;
    const generate = resolveProvider(ensureProviderSettings(settings, key, model));
    if (!generate) return null;
    return generate(prompt);
  }

  async function keywords(text, key, targetLang = 'id', model, settings) {
    const langName = getLanguageName(targetLang);
    const prompt = `From the following text, extract 10 most important keywords in ${langName} (only words/phrases, separated by commas):\n\n${text}`;
    const generate = resolveProvider(ensureProviderSettings(settings, key, model));
    if (!generate) return null;
    return generate(prompt);
  }

  async function translateTexts(texts, sourceLang = 'auto', targetLang = 'id', settings = {}) {
    if (!Array.isArray(texts) || texts.length === 0) {
      return [];
    }

    const generate = resolveProvider(settings);
    if (!generate) {
      return null;
    }

    const parsed = await translateWithAdaptiveSplit(generate, texts, sourceLang, targetLang);
    const hasAnyResult = parsed.some((item) => typeof item === 'string' && item.trim());

    if (!hasAnyResult) {
      return null;
    }

    return parsed.map((item) => (item && item.trim() ? item : null));
  }

  async function generateSpeech(text, key, targetLang = 'en', voice = DEFAULT_GEMINI_TTS_VOICE) {
    const client = createGeminiClient(key);
    if (!client) {
      return null;
    }

    const langName = getLanguageName(targetLang);
    const selectedVoice = normalizeGeminiTtsVoice(voice);
    const prompt = `Read the following text exactly as written in ${langName}. Do not add, remove, or translate anything.\n\n${text}`;
    let data;
    try {
      data = await client.models.generateContent({
        model: GEMINI_TTS_MODEL,
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: selectedVoice },
            },
          },
        },
      });
    } catch (error) {
      console.error('[AIService] Gemini speech generation failed:', error);
      return null;
    }

    return extractAudioPayload(data);
  }

  return { summarize, analyze, keywords, translateTexts, generateSpeech };
})();

export { GeminiAI };
