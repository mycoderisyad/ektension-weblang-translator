import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('English and Indonesian locales expose the same messages', async () => {
  const [english, indonesian] = await Promise.all([
    readFile(new URL('../src/_locales/en/messages.json', import.meta.url), 'utf8'),
    readFile(new URL('../src/_locales/id/messages.json', import.meta.url), 'utf8'),
  ]);
  assert.deepEqual(Object.keys(JSON.parse(english)).sort(), Object.keys(JSON.parse(indonesian)).sort());
});
