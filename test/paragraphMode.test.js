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

function startMode(targetLang, request, { settings = {}, ...extra } = {}) {
  const session = createSession({
    mode: 'paragraph',
    sourceLang: 'en',
    targetLang,
    settings: { translationEngine: 'default', provider: `test-${Math.random()}`, ...settings },
  });
  setActiveSession(session);
  const mode = createParagraphMode(session, { request, prefetchDelayMs: null, ...extra });
  session.addCleanup(() => mode.stop());
  const found = mode.start();
  return { session, mode, found };
}

/** Text of the translation block added below a paragraph ('' when none). */
function translationOf(document, id) {
  return document.querySelector(`#${id} > .weblang-translation`)?.textContent ?? '';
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

  const before = document.getElementById('a').innerHTML;
  const link = document.querySelector('#a a');
  calls[0].resolve(['Baca <g1>dokumentasinya</g1> sekarang.', 'Paragraf kedua di sini.']);
  await flush();

  // The original paragraph is untouched; the translation sits below it.
  const block = document.querySelector('#a > .weblang-translation');
  assert.equal(document.getElementById('a').lastElementChild, block);
  assert.equal(document.querySelector('#a a'), link);
  assert.equal(block.previousSibling.data, ' now.');
  assert.equal(block.textContent, 'Baca dokumentasinya sekarang.');
  assert.equal(block.querySelector('a').getAttribute('href'), '#x');
  assert.equal(block.style.display, 'block');
  assert.equal(block.firstChild.getAttribute('data-weblang-highlight'), 'true');
  assert.equal(translationOf(document, 'b'), 'Paragraf kedua di sini.');
  assert.equal(document.getElementById('b').firstChild.data, 'Second paragraph here.');
  assert.equal(session.data.translatedTexts.length, 2);

  stop(session);
  restoreAll();
  assert.equal(document.getElementById('a').innerHTML, before);
  assert.equal(document.querySelector('.weblang-translation'), null);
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
  assert.equal(translationOf(document, 'a'), '今すぐドキュメントを読む。');
  assert.equal(translationOf(document, 'b'), '二番目の段落。');
  assert.equal(document.querySelectorAll('.weblang-translation').length, 2);
  stop(jaSession);
  restoreAll();
});

test('a broken markup reply is shown as plain text without a second request', async () => {
  const { document, io } = setupDom('<main><p id="a">Read <a href="#x">the docs</a> now.</p></main>');
  const { calls, request } = deferredRequests();
  const { session } = startMode('id', request);
  io.trigger();
  await flush();

  calls[0].resolve(['Baca <g1>dokumen sekarang.']); // unclosed tag from the provider
  await flush(50);
  assert.equal(calls.length, 1);
  const block = document.querySelector('#a > .weblang-translation');
  assert.equal(block.textContent, 'Baca dokumen sekarang.');
  assert.equal(block.querySelector('a'), null);
  assert.equal(document.querySelector('#a a').textContent, 'the docs');
  stop(session);
  restoreAll();
});

test('with bilingual display off, paragraphs are replaced in place and tinted', async () => {
  const { document, io } = setupDom(ARTICLE);
  const { calls, request } = deferredRequests();
  const { session } = startMode('id', request, { settings: { paragraphBilingual: false } });
  io.trigger();
  await flush();
  const link = document.querySelector('#a a');
  calls[0].resolve(['Baca <g1>dokumentasinya</g1> sekarang.', 'Paragraf kedua di sini.']);
  await flush();

  assert.equal(document.getElementById('a').innerHTML, 'Baca <a href="#x">dokumentasinya</a> sekarang.');
  assert.equal(document.querySelector('#a a'), link);
  assert.equal(document.getElementById('b').textContent, 'Paragraf kedua di sini.');
  assert.equal(document.querySelector('.weblang-translation'), null);
  assert.equal(document.getElementById('a').getAttribute('data-weblang-highlight'), 'true');
  stop(session);
  restoreAll();
  assert.equal(document.getElementById('a').textContent, 'Read the docs now.');
});

test('short link and button labels are translated in place', async () => {
  const { document, io } = setupDom(`
    <main>
      <div id="row"><a href="#p">View projects</a> <a href="#c">Contact me</a></div>
      <button id="btn"><div id="label">Send message</div></button>
    </main>`);
  const { calls, request } = deferredRequests();
  const { session } = startMode('id', request);
  io.trigger();
  await flush();
  assert.deepEqual(calls[0].texts, ['<g1>View projects</g1> <g2>Contact me</g2>', 'Send message']);

  calls[0].resolve(['<g1>Lihat proyek</g1> <g2>Hubungi saya</g2>', 'Kirim pesan']);
  await flush();
  assert.equal(document.getElementById('row').innerHTML, '<a href="#p">Lihat proyek</a> <a href="#c">Hubungi saya</a>');
  assert.equal(document.getElementById('label').textContent, 'Kirim pesan');
  assert.equal(document.querySelector('.weblang-translation'), null);
  assert.ok(document.getElementById('row').hasAttribute('data-weblang-tooltip'));
  assert.equal(document.getElementById('row').hasAttribute('data-weblang-highlight'), false);

  stop(session);
  restoreAll();
  assert.equal(document.getElementById('row').textContent, 'View projects Contact me');
  assert.equal(document.getElementById('label').textContent, 'Send message');
});

test('in-place hosts fall back to per-node translation when the markup breaks', async () => {
  const { document, io } = setupDom('<main><div id="row"><a href="#p">View projects</a> <a href="#c">Contact me</a></div></main>');
  const { calls, request } = deferredRequests();
  const { session } = startMode('id', request);
  io.trigger();
  await flush();

  calls[0].resolve(['Lihat proyek Hubungi saya']); // tags dropped by the provider
  await flush();
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].texts, ['View projects', 'Contact me']);
  assert.equal(calls[1].options.format, 'text');
  calls[1].resolve(['Lihat proyek', 'Hubungi saya']);
  await flush();
  assert.equal(document.getElementById('row').innerHTML, '<a href="#p">Lihat proyek</a> <a href="#c">Hubungi saya</a>');
  stop(session);
  restoreAll();
});

test('the translation goes right after the paragraph text, before a nested list', async () => {
  const { document, io } = setupDom(`
    <main><ul>
      <li id="item">Parent item text<ul><li id="child">Child item text</li></ul></li>
    </ul></main>`);
  const { calls, request } = deferredRequests();
  const { session } = startMode('id', request);
  io.trigger();
  await flush();
  assert.deepEqual(calls[0].texts, ['Parent item text', 'Child item text']);

  calls[0].resolve(['Teks item induk', 'Teks item anak']);
  await flush();
  const item = document.getElementById('item');
  assert.equal(item.childNodes[1].className, 'weblang-translation');
  assert.equal(item.childNodes[1].textContent, 'Teks item induk');
  assert.equal(item.childNodes[2].localName, 'ul');
  assert.equal(translationOf(document, 'child'), 'Teks item anak');
  stop(session);
  restoreAll();
});

test('inline code and line breaks are copied into the translation', async () => {
  const { document, io } = setupDom('<main><p id="a">Run <code id="c">npm test</code> first.<br>Then build it.</p></main>');
  const { calls, request } = deferredRequests();
  const { session } = startMode('id', request);
  io.trigger();
  await flush();
  assert.deepEqual(calls[0].texts, ['Run <x1></x1> first.<x2></x2>Then build it.']);

  calls[0].resolve(['Jalankan <x1></x1> dulu.<x2></x2>Lalu build.']);
  await flush();
  const inner = document.querySelector('#a > .weblang-translation').firstChild;
  assert.equal(inner.innerHTML, 'Jalankan <code>npm test</code> dulu.<br>Lalu build.');
  assert.equal(document.querySelectorAll('#c').length, 1, 'ids are not duplicated');
  stop(session);
  restoreAll();
});

test('paragraphs outside the viewport are prefetched in the background', async () => {
  const { document } = setupDom(ARTICLE);
  const { calls, request } = deferredRequests();
  const { session } = startMode('id', request, { prefetchDelayMs: 10 });
  await flush(5);
  assert.equal(calls.length, 0, 'nothing is requested before the delay');

  await flush(40); // the observer never fires in this test
  assert.equal(calls.length, 1);
  assert.equal(calls[0].texts.length, 2);
  calls[0].resolve(['Baca <g1>dokumen</g1> sekarang.', 'Paragraf kedua.']);
  await flush();
  assert.equal(translationOf(document, 'b'), 'Paragraf kedua.');
  assert.deepEqual([session.data.progress.current, session.data.progress.total], [2, 2]);
  stop(session);
  restoreAll();
});

test('a block the page drops on re-render is added again', async () => {
  const { document, io } = setupDom('<main><p id="a">First sentence.</p></main>');
  const { calls, request } = deferredRequests();
  const { session } = startMode('id', request);
  io.trigger();
  await flush();
  calls[0].resolve(['Kalimat pertama.']);
  await flush();

  document.querySelector('#a > .weblang-translation').remove(); // framework re-render
  await flush(300);
  io.trigger();
  await flush(20);
  assert.equal(calls.length, 1, 'served from the cache');
  assert.equal(translationOf(document, 'a'), 'Kalimat pertama.');
  assert.equal(session.data.translatedTexts.length, 2);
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
  assert.equal(translationOf(document, 'a'), 'Teks yang muncul.');
  stop(session);
  restoreAll();
});
