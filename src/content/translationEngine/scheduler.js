// Translation queue shared by paragraph and full-page mode: bounded
// concurrency, viewport-first priority, per-batch dedupe and the result cache.

import { requestTranslations } from './api.js';
import { getCached, setCache } from './cache.js';
import { AI_BATCH_LIMITS, DEFAULT_BATCH_LIMITS, PER_ITEM_OVERHEAD } from './batching.js';
import { engineKeyOf, isAiEngine } from './settings.js';
import { isLive } from './session.js';

/**
 * @typedef {{ text: string, format: 'text'|'markup' }} Job
 * @param {object} session
 * @param {{ onResult: (job: Job, translation: string|null) => void, limits?: object, request?: Function }} options
 *   `onResult` runs only while the session is live; `translation` is null on failure.
 */
export function createTranslationQueue(session, { onResult, limits, request = requestTranslations }) {
  const settings = session.settings || {};
  const { maxChars, maxItems, concurrency } = limits || (isAiEngine(settings) ? AI_BATCH_LIMITS : DEFAULT_BATCH_LIMITS);
  const engineKey = engineKeyOf(settings);
  const queues = { high: [], low: [] };
  let active = 0;
  let pumpScheduled = false;
  let idleWaiters = [];

  function deliver(job, translation) {
    if (!isLive(session)) return;
    try {
      onResult(job, translation);
    } catch (error) {
      console.error('[TranslationEngine] Failed to apply a translation:', error);
    }
  }

  function settleIdle() {
    if (active === 0 && !queues.high.length && !queues.low.length) {
      const waiters = idleWaiters;
      idleWaiters = [];
      waiters.forEach((resolve) => resolve());
    }
  }

  function takeBatch() {
    const source = queues.high.length ? queues.high : queues.low;
    if (!source.length) return [];
    const batch = [];
    const texts = new Set();
    let size = 0;

    // Plain texts may share a batch with markup units: they carry no
    // placeholders, so markup-safe provider handling does not affect them.
    while (source.length) {
      const job = source[0];
      const isNewText = !texts.has(job.text);
      const cost = isNewText ? job.text.length + PER_ITEM_OVERHEAD : 0;
      if (batch.length && isNewText && (size + cost > maxChars || texts.size >= maxItems)) break;
      source.shift();
      batch.push(job);
      if (isNewText) {
        texts.add(job.text);
        size += cost;
      }
    }
    return batch;
  }

  async function runBatch(batch) {
    const texts = Array.from(new Set(batch.map((job) => job.text)));
    const { translations } = await request(texts, {
      from: session.sourceLang,
      to: session.targetLang,
      format: batch.some((job) => job.format === 'markup') ? 'markup' : 'text',
      engine: settings.translationEngine,
      requestId: session.nextRequestId(),
      signal: session.signal,
    });
    if (!isLive(session)) return;

    const byText = new Map();
    texts.forEach((text, index) => {
      const translation = translations[index] ?? null;
      byText.set(text, translation);
      if (translation) setCache(text, session.sourceLang, session.targetLang, translation, engineKey);
    });
    batch.forEach((job) => deliver(job, byText.get(job.text) ?? null));
  }

  function pump() {
    pumpScheduled = false;
    while (active < concurrency && isLive(session)) {
      const batch = takeBatch();
      if (!batch.length) break;
      active++;
      runBatch(batch)
        .catch((error) => {
          console.error('[TranslationEngine] Batch failed:', error);
          batch.forEach((job) => deliver(job, null));
        })
        .finally(() => {
          active--;
          schedulePump();
          settleIdle();
        });
    }
    settleIdle();
  }

  function schedulePump() {
    if (pumpScheduled) return;
    pumpScheduled = true;
    // A microtask lets a burst of enqueue() calls share one batch.
    queueMicrotask(pump);
  }

  return {
    /** Queues a job; cached texts are delivered without a request. */
    enqueue(job, priority = 'high') {
      if (!isLive(session)) return;
      const cached = getCached(job.text, session.sourceLang, session.targetLang, engineKey);
      if (cached) {
        queueMicrotask(() => deliver(job, cached));
        return;
      }
      queues[priority === 'low' ? 'low' : 'high'].push(job);
      schedulePump();
    },
    /** Moves waiting low-priority jobs that match `predicate` to the front queue. */
    promote(predicate) {
      const keep = [];
      for (const job of queues.low) (predicate(job) ? queues.high : keep).push(job);
      queues.low = keep;
    },
    clear() {
      queues.high.length = 0;
      queues.low.length = 0;
      settleIdle();
    },
    get pending() {
      return queues.high.length + queues.low.length;
    },
    get active() {
      return active;
    },
    onIdle() {
      return new Promise((resolve) => {
        idleWaiters.push(resolve);
        settleIdle();
      });
    },
  };
}
