import test from 'node:test';
import assert from 'node:assert/strict';

test('secret settings migrate once from sync to local storage', async () => {
  const stores = {
    sync: { geminiKey: 'secret-key', targetLang: 'id' },
    local: {},
  };
  const area = (name) => ({
    get(keys, callback) {
      const list = Array.isArray(keys) ? keys : Object.keys(keys || stores[name]);
      callback(Object.fromEntries(list.filter((key) => key in stores[name]).map((key) => [key, stores[name][key]])));
    },
    set(payload, callback) { Object.assign(stores[name], payload); callback(); },
    remove(keys, callback) { for (const key of keys) delete stores[name][key]; callback(); },
  });
  globalThis.chrome = {
    runtime: { lastError: null },
    storage: { sync: area('sync'), local: area('local') },
  };

  const { StorageUtils, SETTINGS_SCHEMA_VERSION } = await import(`../src/common/storage.js?test=${Date.now()}`);
  const settings = await StorageUtils.get(['geminiKey', 'targetLang']);
  assert.equal(settings.geminiKey, 'secret-key');
  assert.equal(settings.targetLang, 'id');
  assert.equal(stores.local.geminiKey, 'secret-key');
  assert.equal(stores.local.settingsSchemaVersion, SETTINGS_SCHEMA_VERSION);
  assert.equal('geminiKey' in stores.sync, false);
});
