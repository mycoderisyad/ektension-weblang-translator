// Translation settings read once and cached until storage changes, instead of
// one chrome.storage read per batch or per text.

const SETTING_KEYS = [
  'translationEngine',
  'provider',
  'aiProvider',
  'useFreeMode',
  'geminiModel',
  'openaiModel',
  'openrouterModel',
  'showOriginalOnHover',
  'paragraphBilingual',
];

let cached = null;
let listening = false;

function listenForChanges() {
  if (listening) return;
  listening = true;
  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'sync' && SETTING_KEYS.some((key) => key in changes)) {
        cached = null;
      }
    });
  } catch {
    // Invalidated extension context: keep the last known settings.
  }
}

function readSettings() {
  return new Promise((resolve) => {
    try {
      chrome.storage.sync.get(SETTING_KEYS, (data) => {
        resolve(chrome.runtime.lastError ? {} : (data || {}));
      });
    } catch {
      resolve({});
    }
  });
}

export async function getTranslationSettings() {
  listenForChanges();
  if (!cached) {
    cached = readSettings();
  }
  return { ...(await cached) };
}

export function isAiEngine(settings) {
  return settings?.translationEngine === 'ai';
}

/** Identifies the engine/provider/model so cached translations never mix. */
export function engineKeyOf(settings = {}) {
  if (isAiEngine(settings)) {
    const provider = settings.aiProvider || 'gemini';
    return `ai:${provider}:${settings[`${provider}Model`] || ''}`;
  }
  const mode = settings.useFreeMode === false ? 'key' : 'free';
  return `${settings.provider || 'google'}:${mode}`;
}
