import test from 'node:test';
import assert from 'node:assert/strict';
import { setupDom, flush } from './helpers/domEnv.js';
import { createParagraphMode } from '../src/content/translationEngine/paragraphMode.js';
import { createSession, setActiveSession, getActiveSession } from '../src/content/translationEngine/session.js';
import { restoreAll } from '../src/content/translationEngine/restore.js';

const ARTICLE = `
  <main>
    <p id="a">Read <a href="#x">the docs</a> now.</p>
    <p id="b">Second paragraph here.</p>
  </main>`;

/** Request stub whose replies are resolved by the test. */
function deferredRequests() {
  const calls = [];
  const request = (texts, options) => new Promise((resolve) => {
    calls.push({ texts, options, resolve: (translations) => resolve({ translations }) });
  });
  return { calls, request };
}

function startMode(targetLang, request, extra = {}) {
  const session = createSession({
    mode: 'paragraph',
    sourceLang: 'en',
    targetLang,
    settings: { translationEngine: 'default', provider: `test-${Math.random()}` },
  });
  setActiveSession(session);
  const mode = createParagraphMode(session, { request, ...extra });
  session.addCleanup(() => mode.stop());
  const found = mode.start();
  return { session, mode, found };
}

function stop(session) {
  if (getActiveSession() === session) setActiveSession(null);
  session.dispose();
}

test('each paragraph is sent once as a whole unit with its link kept', async () => {
  const { document, io } = setupDom(ARTICLE);
  const { calls, request } = deferredRequests();
  const { session, found } = startMode('id', request);
  assert.equal(found, 2);

  io.trigger();
  await flush();
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].texts, ['Read <g1>the docs</g1> now.', 'Second paragraph here.']);
  assert.equal(calls[0].options.format, 'markup');

  const link = document.querySelector('#a a');
  calls[0].resolve(['Baca <g1>dokumentasinya</g1> sekarang.', 'Paragraf kedua di sini.']);
  await flush();
  assert.equal(document.getElementById('a').textContent, 'Baca dokumentasinya sekarang.');
  assert.equal(document.querySelector('#a a'), link);
  assert.equal(document.getElementById('b').textContent, 'Paragraf kedua di sini.');
  assert.equal(document.getElementById('a').getAttribute('data-weblang-highlight'), 'true');
  assert.equal(session.data.translatedTexts.length, 2);
  stop(session);
  restoreAll();
});

test('results that arrive after Stop are never written', async () => {
  const { document, io } = setupDom(ARTICLE);
  const { calls, request } = deferredRequests();
  const { session } = startMode('id', request);
  io.trigger();
  await flush();
  const before = document.body.innerHTML;

  stop(session);
  calls[0].resolve(['Baca <g1>dokumen</g1>.', 'Kedua.']);
  await flush();
  assert.equal(document.body.innerHTML, before);
});

test('restore while a batch is in flight keeps the original text', async () => {
  const { document, io } = setupDom(ARTICLE);
  const { calls, request } = deferredRequests();
  const { session } = startMode('id', request);
  io.trigger();
  await flush();
  const before = document.body.innerHTML;

  stop(session);
  restoreAll();
  calls[0].resolve(['Baca <g1>dokumen</g1>.', 'Kedua.']);
  await flush();
  assert.equal(document.body.innerHTML, before);
});

test('switching language mid-flight only applies the new language', async () => {
  const { document, io } = setupDom(ARTICLE);
  const first = deferredRequests();
  const { session: idSession } = startMode('id', first.request);
  io.trigger();
  await flush();

  stop(idSession);
  restoreAll();
  const second = deferredRequests();
  const { session: jaSession } = startMode('ja', second.request);
  io.trigger();
  await flush();

  second.calls[0].resolve(['今すぐ<g1>ドキュメント</g1>を読む。', '二番目の段落。']);
  first.calls[0].resolve(['Baca <g1>dokumen</g1>.', 'Kedua.']);
  await flush();
  assert.equal(document.getElementById('a').textContent, '今すぐドキュメントを読む。');
  assert.equal(document.getElementById('b').textContent, '二番目の段落。');
  stop(jaSession);
  restoreAll();
});

test('a broken markup reply falls back to per-node translation', async () => {
  const { document, io } = setupDom('<main><p id="a">Read <a href="#x">the docs</a> now.</p></main>');
  const { calls, request } = deferredRequests();
  const { session } = startMode('id', request);
  io.trigger();
  await flush();

  calls[0].resolve(['Baca dokumen sekarang.']); // tags dropped by the provider
  await flush();
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].texts, ['Read', 'the docs', 'now.']);
  assert.equal(calls[1].options.format, 'text');
  calls[1].resolve(['Baca', 'dokumen', 'sekarang.']);
  await flush();
  assert.equal(document.getElementById('a').innerHTML, 'Baca <a href="#x">dokumen</a> sekarang.');
  stop(session);
  restoreAll();
});

test('failures are retried with backoff and then given up', async () => {
  const { document, io } = setupDom('<main><p id="a">Retry me please.</p></main>');
  const { calls, request } = deferredRequests();
  const { session } = startMode('id', request, { retryDelays: [5, 5] });

  io.trigger();
  await flush();
  calls[0].resolve([null]);
  await flush(20);
  io.trigger();
  await flush();
  assert.equal(calls.length, 2);
  calls[1].resolve([null]);
  await flush(20);
  io.trigger();
  await flush();
  assert.equal(calls.length, 3);
  calls[2].resolve([null]);
  await flush(20);
  io.trigger();
  await flush();
  assert.equal(calls.length, 3, 'gives up after the last retry');
  assert.equal(session.data.progress.current, 1);
  assert.equal(document.getElementById('a').textContent, 'Retry me please.');
  stop(session);
});

test('an unchanged result counts as done and our own writes trigger no rescan', async () => {
  const { io } = setupDom('<main><p id="a">Jakarta</p><p id="b">Hello there friend.</p></main>');
  const { calls, request } = deferredRequests();
  const { session } = startMode('id', request);
  io.trigger();
  await flush();
  calls[0].resolve(['Jakarta', 'Halo teman.']);
  await flush(300); // longer than the mutation debounce
  io.trigger();
  await flush();
  assert.equal(calls.length, 1);
  assert.equal(session.data.progress.current, 2);
  stop(session);
  restoreAll();
});

test('text added to a translated paragraph is translated again', async () => {
  const { document, io } = setupDom('<main><p id="a">First sentence.</p></main>');
  const { calls, request } = deferredRequests();
  const { session } = startMode('id', request);
  io.trigger();
  await flush();
  calls[0].resolve(['Kalimat pertama.']);
  await flush();

  const extra = document.createElement('b');
  extra.textContent = 'Added later';
  document.getElementById('a').append(' ', extra);
  await flush(300);
  io.trigger();
  await flush();
  assert.equal(calls.length, 2);
  assert.equal(calls[1].texts[0], 'First sentence. <g1>Added later</g1>');
  stop(session);
  restoreAll();
});

test('a paragraph that keeps changing mid-flight backs off instead of looping', async () => {
  const { document, io } = setupDom('<main><p id="a">Ticker value one.</p></main>');
  const { calls, request } = deferredRequests();
  const { session } = startMode('id', request, { retryDelays: [5] });
  const p = document.getElementById('a');
  for (let round = 0; round < 3; round++) {
    io.trigger();
    await flush();
    p.firstChild.data = `Ticker value ${round + 2}.`;
    calls.at(-1)?.resolve(['Nilai ticker.']);
    await flush(20);
  }
  assert.ok(calls.length <= 2, `expected at most 2 requests, got ${calls.length}`);
  stop(session);
  restoreAll();
});

test('a paragraph hidden when it scrolls in is translated once it becomes visible', async () => {
  const { document, io } = setupDom('<main><p id="a" style="opacity:0">Fading in text.</p></main>');
  const { calls, request } = deferredRequests();
  const { session } = startMode('id', request);
  io.trigger();
  await flush();
  assert.equal(calls.length, 0);
  document.getElementById('a').style.opacity = '1';
  await flush(1100);
  assert.equal(calls.length, 1);
  calls[0].resolve(['Teks yang muncul.']);
  await flush();
  assert.equal(document.getElementById('a').textContent, 'Teks yang muncul.');
  stop(session);
  restoreAll();
});
