export const SECRET_SETTING_KEYS = Object.freeze([
  'googleKey',
  'azureKey',
  'geminiKey',
  'openaiKey',
  'openrouterKey',
  'libreKey',
]);

export const SETTINGS_SCHEMA_VERSION = 2;

export const DEFAULT_SOURCE_LANG = 'auto';
export const DEFAULT_TARGET_LANG = 'id';

/** Settings the background needs to run translation, AI and TTS requests. */
export const API_SETTING_KEYS = Object.freeze([
  'googleKey',
  'azureKey',
  'azureRegion',
  'geminiKey',
  'enableAiService',
  'enableGeminiTts',
  'geminiModel',
  'geminiTtsVoice',
  'provider',
  'useFreeMode',
  'homeFeatureFlags',
  'openaiKey',
  'openaiModel',
  'openrouterKey',
  'openrouterModel',
  'aiProvider',
  'translationEngine',
  'libreEndpoint',
  'libreKey',
  'libreEnabled',
]);

/** Free mode is on unless the user explicitly turned it off. */
export function isFreeModeEnabled(settings) {
  return settings?.useFreeMode !== false;
}

let migrationPromise = null;

function storageCall(area, method, value) {
  return new Promise((resolve) => {
    try {
      chrome.storage[area][method](value, (result) => {
        if (chrome.runtime.lastError) {
          resolve(method === 'get' ? {} : false);
          return;
        }
        resolve(method === 'get' ? (result || {}) : true);
      });
    } catch {
      resolve(method === 'get' ? {} : false);
    }
  });
}

function pick(object, keys) {
  return Object.fromEntries(keys.filter((key) => key in object).map((key) => [key, object[key]]));
}

export async function migrateSettingsStorage() {
  if (migrationPromise) return migrationPromise;

  migrationPromise = (async () => {
    const localState = await storageCall('local', 'get', [
      'settingsSchemaVersion',
      ...SECRET_SETTING_KEYS,
    ]);
    if ((localState.settingsSchemaVersion || 0) >= SETTINGS_SCHEMA_VERSION) return true;

    const syncSecrets = await storageCall('sync', 'get', SECRET_SETTING_KEYS);
    const secretPayload = {};
    for (const key of SECRET_SETTING_KEYS) {
      const localValue = localState[key];
      const syncValue = syncSecrets[key];
      secretPayload[key] = typeof localValue === 'string' && localValue
        ? localValue
        : (typeof syncValue === 'string' ? syncValue : '');
    }

    const saved = await storageCall('local', 'set', {
      ...secretPayload,
      settingsSchemaVersion: SETTINGS_SCHEMA_VERSION,
    });
    if (!saved) return false;
    await storageCall('sync', 'remove', SECRET_SETTING_KEYS);
    return true;
  })();

  return migrationPromise;
}

export const StorageUtils = (() => {
  async function get(keys) {
    await migrateSettingsStorage();
    const requested = Array.isArray(keys) ? keys : Object.keys(keys || {});
    const [syncData, localSecrets] = await Promise.all([
      storageCall('sync', 'get', keys),
      storageCall('local', 'get', requested.filter((key) => SECRET_SETTING_KEYS.includes(key))),
    ]);
    return { ...syncData, ...localSecrets };
  }

  async function set(obj) {
    await migrateSettingsStorage();
    const entries = obj && typeof obj === 'object' ? obj : {};
    const secretPayload = pick(entries, SECRET_SETTING_KEYS);
    const preferencePayload = Object.fromEntries(
      Object.entries(entries).filter(([key]) => !SECRET_SETTING_KEYS.includes(key))
    );
    const results = await Promise.all([
      Object.keys(preferencePayload).length ? storageCall('sync', 'set', preferencePayload) : true,
      Object.keys(secretPayload).length ? storageCall('local', 'set', secretPayload) : true,
    ]);
    return results.every(Boolean);
  }

  async function getLocal(keys) { return storageCall('local', 'get', keys); }
  async function setLocal(obj) { return storageCall('local', 'set', obj); }
  async function removeLocal(keys) { return storageCall('local', 'remove', keys); }

  return { get, set, getLocal, setLocal, removeLocal, migrateSettingsStorage };
})();
