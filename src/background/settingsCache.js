// API settings cached in the service worker and refreshed when storage
// changes, instead of reading ~20 keys for every message.

import { API_SETTING_KEYS, StorageUtils } from '../common/storage.js';

let cached = null;

try {
  chrome.storage.onChanged.addListener((changes, area) => {
    if ((area === 'sync' || area === 'local') && API_SETTING_KEYS.some((key) => key in changes)) {
      cached = null;
    }
  });
} catch {
  // storage API unavailable (tests).
}

/** @returns {Promise<object>} a copy the caller may modify */
export async function getApiSettings() {
  if (!cached) {
    cached = StorageUtils.get([...API_SETTING_KEYS]).catch((error) => {
      cached = null;
      throw error;
    });
  }
  return { ...(await cached) };
}
