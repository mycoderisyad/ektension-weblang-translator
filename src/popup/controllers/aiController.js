import { StorageUtils } from '../../common/storage.js';
import { isFeatureEnabled } from '../../common/featureFlags.js';

export function createAiController({ sendToContent, sendToBackground, ensureContentScript, setStatus }) {
  async function handleAIRequest(aiType, statusMessage) {
    const prefs = await StorageUtils.get(['homeFeatureFlags']);
    if (!isFeatureEnabled(prefs.homeFeatureFlags, 'aiAnalysis')) {
      setStatus('AI Analysis is disabled in settings');
      setTimeout(() => setStatus(''), 2000);
      return;
    }

    const ready = await ensureContentScript();
    if (!ready) {
      setStatus('This page is not ready for AI analysis');
      setTimeout(() => setStatus(''), 2500);
      return;
    }

    setStatus(statusMessage);

    const contentData = await sendToContent({ type: 'GET_TRANSLATION_DATA' });
    if (!contentData?.success || !contentData?.data?.translatedTexts?.length) {
      setStatus('No translated content found. Please translate the page first.');
      setTimeout(() => setStatus(''), 3000);
      return;
    }

    const targetLang = document.getElementById('targetLang')?.value || 'id';
    const text = contentData.data.translatedTexts.join('\n\n');

    const response = await sendToBackground({
      type: aiType,
      text,
      targetLang
    });

    if (!response?.success) {
      setStatus(`AI request failed: ${response?.error || 'Unknown error'}`);
      setTimeout(() => setStatus(''), 3000);
      return;
    }

    await StorageUtils.setLocal({
      aiLastResult: response.result,
      aiLastType: aiType,
      aiLastTargetLang: targetLang,
      aiLastUpdatedAt: Date.now()
    });

    const showPopupResponse = await sendToContent(
      {
        type: 'SHOW_AI_POPUP',
        result: response.result,
        aiType,
        targetLang
      },
      12000
    );

    if (!showPopupResponse?.success) {
      setStatus(`AI analysis complete, but popup failed: ${showPopupResponse?.error || 'Unknown error'}`);
      setTimeout(() => setStatus(''), 4000);
      return;
    }

    setStatus('AI analysis complete!');
    setTimeout(() => setStatus(''), 2500);
  }

  function bind() {
    document.getElementById('summarizeBtn')?.addEventListener('click', () => handleAIRequest('AI_SUMMARIZE', 'Summarizing content...'));
    document.getElementById('analyzeBtn')?.addEventListener('click', () => handleAIRequest('AI_ANALYZE', 'Analyzing content...'));
    document.getElementById('keywordsBtn')?.addEventListener('click', () => handleAIRequest('AI_KEYWORDS', 'Extracting keywords...'));
  }

  return { bind };
}
