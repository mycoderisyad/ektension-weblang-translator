// Bounded in-memory LRU cache. It never writes translation text into the host page's storage.

const MAX_CACHE_ENTRIES = 2000;
const MAX_CACHE_BYTES = 4 * 1024 * 1024;
const cache = new Map();
let cacheBytes = 0;

/**
 * Cache key for a text. `engineKey` identifies the engine, provider and model
 * (see settings.engineKeyOf) so switching providers never reuses old results.
 */
export function getCacheKey(text, from, to, engineKey = '') {
  return `${engineKey}\u0001${from}\u0001${to}\u0001${text}`;
}

/** @returns {string|null} */
export function getCached(text, from, to, engineKey = '') {
  const key = getCacheKey(text, from, to, engineKey);
  const entry = cache.get(key);
  if (!entry) return null;
  cache.delete(key);
  cache.set(key, entry);
  return entry.translation;
}

export function setCache(text, from, to, translation, engineKey = '') {
  if (!text || !translation) return;
  const key = getCacheKey(text, from, to, engineKey);
  const existing = cache.get(key);
  if (existing) {
    cacheBytes -= existing.bytes;
    cache.delete(key);
  }
  const bytes = (key.length + translation.length) * 2;
  cache.set(key, { translation, bytes });
  cacheBytes += bytes;
  while (cache.size > MAX_CACHE_ENTRIES || cacheBytes > MAX_CACHE_BYTES) {
    const oldestKey = cache.keys().next().value;
    cacheBytes -= cache.get(oldestKey)?.bytes || 0;
    cache.delete(oldestKey);
  }
}
