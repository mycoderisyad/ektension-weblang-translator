import test from 'node:test';
import assert from 'node:assert/strict';
import { flush } from './helpers/domEnv.js';
import {
  cacheScopeOf,
  getCachedTranslations,
  resetTranslationCache,
  storeTranslations,
} from '../src/background/translationCache.js';
import { translationHandlers } from '../src/background/handlers/translation.js';
import { TranslateProvider } from '../src/background/providers.js';

function sessionChrome(initial = {}) {
  const data = { ...initial };
  return {
    data,
    chrome: {
      storage: {
        session: {
          get: async (key) => (key in data ? { [key]: data[key] } : {}),
          set: async (values) => { Object.assign(data, values); },
        },
      },
    },
  };
}

test('cached translations never cross engines, languages or formats', async () => {
  globalThis.chrome = sessionChrome().chrome;
  resetTranslationCache();
  const free = cacheScopeOf({ provider: 'google' }, { from: 'en', to: 'id', format: 'text' });
  await storeTranslations(free, ['Hello', 'Failed'], ['Halo', null]);

  assert.deepEqual(await getCachedTranslations(free, ['Hello', 'Failed', 'Other']), ['Halo', null, null]);
  const others = [
    cacheScopeOf({ provider: 'google' }, { from: 'en', to: 'ja', format: 'text' }),
    cacheScopeOf({ provider: 'google' }, { from: 'en', to: 'id', format: 'markup' }),
    cacheScopeOf({ provider: 'google', useFreeMode: false }, { from: 'en', to: 'id', format: 'text' }),
    cacheScopeOf({ translationEngine: 'ai', aiProvider: 'openai', openaiModel: 'm' }, { from: 'en', to: 'id', format: 'text' }),
  ];
  for (const scope of others) assert.deepEqual(await getCachedTranslations(scope, ['Hello']), [null]);
});

test('the cache is restored from session storage after a service-worker restart', async () => {
  const scope = cacheScopeOf({ provider: 'google' }, { from: 'en', to: 'id' });
  const { chrome } = sessionChrome({ translationCache: [[`${scope}\u0001Good morning`, 'Selamat pagi']] });
  globalThis.chrome = chrome;
  resetTranslationCache();
  assert.deepEqual(await getCachedTranslations(scope, ['Good morning']), ['Selamat pagi']);
});

test('a repeated batch only asks the provider for texts it has not seen', async () => {
  const { chrome, data } = sessionChrome();
  globalThis.chrome = chrome;
  resetTranslationCache();
  const requests = [];
  const original = TranslateProvider.googleFreeBatch;
  TranslateProvider.googleFreeBatch = async (texts) => {
    requests.push(texts);
    return texts.map((text) => `${text} (id)`);
  };
  const context = { sender: { tab: { id: 3 } }, getSettings: async () => ({ provider: 'google', useFreeMode: true }) };
  try {
    const first = await translationHandlers.TRANSLATE_BATCH({ texts: ['One', 'Two'], from: 'en', to: 'id', requestId: 'c:1' }, context);
    assert.deepEqual(first.translations, ['One (id)', 'Two (id)']);

    const second = await translationHandlers.TRANSLATE_BATCH({ texts: ['Two', 'Three', 'One'], from: 'en', to: 'id', requestId: 'c:2' }, context);
    assert.deepEqual(second.translations, ['Two (id)', 'Three (id)', 'One (id)']);
    assert.deepEqual(requests, [['One', 'Two'], ['Three']]);

    const third = await translationHandlers.TRANSLATE_BATCH({ texts: ['One', 'Three'], from: 'en', to: 'id', requestId: 'c:3' }, context);
    assert.equal(third.cached, true);
    assert.equal(requests.length, 2);

    await flush(1700); // debounced write to session storage
    assert.equal(data.translationCache.length, 3);
  } finally {
    TranslateProvider.googleFreeBatch = original;
    resetTranslationCache();
  }
});

test('the free Google endpoints move to the next web client when one is refused', async () => {
  const originalFetch = globalThis.fetch;
  const clients = [];
  let blocked = 'gtx';
  globalThis.fetch = async (url) => {
    const client = new URL(url).searchParams.get('client');
    clients.push(client);
    if (client === blocked) return { ok: false, json: async () => null };
    return { ok: true, json: async () => ['Halo', 'Dunia'] };
  };
  try {
    assert.deepEqual(await TranslateProvider.googleFreeBatch(['Hello', 'World'], 'en', 'id'), ['Halo', 'Dunia']);
    assert.deepEqual([...new Set(clients)], ['gtx', 'dict-chrome-ex']);

    clients.length = 0;
    await TranslateProvider.googleFreeBatch(['Hello', 'World'], 'en', 'id');
    assert.deepEqual(clients, ['dict-chrome-ex'], 'the working client is remembered');

    clients.length = 0;
    blocked = 'dict-chrome-ex';
    assert.deepEqual(await TranslateProvider.googleFreeBatch(['Hello', 'World'], 'en', 'id'), ['Halo', 'Dunia']);
    assert.equal(clients.at(-1), 'gtx');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
