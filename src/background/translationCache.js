// Translation cache of the service worker. It outlives page reloads and
// service-worker restarts (chrome.storage.session is kept in memory until the
// browser closes), so reloading a page or auto-translating it from history
// needs no provider request for text it has already seen.

const STORAGE_KEY = 'translationCache';
const MAX_ENTRIES = 6000;
const MAX_CHARS = 2_000_000;
const PERSIST_DELAY_MS = 1500;

const entries = new Map(); // key -> translation, least recently used first
let totalChars = 0;
let loading = null;
let persistTimer = null;

function sessionArea() {
  try {
    return chrome.storage?.session || null;
  } catch {
    return null;
  }
}

/** Identifies the engine, provider and model so results never mix. */
export function cacheScopeOf(settings = {}, { from, to, format = 'text' } = {}) {
  let engine;
  if (settings.translationEngine === 'ai') {
    const provider = settings.aiProvider || 'gemini';
    engine = `ai:${provider}:${settings[`${provider}Model`] || ''}`;
  } else {
    engine = `${settings.provider || 'google'}:${settings.useFreeMode === false ? 'key' : 'free'}`;
  }
  return [engine, from, to, format].join('\u0001');
}

const keyOf = (scope, text) => `${scope}\u0001${text}`;

function put(key, value) {
  const existing = entries.get(key);
  if (existing !== undefined) {
    totalChars -= key.length + existing.length;
    entries.delete(key);
  }
  entries.set(key, value);
  totalChars += key.length + value.length;
  while (entries.size > MAX_ENTRIES || totalChars > MAX_CHARS) {
    const oldest = entries.keys().next().value;
    totalChars -= oldest.length + entries.get(oldest).length;
    entries.delete(oldest);
  }
}

function load() {
  if (!loading) {
    loading = (async () => {
      try {
        const stored = await sessionArea()?.get(STORAGE_KEY);
        const saved = stored?.[STORAGE_KEY];
        // Entries added while loading are newer and win.
        if (Array.isArray(saved)) {
          const fresh = Array.from(entries);
          entries.clear();
          totalChars = 0;
          for (const [key, value] of [...saved, ...fresh]) {
            if (typeof key === 'string' && typeof value === 'string') put(key, value);
          }
        }
      } catch {
        // Storage unavailable: the cache stays in memory only.
      }
    })();
  }
  return loading;
}

function schedulePersist() {
  const area = sessionArea();
  if (!area || persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    Promise.resolve(area.set({ [STORAGE_KEY]: Array.from(entries) })).catch(() => {});
  }, PERSIST_DELAY_MS);
}

/** @returns {Promise<(string|null)[]>} cached translation per text, null when unknown */
export async function getCachedTranslations(scope, texts) {
  await load();
  return texts.map((text) => {
    const key = keyOf(scope, text);
    const value = entries.get(key);
    if (value === undefined) return null;
    entries.delete(key);
    entries.set(key, value);
    return value;
  });
}

export async function storeTranslations(scope, texts, translations) {
  await load();
  let changed = false;
  texts.forEach((text, index) => {
    const value = translations[index];
    if (!text || typeof value !== 'string' || !value.trim()) return;
    put(keyOf(scope, text), value);
    changed = true;
  });
  if (changed) schedulePersist();
}

/** Test hook. */
export function resetTranslationCache() {
  entries.clear();
  totalChars = 0;
  loading = null;
  clearTimeout(persistTimer);
  persistTimer = null;
}
