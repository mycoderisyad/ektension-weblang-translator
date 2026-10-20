// AI model catalog shared by the background worker and the settings forms.
//
// Sources (checked 2026-10-20):
// - Gemini models and shutdown dates: https://ai.google.dev/gemini-api/docs/models
//   and https://ai.google.dev/gemini-api/docs/deprecations
// - OpenAI models and shutdown dates: https://developers.openai.com/api/docs/models
//   and https://developers.openai.com/api/docs/deprecations
// - OpenRouter IDs: https://openrouter.ai/api/v1/models

export const DEFAULT_MODELS = Object.freeze({
  // Gemini 2.5 models are only served to projects that used them before.
  gemini: 'gemini-3.5-flash-lite',
  openai: 'gpt-6-luna',
  openrouter: 'openai/gpt-6-luna',
});

export const MODEL_PRESETS = Object.freeze({
  gemini: ['gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.8-flash'],
  openai: ['gpt-6-luna', 'gpt-6.1-sol'],
  openrouter: [
    'openai/gpt-6-luna',
    'google/gemini-3.5-flash-lite',
    'anthropic/claude-haiku-5.5',
    'meta-llama/llama-3.3-70b-instruct',
    'google/gemma-4-31b-it:free',
  ],
});

// Shut-down models and the replacement the provider recommends. A stored
// model is only swapped once its shutdown date has passed.
const RETIREMENTS = {
  gemini: [
    { match: /^gemini-2\.0-flash-lite/i, shutdown: '2026-06-01', replacement: 'gemini-3.5-flash-lite' },
    { match: /^gemini-2\.0-/i, shutdown: '2026-06-01', replacement: 'gemini-3.6-flash' },
    { match: /^gemini-2\.5-flash-lite-preview-/i, shutdown: '2026-03-31', replacement: 'gemini-3.5-flash-lite' },
    { match: /^gemini-2\.5-flash-preview-\d/i, shutdown: '2026-02-17', replacement: 'gemini-3.6-flash' },
    { match: /^gemini-2\.5-pro-preview-\d/i, shutdown: '2025-12-02', replacement: 'gemini-3.1-pro-preview' },
    { match: /^gemini-3-pro-preview$/i, shutdown: '2026-03-09', replacement: 'gemini-3.1-pro-preview' },
    { match: /^gemini-3\.1-flash-lite-preview$/i, shutdown: '2026-05-25', replacement: 'gemini-3.5-flash-lite' },
  ],
  // gpt-6-luna is the cost-sensitive model on the models page; the
  // deprecations page names gpt-5.6-* successors for some older entries.
  openai: [
    { match: /^gpt-4\.1-nano/i, shutdown: '2026-10-23', replacement: 'gpt-6-luna' },
    { match: /^gpt-5-(mini|nano)/i, shutdown: '2026-12-11', replacement: 'gpt-6-luna' },
    { match: /^gpt-4o-mini$|^gpt-4o-mini-2024-07-18$/i, shutdown: '2027-01-14', replacement: 'gpt-6-luna' },
    { match: /^gpt-4\.1-mini/i, shutdown: '2027-01-14', replacement: 'gpt-6-luna' },
  ],
  openrouter: [],
};

export function isRetiredModel(provider, model, now = Date.now()) {
  return !!retirementFor(provider, model, now);
}

function retirementFor(provider, model, now) {
  return (RETIREMENTS[provider] || []).find((rule) => rule.match.test(String(model || '')) && now >= Date.parse(rule.shutdown));
}

/** The model to call: the stored one, its replacement once retired, or the default. */
export function resolveModel(provider, model, now = Date.now()) {
  const name = String(model || '').trim();
  if (!name) return DEFAULT_MODELS[provider] || '';
  return retirementFor(provider, name, now)?.replacement || name;
}

// Gemini text-to-speech. gemini-2.5-flash-preview-tts shuts down 2026-11-17;
// gemini-3.8-flash-tts is the documented replacement.
export const GEMINI_TTS_MODEL = 'gemini-3.8-flash-tts';
