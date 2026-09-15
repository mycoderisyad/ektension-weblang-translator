import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

test('safe replacement never inserts a paragraph translation sibling', async () => {
  const dom = new JSDOM('<main><p id="plain">Hello world</p><p id="rich">Read <a href="/docs">the docs</a> now.</p></main>');
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.NodeFilter = dom.window.NodeFilter;
  const { UI } = await import(`../src/content/ui.js?test=${Date.now()}`);

  const plain = document.getElementById('plain');
  const rich = document.getElementById('rich');
  const richBefore = rich.innerHTML;
  assert.equal(await UI.injectTranslation(plain, 'Halo dunia', 'after'), true);
  assert.equal(plain.textContent, 'Halo dunia');
  assert.equal(await UI.injectTranslation(rich, 'Baca dokumentasi sekarang', 'after'), false);
  assert.equal(rich.innerHTML, richBefore);
  assert.equal(document.querySelector('.weblang-translation'), null);
});
