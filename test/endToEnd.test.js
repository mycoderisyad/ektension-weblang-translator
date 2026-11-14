// Content engine wired straight to the background handlers, with only the
// provider HTTP calls stubbed: covers the message contract end to end.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setupDom, flush } from './helpers/domEnv.js';

function createChrome(handlers, sync) {
  const storage = { sync: { ...sync }, local: { settingsSchemaVersion: 2 } };
  const area = (name) => ({
    get(keys, callback) {
      const list = Array.isArray(keys) ? keys : Object.keys(storage[name]);
      callback(Object.fromEntries(list.filter((key) => key in storage[name]).map((key) => [key, storage[name][key]])));
    },
    set(values, callback) { Object.assign(storage[name], values); callback?.(); },
    remove(keys, callback) { keys.forEach((key) => delete storage[name][key]); callback?.(); },
  });
  const sender = { tab: { id: 7, url: 'https://example.test/article' } };
  return {
    runtime: {
      id: 'e2e',
      lastError: null,
      sendMessage(message, callback) {
        const handler = handlers[message.type];
        const reply = handler
          ? Promise.resolve(handler(message, { sender, getSettings: async () => ({ ...storage.sync, ...storage.local }) }))
          : Promise.resolve({ success: true });
        if (typeof callback === 'function') {
          reply.then(callback);
          return undefined;
        }
        return reply;
      },
      onMessage: { addListener() {} },
    },
    storage: { sync: area('sync'), local: area('local'), onChanged: { addListener() {} } },
    i18n: { getMessage: () => '' },
  };
}

test('paragraph translation runs through the real background handlers', async () => {
  const { document, io } = setupDom(`
    <main>
      <p id="a">Read <a href="#docs">the docs</a> now.</p>
      <p id="b">Plain sentence here.</p>
    </main>`);
  const { translationHandlers } = await import('../src/background/handlers/translation.js');
  const { TranslateProvider } = await import('../src/background/providers.js');
  globalThis.chrome = createChrome(translationHandlers, { provider: 'google', useFreeMode: true, showOriginalOnHover: false });

  const requests = [];
  const original = TranslateProvider.googleFreeBatch;
  TranslateProvider.googleFreeBatch = async (texts, from, to) => {
    requests.push({ texts, from, to });
    return texts.map((text) => text
      .replace('Read', 'Baca').replace('the docs', 'dokumennya').replace('now.', 'sekarang.')
      .replace('Plain sentence here.', 'Kalimat biasa di sini.'));
  };

  try {
    const { TranslationEngine } = await import('../src/content/translationEngine.js');
    const progress = [];
    const result = await TranslationEngine.translateParagraphMode('en', 'id', (current, total) => progress.push([current, total]));
    assert.equal(result.success, true);
    assert.equal(result.keepAlive, true);
    assert.equal(TranslationEngine.isTranslating(), true);

    io.trigger();
    await flush(20);
    assert.equal(requests.length, 1);
    assert.deepEqual(requests[0].texts, ['Read <g1>the docs</g1> now.', 'Plain sentence here.']);
    // Bilingual: the original stays and the translation follows it.
    const blockA = document.querySelector('#a > .weblang-translation');
    assert.equal(document.getElementById('a').firstChild.data, 'Read ');
    assert.equal(blockA.firstChild.innerHTML, 'Baca <a href="#docs">dokumennya</a> sekarang.');
    assert.equal(document.getElementById('b').textContent, 'Plain sentence here.Kalimat biasa di sini.');
    assert.deepEqual(progress.at(-1), [2, 2]);
    assert.equal(TranslationEngine.getTranslationData().translatedTexts.length, 2);

    TranslationEngine.stopTranslation();
    assert.equal(TranslationEngine.isTranslating(), false);
    assert.ok(document.querySelector('#b > .weblang-translation'), 'stop keeps translations');

    TranslationEngine.restoreOriginalText();
    assert.equal(document.getElementById('a').innerHTML, 'Read <a href="#docs">the docs</a> now.');
    assert.equal(document.getElementById('b').textContent, 'Plain sentence here.');
  } finally {
    TranslateProvider.googleFreeBatch = original;
  }
});

test('cancelling a session aborts its batch in the background', async () => {
  const { translationHandlers } = await import('../src/background/handlers/translation.js');
  const { TranslateProvider } = await import('../src/background/providers.js');
  globalThis.chrome = createChrome(translationHandlers, { provider: 'google', useFreeMode: true });

  let seenSignal;
  const original = TranslateProvider.googleFreeBatch;
  TranslateProvider.googleFreeBatch = (_texts, _from, _to, { signal }) => {
    seenSignal = signal;
    return new Promise((resolve) => signal.addEventListener('abort', () => resolve(null)));
  };
  try {
    const sender = { tab: { id: 9 } };
    const context = { sender, getSettings: async () => ({ provider: 'google', useFreeMode: true }) };
    const pending = translationHandlers.TRANSLATE_BATCH(
      { texts: ['Hello there'], from: 'en', to: 'id', requestId: 'sess1:1' },
      context
    );
    await flush(10);
    const cancel = translationHandlers.CANCEL_TRANSLATION_REQUESTS({ sessionId: 'sess1' }, context);
    assert.equal(cancel.cancelled, 1);
    const response = await pending;
    assert.equal(response.cancelled, true);
    assert.equal(seenSignal.aborted, true);
  } finally {
    TranslateProvider.googleFreeBatch = original;
  }
});

test('the provider test uses the key typed in the form', async () => {
  const { translationHandlers } = await import('../src/background/handlers/translation.js');
  const { TranslateProvider } = await import('../src/background/providers.js');
  const original = TranslateProvider.azure;
  let usedKey = '';
  TranslateProvider.azure = async (text, from, to, key) => {
    usedKey = key;
    return { text: 'Halo dunia' };
  };
  try {
    const response = await translationHandlers.TEST_TRANSLATION_PROVIDER(
      { provider: 'azure', apiKey: 'typed-key', settings: { azureRegion: 'eastus' } },
      { getSettings: async () => ({ azureKey: 'saved-key' }) }
    );
    assert.equal(response.success, true);
    assert.equal(usedKey, 'typed-key');
  } finally {
    TranslateProvider.azure = original;
  }
});
