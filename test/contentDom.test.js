import test from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './helpers/domEnv.js';
import { collectParagraphHosts } from '../src/content/dom/blocks.js';
import { collectTextNodes } from '../src/content/dom/walk.js';
import { isExcludedParagraphRegion, isTranslatableText } from '../src/content/dom/filters.js';
import { collectAttributeJobs } from '../src/content/translationEngine/attributeJobs.js';
import { resetActiveAdapter } from '../src/content/siteAdapters/index.js';

const ids = (elements) => elements.map((element) => element.id);

test('skipped subtrees are never collected', () => {
  resetActiveAdapter();
  const { document } = setupDom(`
    <p id="ok">Visible prose text</p>
    <svg><text>Chart label</text></svg>
    <div translate="no"><p>Brand name stays</p></div>
    <p class="notranslate">No translate class</p>
    <div contenteditable="true"><p>Editor content</p></div>
    <pre><b>code sample</b></pre>
    <div class="language-js"><span>const value</span></div>`);
  const texts = collectTextNodes(document.body).map((node) => node.data.trim());
  assert.deepEqual(texts, ['Visible prose text']);
});

test('every text node has exactly one paragraph owner', () => {
  resetActiveAdapter();
  const { document } = setupDom(`
    <ul><li id="li"><p id="lip">Item paragraph</p></li></ul>
    <blockquote id="bq"><p id="bqp">Quoted text</p></blockquote>
    <table><tr><td id="td"><p id="tdp">Cell text</p></td></tr></table>
    <div id="mixed">Loose text <p id="inner">Inner text</p></div>
    <p id="rich">With <a href="#">a link</a> inside</p>`);
  assert.deepEqual(ids(collectParagraphHosts(document.body)), ['lip', 'bqp', 'tdp', 'mixed', 'inner', 'rich']);
});

test('wikipedia skip classes reject the whole subtree', () => {
  resetActiveAdapter();
  const { document } = setupDom(`
    <div class="mw-parser-output">
      <table class="infobox"><tr><td id="info">Born in 1900</td></tr></table>
      <p id="body">Article text<sup class="reference"><a href="#c1">[1]</a></sup></p>
      <h2 id="h">History<span class="mw-editsection">edit</span></h2>
    </div>`, { url: 'https://en.wikipedia.org/wiki/Test' });
  assert.deepEqual(ids(collectParagraphHosts(document.body)), ['body', 'h']);
  const texts = collectTextNodes(document.body).map((node) => node.data);
  assert.deepEqual(texts, ['Article text', 'History']);
  resetActiveAdapter();
});

test('page chrome is excluded only in paragraph mode, prose forms are kept', () => {
  resetActiveAdapter();
  const { document } = setupDom(`
    <nav><p id="nav">Menu item text</p></nav>
    <footer><p id="foot">Copyright text</p></footer>
    <form id="aspnet"><main><p id="content">Main article text</p></main></form>
    <form><label id="label">Your email here</label></form>`);
  const excluded = (id) => isExcludedParagraphRegion(document.getElementById(id));
  assert.equal(excluded('nav'), true);
  assert.equal(excluded('foot'), true);
  assert.equal(excluded('content'), false);
  assert.equal(excluded('label'), true);
});

test('attribute jobs are collected for every element, not one per tag name', () => {
  resetActiveAdapter();
  const { document } = setupDom(`
    <button aria-label="Close dialog">x</button>
    <button aria-label="Open menu">≡</button>
    <input placeholder="Search articles">
    <input placeholder="Your email address">`);
  const jobs = collectAttributeJobs(document.body).map((job) => `${job.attributeName}:${job.text}`);
  assert.deepEqual(jobs, [
    'aria-label:Close dialog',
    'aria-label:Open menu',
    'placeholder:Search articles',
    'placeholder:Your email address',
  ]);
});

test('translatable text needs letters and is not a bare URL or stylesheet', () => {
  assert.equal(isTranslatableText('Hello'), true);
  assert.equal(isTranslatableText('https://example.com/page'), false);
  assert.equal(isTranslatableText('https://example.com is a site'), true);
  assert.equal(isTranslatableText('12:30 — 14:00'), false);
  assert.equal(isTranslatableText('.a{color:red;margin:0;padding:0;border:0;display:block;} .b{color:blue;}'), false);
});
