import test from 'node:test';
import assert from 'node:assert/strict';
import { TranslateProvider } from '../src/background/providers.js';
import { UniversalTranslator } from '../src/background/translator.js';

test('MyMemory chunks stay under the UTF-8 byte limit', () => {
  const chunks = TranslateProvider.splitUtf8('Halo dunia. 你好世界。 '.repeat(100), 450);
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every((chunk) => new TextEncoder().encode(chunk).length <= 450));
});

test('provider language aliases preserve the public language list', () => {
  assert.equal(TranslateProvider.mapLanguageCode('azure', 'tl'), 'fil');
  assert.equal(TranslateProvider.mapLanguageCode('azure', 'zh'), 'zh-Hans');
  assert.equal(TranslateProvider.mapLanguageCode('azure', 'zh-TW'), 'zh-Hant');
  assert.equal(TranslateProvider.mapLanguageCode('google', 'tl'), 'tl');
});

test('configured LibreTranslate never falls through to a free provider', async () => {
  const originalLibre = TranslateProvider.libre;
  const originalGoogle = TranslateProvider.googleFree;
  let googleCalls = 0;
  TranslateProvider.libre = async () => null;
  TranslateProvider.googleFree = async () => { googleCalls++; return { text: 'unexpected' }; };
  try {
    const result = await UniversalTranslator.translate({
      text: 'Hello world',
      from: 'en',
      to: 'id',
      provider: 'libre',
      apiKeys: { libreEnabled: true, libreEndpoint: 'https://example.test' },
      useFreeMode: false,
    });
    assert.equal(result.usedService, 'FAILED');
    assert.equal(googleCalls, 0);
  } finally {
    TranslateProvider.libre = originalLibre;
    TranslateProvider.googleFree = originalGoogle;
  }
});
