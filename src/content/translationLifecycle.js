export function getWordCount(texts = []) {
  return texts
    .join(' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
}

export function createTranslationLifecycle({ getTranslationData }) {
  function buildTranslationPayload(basePayload) {
    const data = getTranslationData();
    return {
      ...basePayload,
      translatedCount: data.translatedTexts.length,
      wordCount: getWordCount(data.translatedTexts),
    };
  }

  return { buildTranslationPayload };
}
