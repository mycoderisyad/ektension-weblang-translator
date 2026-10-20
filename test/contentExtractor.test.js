import test from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './helpers/domEnv.js';
import { getAnalysisContext } from '../src/content/contentExtractor.js';
import { resetActiveAdapter } from '../src/content/siteAdapters/index.js';

test('page text keeps sentences with links whole and skips page chrome', () => {
  resetActiveAdapter();
  setupDom(`
    <nav><a href="#">Home</a> <a href="#">About</a></nav>
    <article class="teaser"><p>Short teaser</p></article>
    <main>
      <h1>Main title</h1>
      <p>Read <a href="#">the docs</a> before you start.</p>
      <p>Read <a href="#">the docs</a> again later.</p>
      <p>${'Long body text for the article. '.repeat(20)}</p>
      <div style="display:none">Hidden text</div>
    </main>
    <footer>Copyright</footer>`);
  globalThis.getComputedStyle = window.getComputedStyle.bind(window);
  const { text, kind, wordCount } = getAnalysisContext('page');
  const lines = text.split('\n');
  assert.equal(kind, 'page');
  assert.equal(lines[0], 'Main title');
  assert.equal(lines[1], 'Read the docs before you start.');
  assert.equal(lines[2], 'Read the docs again later.');
  assert.ok(!text.includes('Home'));
  assert.ok(!text.includes('Hidden text'));
  assert.ok(!text.includes('Copyright'));
  assert.ok(!text.includes('Short teaser'));
  assert.ok(wordCount > 100);
});

test('selection mode without a selection returns empty text', () => {
  resetActiveAdapter();
  setupDom('<p>Some page text that is not selected.</p>');
  globalThis.getComputedStyle = window.getComputedStyle.bind(window);
  const context = getAnalysisContext('selection');
  assert.equal(context.kind, 'selection');
  assert.equal(context.text, '');
});
