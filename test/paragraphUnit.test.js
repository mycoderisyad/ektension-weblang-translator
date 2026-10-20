import test from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './helpers/domEnv.js';
import { buildParagraphUnit, applyParagraphTranslation } from '../src/content/dom/paragraphUnit.js';
import { restoreAllText, originalTextFor, setHostOriginal } from '../src/content/dom/textRegistry.js';

test('a paragraph with a link is one unit and keeps the link element', () => {
  const { document } = setupDom('<p id="p">Read <a href="#docs">the docs</a> now.</p>');
  const p = document.getElementById('p');
  const link = p.querySelector('a');
  let clicks = 0;
  link.addEventListener('click', () => clicks++);

  const unit = buildParagraphUnit(p);
  assert.equal(unit.source, 'Read <g1>the docs</g1> now.');
  assert.equal(unit.plain, 'Read the docs now.');
  assert.equal(unit.forcePerNode, false);

  const result = applyParagraphTranslation(unit, 'Baca <g1>dokumentasinya</g1> sekarang.', { targetLang: 'id' });
  assert.equal(result.ok, true);
  assert.equal(p.textContent, 'Baca dokumentasinya sekarang.');
  assert.equal(p.querySelector('a'), link);
  link.click();
  assert.equal(clicks, 1);
});

test('code inside a paragraph is atomic and never translated', () => {
  const { document } = setupDom('<p id="p">Call <code>map()</code> on the <strong>array</strong>.</p>');
  const p = document.getElementById('p');
  const unit = buildParagraphUnit(p);
  assert.equal(unit.source, 'Call <x1></x1> on the <g2>array</g2>.');
  assert.equal(applyParagraphTranslation(unit, 'Panggil <x1></x1> pada <g2>larik</g2>.').ok, true);
  assert.equal(p.innerHTML, 'Panggil <code>map()</code> pada <strong>larik</strong>.');
});

test('wrapper elements collapse into one placeholder', () => {
  const { document } = setupDom('<p id="p">Press <a href="#"><strong>continue</strong></a>.</p>');
  const unit = buildParagraphUnit(document.getElementById('p'));
  assert.equal(unit.source, 'Press <g1>continue</g1>.');
  applyParagraphTranslation(unit, 'Tekan <g1>lanjut</g1>.');
  assert.equal(document.getElementById('p').innerHTML, 'Tekan <a href="#"><strong>lanjut</strong></a>.');
});

test('a reordered or mangled result leaves the DOM untouched', () => {
  const { document } = setupDom('<p id="p">The <b>red</b> <i>car</i> is fast.</p>');
  const p = document.getElementById('p');
  const before = p.innerHTML;
  const unit = buildParagraphUnit(p);
  assert.equal(applyParagraphTranslation(unit, 'La <g2>voiture</g2> <g1>rouge</g1> est rapide.').ok, false);
  assert.equal(applyParagraphTranslation(unit, 'La <g1>voiture rapide.').ok, false);
  assert.equal(p.innerHTML, before);
});

test('text moved out of a slot creates a node and restore removes it', () => {
  const { document } = setupDom('<p id="p"><a href="#">Download</a><b>now</b></p>');
  const p = document.getElementById('p');
  const before = p.innerHTML;
  const unit = buildParagraphUnit(p);
  assert.equal(unit.source, '<g1>Download</g1><g2>now</g2>');
  assert.equal(applyParagraphTranslation(unit, '<g1>Unduh</g1> sekarang <g2>juga</g2>').ok, true);
  assert.equal(p.textContent, 'Unduh sekarang juga');
  restoreAllText();
  assert.equal(p.innerHTML, before);
});

test('word spacing at tag boundaries depends on the target language', () => {
  const { document } = setupDom('<p id="a">Read <a href="#">the docs</a> now.</p><p id="b">Read <a href="#">the docs</a> now.</p>');
  const a = buildParagraphUnit(document.getElementById('a'));
  applyParagraphTranslation(a, 'Baca<g1>dokumen</g1>sekarang.', { targetLang: 'id' });
  assert.equal(document.getElementById('a').textContent, 'Baca dokumen sekarang.');

  const b = buildParagraphUnit(document.getElementById('b'));
  applyParagraphTranslation(b, '今すぐ<g1>ドキュメント</g1>を読む。', { targetLang: 'ja' });
  assert.equal(document.getElementById('b').textContent, '今すぐドキュメントを読む。');
});

test('leading and trailing atomic elements are left out of the string', () => {
  const { document } = setupDom('<p id="p"><img src="x.png"> Hello <b>world</b><sup class="ref">[1]</sup></p>');
  const p = document.getElementById('p');
  const unit = buildParagraphUnit(p);
  assert.equal(unit.source, 'Hello <g2>world</g2>');
  applyParagraphTranslation(unit, 'Halo <g2>dunia</g2>');
  assert.equal(p.innerHTML, '<img src="x.png"> Halo <b>dunia</b><sup class="ref">[1]</sup>');
});

test('large or placeholder-like paragraphs fall back to per-node translation', () => {
  const links = Array.from({ length: 30 }, (_, i) => `<a href="#">item ${i}</a>`).join(', ');
  const { document } = setupDom(`<p id="many">${links}</p><p id="literal">Type &lt;g1&gt; here</p>`);
  assert.equal(buildParagraphUnit(document.getElementById('many')).forcePerNode, true);
  const literal = buildParagraphUnit(document.getElementById('literal'));
  assert.equal(literal.forcePerNode, true);
  assert.equal(literal.textNodes.length, 1);
});

test('nested block children are boundaries, not part of the unit text', () => {
  const { document } = setupDom('<div id="d">Intro text <p>Inner paragraph</p> outro text</div>');
  const unit = buildParagraphUnit(document.getElementById('d'));
  assert.equal(unit.source, 'Intro text <x1></x1> outro text');
});

test('restore puts back byte-identical markup and keeps page edits', () => {
  const { document } = setupDom('<p id="p">  Hello <em>brave</em>\n new world  </p><p id="q">Stay <b>here</b></p>');
  const p = document.getElementById('p');
  const q = document.getElementById('q');
  const before = p.innerHTML;
  applyParagraphTranslation(buildParagraphUnit(p), 'Halo <g1>berani</g1> dunia baru');
  applyParagraphTranslation(buildParagraphUnit(q), 'Tetap <g1>di sini</g1>');
  // Original whitespace at a tag boundary is kept as-is (it renders the same).
  assert.equal(p.innerHTML, '  Halo <em>berani</em>\n dunia baru  ');
  setHostOriginal(q, 'Stay here');
  assert.equal(originalTextFor(q), 'Stay here');
  assert.equal(originalTextFor(p), 'Hello brave new world');

  q.firstChild.data = 'Page update ';
  restoreAllText();
  assert.equal(p.innerHTML, before);
  assert.equal(q.innerHTML, 'Page update <b>here</b>');
});

test('an inline wrapper around a block child is atomic, not an empty pair', () => {
  const { document } = setupDom('<div id="d">Posted by <a href="#"><div>Card title</div></a> yesterday</div>');
  const unit = buildParagraphUnit(document.getElementById('d'));
  assert.equal(unit.source, 'Posted by <x1></x1> yesterday');
  assert.equal(applyParagraphTranslation(unit, 'Diposting oleh <x1></x1> kemarin').ok, true);
  assert.equal(document.getElementById('d').firstChild.data, 'Diposting oleh ');
});
