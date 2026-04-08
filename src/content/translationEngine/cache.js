// Translation cache using sessionStorage

const CACHE_PREFIX = 'wl_';

/**
 * Generate a cache key using fast hash algorithm
 * @param {string} text - Original text
 * @param {string} from - Source language
 * @param {string} to - Target language
 * @returns {string} Cache key
 */
export function getCacheKey(text, from, to) {
  const str = `${from}_${to}_${text}`;
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;

  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }

  h1 =
    Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^
    Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 =
    Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^
    Math.imul(h1 ^ (h1 >>> 13), 3266489909);

  const lo = h1 >>> 0;
  const hi = (h2 >>> 0) & 0x1fffff;
  return `${CACHE_PREFIX}${(hi * 4294967296 + lo).toString(36)}`;
}

/**
 * Get cached translation
 * @param {string} text - Original text
 * @param {string} from - Source language
 * @param {string} to - Target language
 * @returns {string|null} Cached translation or null
 */
export function getCached(text, from, to) {
  try {
    return sessionStorage.getItem(getCacheKey(text, from, to));
  } catch {
    return null;
  }
}

/**
 * Set cached translation
 * @param {string} text - Original text
 * @param {string} from - Source language
 * @param {string} to - Target language
 * @param {string} translation - Translated text
 */
export function setCache(text, from, to, translation) {
  try {
    sessionStorage.setItem(getCacheKey(text, from, to), translation);
  } catch {
    // Ignore storage quota issues
  }
}

/**
 * Batch set cached translations (async via microtask)
 * @param {string[]} texts - Original texts
 * @param {string[]} translations - Translated texts
 * @param {string} from - Source language
 * @param {string} to - Target language
 */
export function setCacheBatch(texts, translations, from, to) {
  queueMicrotask(() => {
    texts.forEach((text, index) => {
      if (text && translations[index]) {
        setCache(text, from, to, translations[index]);
      }
    });
  });
}

/**
 * Apply same translation to multiple entries
 * @param {Array} entries - Array of {text, node/element} entries
 * @param {string} translation - Translated text
 * @param {Function} applyFn - Function to apply translation (node, translation, originalText)
 */
export function applySharedTranslation(entries, translation, applyFn) {
  if (!translation || !entries?.length) {
    return 0;
  }

  let applied = 0;
  for (const entry of entries) {
    if (entry.translation) {
      continue;
    }

    entry.translation = translation;
    if (applyFn(entry, translation)) {
      applied += 1;
    }
  }

  return applied;
}
