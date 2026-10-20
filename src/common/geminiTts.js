export { GEMINI_TTS_MODEL } from './aiModels.js';

export const DEFAULT_GEMINI_TTS_VOICE = 'Kore';

// Prebuilt voices listed in https://ai.google.dev/gemini-api/docs/speech-generation
const VOICE_NAMES = [
  'Kore', 'Achird', 'Puck', 'Zephyr', 'Charon', 'Fenrir', 'Leda', 'Orus', 'Aoede',
  'Callirrhoe', 'Autonoe', 'Enceladus', 'Iapetus', 'Umbriel', 'Algieba', 'Despina',
  'Erinome', 'Algenib', 'Rasalgethi', 'Laomedeia', 'Achernar', 'Alnilam', 'Schedar',
  'Gacrux', 'Pulcherrima', 'Zubenelgenubi', 'Vindemiatrix', 'Sadachbia', 'Sadaltager', 'Sulafat',
];

export const GEMINI_TTS_VOICES = VOICE_NAMES.map((name) => ({ value: name, label: name }));

export function normalizeGeminiTtsVoice(value) {
  const match = GEMINI_TTS_VOICES.find((voice) => voice.value === value);
  return match?.value || DEFAULT_GEMINI_TTS_VOICE;
}
