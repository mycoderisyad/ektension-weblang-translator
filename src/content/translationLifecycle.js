export function getWordCount(texts = []) {
  return texts
    .join(' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
}

export function createTranslationLifecycle({
  notifyBackground,
  getTranslationData,
}) {
  function stopCompletionMonitor() {
    // Lifecycle is event-driven. Kept for compatibility with existing callers.
  }

  function buildTranslationPayload(basePayload) {
    const data = getTranslationData();
    return {
      ...basePayload,
      translatedCount: data.translatedTexts.length,
      wordCount: getWordCount(data.translatedTexts),
    };
  }

  function startCompletionMonitor(startedPayload) {
    return notifyBackground('PAGE_TRANSLATION_ACTIVE', buildTranslationPayload(startedPayload));
  }

  return {
    buildTranslationPayload,
    startCompletionMonitor,
    stopCompletionMonitor,
  };
}
