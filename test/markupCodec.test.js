import test from 'node:test';
import assert from 'node:assert/strict';
import {
  containsPlaceholderLikeText,
  parseMarkup,
  plainTextOf,
  splitRuns,
  validateAgainstShape,
} from '../src/content/translationEngine/markupCodec.js';

const SHAPE = {
  kind: 'root',
  id: 0,
  tags: [
    { kind: 'g', id: 1, hasText: true, tags: [] },
    { kind: 'x', id: 2 },
    { kind: 'g', id: 3, hasText: true, tags: [{ kind: 'x', id: 4 }] },
  ],
};

test('parses nested paired tags, atomic forms and lenient spacing', () => {
  const parsed = parseMarkup('Baca < G1 >dokumen</ g1> <x2/> lalu <g3>klik <x4>sini</x4> ya</g3>.');
  assert.equal(parsed.ok, true);
  assert.deepEqual(validateAgainstShape(parsed.root, SHAPE), { ok: true });
  assert.equal(plainTextOf(parsed.root), 'Baca dokumen  lalu klik sini ya.');
  const { texts, tags } = splitRuns(parsed.root);
  assert.deepEqual(texts, ['Baca ', ' ', ' lalu ', '.']);
  assert.deepEqual(tags.map((tag) => tag.id), [1, 2, 3]);
});

test('accepts the canonical atomic form and keeps raw characters', () => {
  const parsed = parseMarkup('a < b & <g1>c</g1> <x2></x2> <g3>d<x4></x4></g3>');
  assert.equal(parsed.ok, true);
  assert.equal(validateAgainstShape(parsed.root, SHAPE).ok, true);
  assert.match(plainTextOf(parsed.root), /^a < b & c/);
});

test('reports structural failures', () => {
  assert.equal(parseMarkup('<g1>a<g3>b</g1></g3>').reason, 'misnested');
  assert.equal(parseMarkup('<g1>a').reason, 'unclosed');
  assert.equal(parseMarkup('a</g1>').reason, 'stray_close');

  const check = (markup) => validateAgainstShape(parseMarkup(markup).root, SHAPE).reason;
  assert.equal(check('<g1>a</g1><g3>b<x4></x4></g3>'), 'missing');
  assert.equal(check('<g1>a</g1><x2></x2><x2></x2><g3>b<x4></x4></g3>'), 'duplicate');
  assert.equal(check('<g1>a</g1><x2></x2><g3>b<x4></x4></g3><g9>z</g9>'), 'unknown');
  assert.equal(check('<g3>b<x4></x4></g3><x2></x2><g1>a</g1>'), 'reordered');
  assert.equal(check('<g1>a<x4></x4></g1><x2></x2><g3>b</g3>'), 'reparented');
  assert.equal(check('<g1> </g1><x2></x2><g3>b<x4></x4></g3>'), 'empty_pair');
});

test('detects placeholder-like text in page content', () => {
  assert.equal(containsPlaceholderLikeText('Use <g1> in templates'), true);
  assert.equal(containsPlaceholderLikeText('a < b and <b>bold</b>'), false);
});
