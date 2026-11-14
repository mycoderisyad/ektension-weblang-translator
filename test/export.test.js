import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTranslationPrintDoc, buildTranslationTxt, toHtmlDocument, toStudyPairs } from '../src/background/export.js';

const SAMPLE = {
  originalTexts: ['About me', 'First <b>paragraph</b>.', 'about  me', 'First <b>paragraph</b>.', 'GitHub', 'List item'],
  translatedTexts: ['Tentang saya', 'Paragraf pertama.', 'Tentang aku', 'Paragraf pertama.', 'GitHub', 'Butir daftar'],
  sourceLang: 'en',
  targetLang: 'id',
  url: 'https://example.test/about',
  title: 'About <script>',
};

test('the study list keeps one row per original and drops unchanged entries', () => {
  const pairs = toStudyPairs(SAMPLE.originalTexts, SAMPLE.translatedTexts);
  assert.deepEqual(pairs.map((pair) => pair.original), ['About me', 'First <b>paragraph</b>.', 'List item']);
  assert.equal(pairs[0].translation, 'Tentang saya', 'the first translation of a repeated text wins');
});

test('the bilingual PDF is a two-column table with the watermark', () => {
  const doc = buildTranslationPrintDoc({ ...SAMPLE, mode: 'bilingual' });
  const html = toHtmlDocument(doc);
  assert.match(html, /class="watermark"[^>]*>WebLang Translator</);
  assert.match(html, /Translated with WebLang Translator/);
  assert.match(html, /<th>English \(original\)<\/th><th>Indonesian \(translation\)<\/th>/);
  assert.match(html, /<td class="num">2<\/td><td>First &lt;b&gt;paragraph&lt;\/b&gt;\.<\/td><td class="tgt">Paragraf pertama\.<\/td>/);
  assert.equal(doc.body.match(/<tr><td class="num">/g).length, 3);
  assert.ok(!html.includes('About <script>'), 'the title is escaped');
  assert.ok(!/border-left/.test(doc.css), 'no side-stripe accents');
  assert.ok(!doc.body.includes('<script'), 'the print page supplies the script');
});

test('the translation-only PDF lists the translations in one column', () => {
  const doc = buildTranslationPrintDoc({ ...SAMPLE, mode: 'translation-only' });
  assert.match(doc.body, /<th class="num">#<\/th><th>Indonesian \(translation\)<\/th><\/tr>/);
  assert.match(doc.body, /<tr><td class="num">1<\/td><td class="tgt">Tentang saya<\/td><\/tr>/);
});

test('the text export uses the same list and names the tool', () => {
  const text = buildTranslationTxt({ ...SAMPLE, mode: 'bilingual' });
  assert.match(text, /\[EN\] {2}About me\n {2}\[ID\] {2}Tentang saya/);
  assert.match(text, /Entries {3}: 3/);
  assert.match(text, /Translated with WebLang Translator/);
});
