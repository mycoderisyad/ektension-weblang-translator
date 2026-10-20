import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_MODELS, MODEL_PRESETS, GEMINI_TTS_MODEL, isRetiredModel, resolveModel } from '../src/common/aiModels.js';
import { getAiProviderInfo } from '../src/background/aiProviders.js';

const at = (date) => Date.parse(date);

test('shut-down models are replaced only after their shutdown date', () => {
  assert.equal(resolveModel('gemini', 'gemini-2.0-flash', at('2026-10-20')), 'gemini-3.6-flash');
  assert.equal(resolveModel('gemini', 'gemini-2.0-flash-lite-001', at('2026-10-20')), 'gemini-3.5-flash-lite');
  assert.equal(resolveModel('openai', 'gpt-4.1-nano', at('2026-10-22')), 'gpt-4.1-nano');
  assert.equal(resolveModel('openai', 'gpt-4.1-nano', at('2026-10-23')), 'gpt-6-luna');
  assert.equal(resolveModel('openai', 'gpt-4o-mini', at('2026-10-20')), 'gpt-4o-mini');
  assert.equal(resolveModel('openai', 'gpt-4o-mini', at('2027-01-14')), 'gpt-6-luna');
  assert.equal(isRetiredModel('gemini', 'gemini-2.5-flash', at('2026-10-20')), false);
  assert.equal(resolveModel('openrouter', '', at('2026-10-20')), DEFAULT_MODELS.openrouter);
  assert.equal(resolveModel('gemini', 'my-custom-model'), 'my-custom-model');
});

test('defaults and presets never point at a retired model', () => {
  const now = at('2027-06-01');
  for (const [provider, models] of Object.entries(MODEL_PRESETS)) {
    assert.ok(models.includes(DEFAULT_MODELS[provider]), `${provider} default is a preset`);
    models.forEach((model) => assert.equal(isRetiredModel(provider, model, now), false, model));
  }
  assert.equal(GEMINI_TTS_MODEL, 'gemini-3.8-flash-tts');
  assert.equal(getAiProviderInfo({}).model, 'gemini-3.5-flash-lite');
  assert.equal(getAiProviderInfo({ aiProvider: 'gemini', geminiModel: 'gemini-2.0-flash' }).model, 'gemini-3.6-flash');
});
