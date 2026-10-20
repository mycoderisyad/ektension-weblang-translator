import test from 'node:test';
import assert from 'node:assert/strict';
import { AI_CHUNK_CHAR_LIMIT, AI_MAX_CHUNKS, AI_SOURCE_CHAR_LIMIT, parseJsonOutput, splitAnalysisContent } from '../src/background/aiService.js';

test('analysis content is bounded to four chunks and reports truncation', () => {
  const source = `${'Sentence with useful context. '.repeat(2400)}\n\nfinal`;
  const result = splitAnalysisContent(source);
  assert.ok(result.chunks.length <= AI_MAX_CHUNKS);
  assert.ok(result.chunks.every((chunk) => chunk.length <= AI_CHUNK_CHAR_LIMIT));
  assert.ok(result.chunks.join('').length <= AI_SOURCE_CHAR_LIMIT);
  assert.equal(result.truncated, true);
});

test('JSON output parser accepts fenced provider responses', () => {
  assert.deepEqual(parseJsonOutput('```json\n{"keywords":["web","language"]}\n```'), {
    keywords: ['web', 'language'],
  });
});

test('JSON parser recovers fenced, trailing-text and truncated output', async () => {
  assert.deepEqual(parseJsonOutput('Here you go:\n```json\n{"keywords":["a"]}\n```\nHope it helps {}'), { keywords: ['a'] });
  assert.deepEqual(parseJsonOutput('{"sentiment":"positive"} Note: {brace} after'), { sentiment: 'positive' });
  assert.deepEqual(parseJsonOutput('{"sections":[{"heading":"A","body":"Cut off here'), {
    sections: [{ heading: 'A', body: 'Cut off here' }],
  });
});

test('broken JSON is reported instead of being shown raw', async () => {
  const { normalizeResult } = await import('../src/background/aiService.js');
  assert.throws(() => normalizeResult('AI_SUMMARIZE', '{"sections": [ {"heading": , }'), (error) => error.code === 'invalid_response');
  const prose = normalizeResult('AI_KEYWORDS', '- climate\n- energy, policy\n- Climate');
  assert.deepEqual(prose.keywords, ['climate', 'energy', 'policy']);
  const summary = normalizeResult('AI_SUMMARIZE', '{"sections":[{"heading":"x","body":""}],"plainText":"Fallback text"}');
  assert.deepEqual(summary.sections, [{ heading: '', body: 'Fallback text' }]);
});

test('chunks end at sentence boundaries when there is no paragraph break', () => {
  const sentence = 'This sentence has some words in it. ';
  const { chunks } = splitAnalysisContent(sentence.repeat(600));
  assert.ok(chunks.length > 1);
  assert.ok(chunks.slice(0, -1).every((chunk) => chunk.endsWith('.')));
});
