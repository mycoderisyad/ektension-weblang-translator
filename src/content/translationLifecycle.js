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
  isTranslating,
  getState,
}) {
  let completionMonitor = null;
  let monitorToken = 0;

  function stopCompletionMonitor() {
    if (completionMonitor) {
      clearInterval(completionMonitor);
      completionMonitor = null;
    }
    monitorToken += 1;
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
    stopCompletionMonitor();
    const token = monitorToken;
    let activeNotified = false;

    completionMonitor = setInterval(async () => {
      if (token !== monitorToken) {
        return;
      }

      const data = getTranslationData();
      if (
        !activeNotified &&
        startedPayload.mode === 'paragraph' &&
        data.translatedTexts.length > 0
      ) {
        activeNotified = true;
        await notifyBackground(
          'PAGE_TRANSLATION_ACTIVE',
          buildTranslationPayload(startedPayload)
        );
      }

      if (isTranslating() || getState() === 'stopping') {
        return;
      }

      stopCompletionMonitor();
      await notifyBackground(
        'PAGE_TRANSLATION_FINISHED',
        {
          ...buildTranslationPayload(startedPayload),
          success: true,
        }
      );
    }, 500);
  }

  return {
    buildTranslationPayload,
    startCompletionMonitor,
    stopCompletionMonitor,
  };
}
