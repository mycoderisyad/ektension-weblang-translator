import {
  DEFAULT_GEMINI_TTS_VOICE,
  GEMINI_TTS_MODEL,
  normalizeGeminiTtsVoice,
} from '../common/geminiTts.js';
import { getLanguageName } from '../common/languages.js';
import {
  geminiRequest,
  getAiProviderInfo,
  resolveProvider,
} from './aiProviders.js';

export const AI_CHUNK_CHAR_LIMIT = 12_000;
export const AI_SOURCE_CHAR_LIMIT = 48_000;
export const AI_MAX_CHUNKS = 4;
const AI_TRANSLATE_MAX_SPLIT_DEPTH = 2;

function ensureProviderSettings(settings, key, model) {
  return settings?.aiProvider
    ? settings
    : { aiProvider: 'gemini', geminiKey: key, geminiModel: model };
}

function cleanJsonFence(text) {
  return String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
}

export function parseJsonOutput(rawText) {
  const cleaned = cleanJsonFence(rawText);
  const candidates = [cleaned];
  const objectStart = cleaned.indexOf('{');
  const objectEnd = cleaned.lastIndexOf('}');
  const arrayStart = cleaned.indexOf('[');
  const arrayEnd = cleaned.lastIndexOf(']');
  if (objectStart >= 0 && objectEnd > objectStart) candidates.push(cleaned.slice(objectStart, objectEnd + 1));
  if (arrayStart >= 0 && arrayEnd > arrayStart) candidates.push(cleaned.slice(arrayStart, arrayEnd + 1));
  for (const candidate of candidates) {
    try { return JSON.parse(candidate); } catch { /* try next candidate */ }
  }
  return null;
}

function cutAtBoundary(text, limit) {
  if (text.length <= limit) return [text, ''];
  const sample = text.slice(0, limit + 1);
  const paragraph = sample.lastIndexOf('\n\n');
  const sentence = Math.max(sample.lastIndexOf('. '), sample.lastIndexOf('! '), sample.lastIndexOf('? '));
  const whitespace = sample.lastIndexOf(' ');
  const cut = Math.max(paragraph, sentence, whitespace, Math.floor(limit * 0.75));
  return [text.slice(0, cut).trim(), text.slice(cut).trim()];
}

export function splitAnalysisContent(sourceText) {
  const normalized = String(sourceText || '').replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const truncated = normalized.length > AI_SOURCE_CHAR_LIMIT;
  let remaining = normalized.slice(0, AI_SOURCE_CHAR_LIMIT);
  const chunks = [];
  while (remaining && chunks.length < AI_MAX_CHUNKS) {
    const [chunk, rest] = cutAtBoundary(remaining, AI_CHUNK_CHAR_LIMIT);
    if (chunk) chunks.push(chunk);
    remaining = rest;
  }
  return { chunks, truncated: truncated || Boolean(remaining), sourceLength: normalized.length };
}

function outputShape(type) {
  if (type === 'AI_KEYWORDS') return '{"keywords":["keyword"]}';
  if (type === 'AI_ANALYZE') {
    return '{"sentiment":"...","readability":"...","themes":["..."],"observations":["..."]}';
  }
  return '{"sections":[{"heading":"Summary","body":"..."}],"plainText":"..."}';
}

function structuredGenerationConfig(type) {
  const stringArray = { type: 'ARRAY', items: { type: 'STRING' } };
  let responseSchema;
  if (type === 'AI_KEYWORDS') {
    responseSchema = { type: 'OBJECT', properties: { keywords: stringArray }, required: ['keywords'] };
  } else if (type === 'AI_ANALYZE') {
    responseSchema = {
      type: 'OBJECT',
      properties: {
        sentiment: { type: 'STRING' },
        readability: { type: 'STRING' },
        themes: stringArray,
        observations: stringArray,
      },
      required: ['sentiment', 'readability', 'themes', 'observations'],
    };
  } else {
    responseSchema = {
      type: 'OBJECT',
      properties: {
        sections: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: { heading: { type: 'STRING' }, body: { type: 'STRING' } },
            required: ['heading', 'body'],
          },
        },
        plainText: { type: 'STRING' },
      },
      required: ['sections', 'plainText'],
    };
  }
  return { responseMimeType: 'application/json', responseSchema };
}

function buildAnalysisPrompt(type, text, langName, { partial = false } = {}) {
  const instruction = {
    AI_SUMMARIZE: 'Summarize the content accurately and concisely.',
    AI_ANALYZE: 'Analyze sentiment, readability, main themes, and useful observations.',
    AI_KEYWORDS: 'Extract up to 10 important words or short phrases without duplicates.',
  }[type];
  return [
    instruction,
    `Write the result in ${langName}.`,
    partial ? 'This is one part of a longer source. Preserve facts needed for a later synthesis.' : '',
    `Return only valid JSON matching this shape: ${outputShape(type)}`,
    '',
    text,
  ].filter(Boolean).join('\n');
}

function normalizeResult(type, raw) {
  const parsed = parseJsonOutput(raw);
  if (type === 'AI_KEYWORDS') {
    const values = Array.isArray(parsed) ? parsed : parsed?.keywords;
    return { kind: 'keywords', keywords: Array.isArray(values) ? values.map(String).filter(Boolean).slice(0, 10) : cleanJsonFence(raw).split(',').map((v) => v.trim()).filter(Boolean).slice(0, 10) };
  }
  if (type === 'AI_ANALYZE') {
    return {
      kind: 'analysis',
      sentiment: String(parsed?.sentiment || 'Not specified'),
      readability: String(parsed?.readability || 'Not specified'),
      themes: Array.isArray(parsed?.themes) ? parsed.themes.map(String) : [],
      observations: Array.isArray(parsed?.observations) ? parsed.observations.map(String) : [cleanJsonFence(raw)].filter(Boolean),
    };
  }
  const sections = Array.isArray(parsed?.sections)
    ? parsed.sections.map((section) => ({ heading: String(section?.heading || 'Summary'), body: String(section?.body || '') })).filter((section) => section.body)
    : [{ heading: 'Summary', body: cleanJsonFence(raw) }];
  return {
    kind: 'summary',
    sections,
    plainText: String(parsed?.plainText || sections.map((section) => section.body).join('\n\n')),
  };
}

function parseJsonArrayOutput(rawText, expectedLength) {
  const parsed = parseJsonOutput(rawText);
  if (Array.isArray(parsed)) {
    const normalized = parsed.map((item) => typeof item === 'string' ? item.trim() : '');
    if (normalized.length === expectedLength) return normalized;
    if (expectedLength === 1 && normalized[0]) return [normalized[0]];
  }
  if (expectedLength === 1 && cleanJsonFence(rawText)) return [cleanJsonFence(rawText).replace(/^"|"$/g, '')];
  return null;
}

function buildTranslatePrompt(texts, sourceLang, targetLang) {
  const sourceName = sourceLang === 'auto' ? 'auto-detected language' : getLanguageName(sourceLang);
  return [
    `Translate each text from ${sourceName} to ${getLanguageName(targetLang)}.`,
    'Return only a valid JSON array with the same item count and order.',
    JSON.stringify(texts),
  ].join('\n');
}

async function translateBatchOnce(generate, texts, sourceLang, targetLang) {
  try {
    const raw = await generate(buildTranslatePrompt(texts, sourceLang, targetLang));
    return { translations: parseJsonArrayOutput(raw, texts.length), hardFailure: false };
  } catch {
    return { translations: null, hardFailure: true };
  }
}

async function translateWithAdaptiveSplit(generate, texts, sourceLang, targetLang, depth = 0) {
  const { translations, hardFailure } = await translateBatchOnce(generate, texts, sourceLang, targetLang);
  if (translations) return translations;
  if (hardFailure || texts.length <= 1 || depth >= AI_TRANSLATE_MAX_SPLIT_DEPTH) return Array(texts.length).fill(null);
  const splitIndex = Math.ceil(texts.length / 2);
  const left = await translateWithAdaptiveSplit(generate, texts.slice(0, splitIndex), sourceLang, targetLang, depth + 1);
  const right = await translateWithAdaptiveSplit(generate, texts.slice(splitIndex), sourceLang, targetLang, depth + 1);
  return [...left, ...right];
}

function extractAudioPayload(data) {
  const audioPart = (data?.candidates?.[0]?.content?.parts || []).find((part) => part.inlineData?.data);
  if (!audioPart) return null;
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

async function run(type, sourceContext, targetLang, settings, { requestId, onProgress } = {}) {
  const info = getAiProviderInfo(settings);
  const generate = resolveProvider(settings, { requestId });
  const { chunks, truncated, sourceLength } = splitAnalysisContent(sourceContext?.text || '');
  if (!chunks.length) throw new Error('No readable content found');
  const langName = getLanguageName(targetLang);
  const partials = [];

  for (let index = 0; index < chunks.length; index++) {
    onProgress?.({ requestId, current: index + 1, total: chunks.length + (chunks.length > 1 ? 1 : 0), stage: 'analyzing' });
    partials.push(await generate(
      buildAnalysisPrompt(type, chunks[index], langName, { partial: chunks.length > 1 }),
      { generationConfig: structuredGenerationConfig(type) }
    ));
  }

  let raw = partials[0];
  if (partials.length > 1) {
    onProgress?.({ requestId, current: chunks.length + 1, total: chunks.length + 1, stage: 'synthesizing' });
    raw = await generate([
      'Combine these partial results into one accurate result without repetition.',
      `Write in ${langName}. Return only JSON matching: ${outputShape(type)}`,
      ...partials.map((part, index) => `Part ${index + 1}:\n${part}`),
    ].join('\n\n'), { generationConfig: structuredGenerationConfig(type) });
  }

  return {
    result: normalizeResult(type, raw),
    provider: info.name,
    model: info.model,
    meta: {
      source: sourceContext?.kind || 'page',
      provider: info.name,
      model: info.model,
      wordCount: sourceContext?.wordCount || String(sourceContext?.text || '').trim().split(/\s+/).filter(Boolean).length,
      chunkCount: chunks.length,
      truncated: Boolean(sourceContext?.truncated || truncated),
      sourceLength,
      generatedAt: new Date().toISOString(),
    },
  };
}

export const GeminiAI = {
  run,
  summarize: (text, key, targetLang = 'id', model, settings, options) => run('AI_SUMMARIZE', { kind: 'page', text }, targetLang, ensureProviderSettings(settings, key, model), options),
  analyze: (text, key, targetLang = 'id', model, settings, options) => run('AI_ANALYZE', { kind: 'page', text }, targetLang, ensureProviderSettings(settings, key, model), options),
  keywords: (text, key, targetLang = 'id', model, settings, options) => run('AI_KEYWORDS', { kind: 'page', text }, targetLang, ensureProviderSettings(settings, key, model), options),

  async translateTexts(texts, sourceLang = 'auto', targetLang = 'id', settings = {}) {
    if (!Array.isArray(texts) || !texts.length) return [];
    const parsed = await translateWithAdaptiveSplit(resolveProvider(settings), texts, sourceLang, targetLang);
    return parsed.some((item) => item?.trim()) ? parsed.map((item) => item?.trim() || null) : null;
  },

  async generateSpeech(text, key, targetLang = 'en', voice = DEFAULT_GEMINI_TTS_VOICE) {
    const data = await geminiRequest({
      key,
      model: GEMINI_TTS_MODEL,
      contents: [{ role: 'user', parts: [{ text: `Read this exactly as written in ${getLanguageName(targetLang)}:\n\n${text}` }] }],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: normalizeGeminiTtsVoice(voice) } } },
      },
    });
    return extractAudioPayload(data);
  },
};
