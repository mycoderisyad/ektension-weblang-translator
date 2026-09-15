import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

function pngDimensions(buffer) {
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

test('manifest is localized and does not request keepalive alarms', async () => {
  const manifest = JSON.parse(await readFile(new URL('../manifest.json', import.meta.url), 'utf8'));
  assert.equal(manifest.default_locale, 'en');
  assert.equal(manifest.permissions.includes('alarms'), false);
  assert.ok(manifest.optional_host_permissions.includes('https://*/*'));
});

test('extension icons use their declared physical dimensions', async () => {
  for (const size of [16, 48, 128]) {
    const buffer = await readFile(new URL(`../assets/icon-${size}.png`, import.meta.url));
    assert.deepEqual(pngDimensions(buffer), { width: size, height: size });
  }
});
