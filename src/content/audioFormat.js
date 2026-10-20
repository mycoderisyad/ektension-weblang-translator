// Turns Gemini TTS audio into a playable Blob. Older TTS models return raw
// 16-bit PCM (`audio/L16;rate=24000`); Gemini 3.8 TTS returns WAV with a RIFF
// header by default. Wrapping a WAV in a second header garbles playback.

export function base64ToUint8Array(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function writeAscii(view, offset, value) {
  for (let i = 0; i < value.length; i += 1) {
    view.setUint8(offset + i, value.charCodeAt(i));
  }
}

function hasRiffHeader(bytes) {
  return bytes.length >= 12 &&
    String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) === 'RIFF' &&
    String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]) === 'WAVE';
}

function wrapPcmAsWav(pcmBytes, { sampleRate = 24000, channelCount = 1, bitsPerSample = 16 }) {
  const byteRate = sampleRate * channelCount * (bitsPerSample / 8);
  const blockAlign = channelCount * (bitsPerSample / 8);
  const wavBuffer = new ArrayBuffer(44 + pcmBytes.length);
  const view = new DataView(wavBuffer);

  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + pcmBytes.length, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channelCount, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(view, 36, 'data');
  view.setUint32(40, pcmBytes.length, true);
  new Uint8Array(wavBuffer, 44).set(pcmBytes);
  return wavBuffer;
}

/**
 * @param {string} audioBase64
 * @param {{ mimeType?: string, sampleRate?: number, channelCount?: number, bitsPerSample?: number }} [format]
 */
export function buildAudioBlob(audioBase64, format = {}) {
  const bytes = base64ToUint8Array(audioBase64);
  const mimeType = String(format.mimeType || '').toLowerCase();

  if (hasRiffHeader(bytes)) return new Blob([bytes], { type: 'audio/wav' });
  if (/^audio\/(mpeg|mp3|ogg|opus|webm|wav)/.test(mimeType)) return new Blob([bytes], { type: mimeType.split(';')[0] });

  const rate = Number(mimeType.match(/rate=(\d+)/)?.[1]) || format.sampleRate;
  return new Blob([wrapPcmAsWav(bytes, { ...format, sampleRate: rate || 24000 })], { type: 'audio/wav' });
}
