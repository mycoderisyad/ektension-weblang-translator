import test from 'node:test';
import assert from 'node:assert/strict';
import { TranslateProvider } from '../src/background/providers.js';
import { UniversalTranslator, withDeadline } from '../src/background/translator.js';
import { RateLimiter } from '../src/background/rateLimiter.js';

function stubProviders(overrides) {
  const originals = {};
  for (const [name, fn] of Object.entries(overrides)) {
    originals[name] = TranslateProvider[name];
    TranslateProvider[name] = fn;
  }
  return () => Object.assign(TranslateProvider, originals);
}

test('a batch uses one provider request and fills gaps one text at a time', async () => {
  RateLimiter.recordProviderSuccess('googleFreeBatch');
  RateLimiter.recordProviderSuccess('googleFree');
  const singles = [];
  const restore = stubProviders({
    googleFreeBatch: async (texts) => texts.map((text, index) => (index === 1 ? null : `id:${text}`)),
    googleFree: async (text) => {
      singles.push(text);
      return { text: `single:${text}` };
    },
  });
  try {
    const results = await UniversalTranslator.translateBatch({
      texts: ['one', 'two', 'three'],
      from: 'en',
      to: 'id',
      provider: 'google',
      apiKeys: {},
      useFreeMode: true,
    });
    assert.deepEqual(results, ['id:one', 'single:two', 'id:three']);
    assert.deepEqual(singles, ['two']);
  } finally {
    restore();
  }
});

test('an unchanged translation is a success, not a failure', async () => {
  RateLimiter.recordProviderSuccess('googleFree');
  const restore = stubProviders({ googleFree: async (text) => ({ text }) });
  try {
    const result = await UniversalTranslator.translate({
      text: 'Jakarta',
      from: 'auto',
      to: 'id',
      provider: 'google',
      apiKeys: {},
      useFreeMode: true,
    });
    assert.equal(result.usedService, 'IDENTITY');
    assert.equal(result.text, 'Jakarta');
  } finally {
    restore();
  }
});

test('markup batches never go through MyMemory', async () => {
  RateLimiter.recordProviderSuccess('googleFreeBatch');
  RateLimiter.recordProviderSuccess('googleFree');
  let myMemoryCalls = 0;
  const restore = stubProviders({
    googleFreeBatch: async () => null,
    googleFree: async () => null,
    myMemory: async () => {
      myMemoryCalls++;
      return { text: 'broken' };
    },
  });
  try {
    const results = await UniversalTranslator.translateBatch({
      texts: ['Read <g1>docs</g1>'],
      from: 'en',
      to: 'id',
      provider: 'google',
      apiKeys: {},
      useFreeMode: true,
      format: 'markup',
    });
    assert.deepEqual(results, [null]);
    assert.equal(myMemoryCalls, 0);
  } finally {
    restore();
  }
});

test('an aborted batch stops without calling providers', async () => {
  let calls = 0;
  const restore = stubProviders({
    googleFreeBatch: async () => { calls++; return null; },
    googleFree: async () => { calls++; return null; },
  });
  try {
    const controller = new AbortController();
    controller.abort('cancelled');
    const results = await UniversalTranslator.translateBatch({
      texts: ['a text', 'b text'],
      from: 'en',
      to: 'id',
      provider: 'google',
      apiKeys: {},
      useFreeMode: true,
      signal: controller.signal,
    });
    assert.deepEqual(results, [null, null]);
    assert.equal(calls, 0);
  } finally {
    restore();
  }
});

test('withDeadline aborts the underlying request on timeout', async () => {
  let seenSignal;
  await assert.rejects(
    withDeadline((signal) => {
      seenSignal = signal;
      return new Promise(() => {});
    }, 'slow', 20),
    /slow aborted/
  );
  assert.equal(seenSignal.aborted, true);
});

test('the rate limiter waits for a free slot instead of rejecting', async () => {
  const name = `test-${Math.random()}`;
  await RateLimiter.acquire(name);
  RateLimiter.recordProviderFailure(name);
  assert.equal(RateLimiter.isBackingOff(name), true);
  RateLimiter.recordProviderSuccess(name);
  assert.equal(RateLimiter.isBackingOff(name), false);

  const controller = new AbortController();
  controller.abort();
  await assert.rejects(RateLimiter.acquire(name, controller.signal), { name: 'AbortError' });
});
