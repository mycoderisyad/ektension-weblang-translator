import test from 'node:test';
import assert from 'node:assert/strict';
import { createTranslationQueue } from '../src/content/translationEngine/scheduler.js';
import { createSession, setActiveSession } from '../src/content/translationEngine/session.js';
import { packIntoBatches } from '../src/content/translationEngine/batching.js';
import { getCached, setCache } from '../src/content/translationEngine/cache.js';
import { engineKeyOf } from '../src/content/translationEngine/settings.js';

const flush = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

function liveSession(settings = { provider: `p-${Math.random()}` }) {
  const session = createSession({ mode: 'fullpage', sourceLang: 'en', targetLang: 'id', settings });
  setActiveSession(session);
  return session;
}

test('never runs more batches than the concurrency limit and dedupes texts', async () => {
  const session = liveSession();
  let inFlight = 0;
  let peak = 0;
  const seen = [];
  const results = [];
  const request = async (texts) => {
    seen.push(texts);
    inFlight++;
    peak = Math.max(peak, inFlight);
    await flush(5);
    inFlight--;
    return { translations: texts.map((text) => `${text}!`) };
  };
  const queue = createTranslationQueue(session, {
    request,
    limits: { maxChars: 1000, maxItems: 2, concurrency: 2 },
    onResult: (job, translation) => results.push([job.id, translation]),
  });

  ['a', 'b', 'a', 'c', 'd', 'e', 'f'].forEach((text, id) => queue.enqueue({ id, text, format: 'text' }));
  await queue.onIdle();
  assert.equal(peak, 2);
  assert.deepEqual(seen[0], ['a', 'b']);
  assert.equal(results.length, 7);
  assert.deepEqual(results.find(([id]) => id === 2), [2, 'a!']);
  session.dispose();
});

test('viewport jobs go before background jobs and cached texts skip the network', async () => {
  const session = liveSession();
  const seen = [];
  const queue = createTranslationQueue(session, {
    request: async (texts) => {
      seen.push(...texts);
      return { translations: texts.map((text) => text.toUpperCase()) };
    },
    limits: { maxChars: 1000, maxItems: 1, concurrency: 1 },
    onResult: () => {},
  });
  queue.enqueue({ text: 'later', format: 'text' }, 'low');
  queue.enqueue({ text: 'now', format: 'text' }, 'high');
  await queue.onIdle();
  assert.deepEqual(seen, ['now', 'later']);

  queue.enqueue({ text: 'now', format: 'text' });
  await queue.onIdle();
  assert.deepEqual(seen, ['now', 'later']);
  session.dispose();
});

test('a disposed session drops queued jobs and late results', async () => {
  const session = liveSession();
  const delivered = [];
  let release;
  const queue = createTranslationQueue(session, {
    request: () => new Promise((resolve) => { release = resolve; }),
    limits: { maxChars: 1000, maxItems: 1, concurrency: 1 },
    onResult: (job) => delivered.push(job.text),
  });
  queue.enqueue({ text: 'one', format: 'text' });
  queue.enqueue({ text: 'two', format: 'text' });
  await flush();
  session.dispose();
  queue.clear();
  release({ translations: ['satu'] });
  await flush();
  assert.deepEqual(delivered, []);
});

test('batches respect item and size limits including per-item overhead', () => {
  assert.deepEqual(packIntoBatches(['aaaa', 'bbbb', 'cccc'], { maxChars: 10, maxItems: 5, perItemOverhead: 1 }), [['aaaa', 'bbbb'], ['cccc']]);
  assert.deepEqual(packIntoBatches(['a', 'b', 'c'], { maxChars: 100, maxItems: 2 }), [['a', 'b'], ['c']]);
  assert.deepEqual(packIntoBatches(['x'.repeat(50), 'y'], { maxChars: 10 }), [['x'.repeat(50)], ['y']]);
});

test('cache entries never cross engines or providers', () => {
  const google = engineKeyOf({ provider: 'google', useFreeMode: true });
  const azure = engineKeyOf({ provider: 'azure', useFreeMode: false });
  const ai = engineKeyOf({ translationEngine: 'ai', aiProvider: 'openai', openaiModel: 'gpt-4o-mini' });
  setCache('Hello', 'en', 'id', 'Halo (google)', google);
  assert.equal(getCached('Hello', 'en', 'id', google), 'Halo (google)');
  assert.equal(getCached('Hello', 'en', 'id', azure), null);
  assert.equal(getCached('Hello', 'en', 'id', ai), null);
  assert.equal(getCached('Hello', 'en', 'ja', google), null);
});
