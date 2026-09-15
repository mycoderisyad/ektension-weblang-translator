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
