import { StorageUtils } from './storage.js';

const HISTORY_KEY = 'translationHistory';
const MAX_ENTRIES = 50;

function normalizeEntry(entry = {}) {
  return {
    url: entry.url || '',
    title: entry.title || '',
    sourceLang: entry.sourceLang || 'auto',
    targetLang: entry.targetLang || 'id',
    mode: entry.mode || 'paragraph',
    timestamp: entry.timestamp || new Date().toISOString(),
    wordCount: Number(entry.wordCount) || 0,
  };
}

export function isValidHistoryUrl(url) {
  if (!url || typeof url !== 'string') {
    return false;
  }

  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isMatchingUrl(entry, url) {
  return entry?.url === url;
}

export const TranslationHistory = (() => {
  async function getEntries() {
    const data = await StorageUtils.getLocal([HISTORY_KEY]);
    const entries = Array.isArray(data[HISTORY_KEY]) ? data[HISTORY_KEY] : [];
    return entries.map(normalizeEntry);
  }

  async function addEntry(entry) {
    const nextEntry = normalizeEntry(entry);
    const entries = await getEntries();
    const deduped = entries.filter((item) => {
      return !(
        item.url === nextEntry.url &&
        item.mode === nextEntry.mode &&
        item.sourceLang === nextEntry.sourceLang &&
        item.targetLang === nextEntry.targetLang
      );
    });

    deduped.unshift(nextEntry);
    await StorageUtils.setLocal({
      [HISTORY_KEY]: deduped.slice(0, MAX_ENTRIES),
    });
  }

  async function clearHistory() {
    await StorageUtils.setLocal({ [HISTORY_KEY]: [] });
  }

  async function findLatestByUrl(url) {
    if (!isValidHistoryUrl(url)) {
      return null;
    }

    const entries = await getEntries();
    return entries.find((entry) => isMatchingUrl(entry, url)) || null;
  }

  return { addEntry, getEntries, clearHistory, findLatestByUrl };
})();
