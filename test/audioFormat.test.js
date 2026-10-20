import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAudioBlob } from '../src/content/audioFormat.js';

const toBase64 = (bytes) => Buffer.from(bytes).toString('base64');
const header = async (blob) => Buffer.from(await blob.arrayBuffer()).subarray(0, 4).toString('ascii');

test('WAV audio from newer TTS models is not wrapped a second time', async () => {
  const wav = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVEfmt '), Buffer.alloc(32)]);
  const blob = buildAudioBlob(toBase64(wav), { mimeType: 'audio/wav' });
  assert.equal(blob.size, wav.length);
  assert.equal(blob.type, 'audio/wav');
});

test('raw L16 PCM gets a WAV header with the rate from the mime type', async () => {
  const pcm = new Uint8Array(100);
  const blob = buildAudioBlob(toBase64(pcm), { mimeType: 'audio/L16;rate=16000' });
  assert.equal(blob.size, 144);
  assert.equal(await header(blob), 'RIFF');
  const view = new DataView(await blob.arrayBuffer());
  assert.equal(view.getUint32(24, true), 16000);
});

test('compressed formats pass through unchanged', () => {
  const blob = buildAudioBlob(toBase64(new Uint8Array([1, 2, 3])), { mimeType: 'audio/mpeg' });
  assert.equal(blob.type, 'audio/mpeg');
  assert.equal(blob.size, 3);
});
