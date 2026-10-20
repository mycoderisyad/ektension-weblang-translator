import { StorageUtils } from '../../common/storage.js';
import { isFeatureEnabled } from '../../common/featureFlags.js';

/** Try to get the current tab's metadata for export. */
async function getActiveTabMetadata() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    return { url: tab?.url || '', title: tab?.title || '' };
  } catch {
    return { url: '', title: '' };
  }
}

export function createExportController({ sendToContent, sendToBackground, ensureContentScript, setStatus }) {
  async function exportTranslation(fileType) {
    const prefs = await StorageUtils.get(['homeFeatureFlags']);
    if (!isFeatureEnabled(prefs.homeFeatureFlags, 'export')) {
      setStatus('Export is disabled in settings');
      setTimeout(() => setStatus(''), 2000);
      return;
    }

    const ready = await ensureContentScript();
    if (!ready) {
      setStatus('This page is not ready for export');
      setTimeout(() => setStatus(''), 2500);
      return;
    }

    setStatus(fileType === 'pdf' ? 'Exporting PDF...' : 'Exporting...');
    const data = await sendToContent({ type: 'GET_TRANSLATION_DATA' });

    if (!data?.success || !data?.data?.originalTexts?.length) {
      setStatus('No translation data found');
      setTimeout(() => setStatus(''), 2000);
      return;
    }

    // The content script reports its own page, which may not be the tab that
    // getActiveTabMetadata() resolves in a multi-window setup.
    const page = data.page?.url ? data.page : await getActiveTabMetadata();
    const pageUrl = page.url;
    const pageTitle = page.title;
    const mode = document.getElementById('exportMode')?.value || 'bilingual';
    const response = await sendToBackground({
      type: 'EXPORT_TRANSLATION',
      fileType,
      originalTexts: data.data.originalTexts,
      translatedTexts: data.data.translatedTexts,
      mode,
      sourceLang: data.data.sourceLang,
      targetLang: data.data.targetLang,
      url: pageUrl,
      title: pageTitle
    });

    if (response?.success) {
      setStatus(fileType === 'pdf' ? 'PDF export complete!' : 'Export complete!');
    } else {
      setStatus(fileType === 'pdf' ? 'PDF export failed' : 'Export failed');
    }

    setTimeout(() => setStatus(''), 2000);
  }

  async function exportAiResult(fileType) {
    const prefs = await StorageUtils.get(['homeFeatureFlags']);
    if (!isFeatureEnabled(prefs.homeFeatureFlags, 'export')) {
      setStatus('Export is disabled in settings');
      setTimeout(() => setStatus(''), 2000);
      return;
    }

    const data = await StorageUtils.getLocal(['aiLastResult', 'aiLastType', 'aiLastMeta']);
    if (!data.aiLastResult) {
      setStatus('No AI result to export');
      setTimeout(() => setStatus(''), 2000);
      return;
    }

    setStatus(fileType === 'pdf' ? 'Exporting AI PDF...' : 'Exporting AI TXT...');

    // Label the export with the page the result came from, not whichever tab
    // happens to be active now.
    const activeTab = await getActiveTabMetadata();
    const pageUrl = data.aiLastMeta?.url || activeTab.url;
    const pageTitle = data.aiLastMeta?.title || activeTab.title;
    const response = fileType === 'pdf'
      ? await sendToBackground({
          type: 'EXPORT_AI_PDF',
          content: data.aiLastResult,
          title: pageTitle || data.aiLastType || 'AI Result',
          url: pageUrl
        })
      : await sendToBackground({
          type: 'EXPORT_CONTENT',
          fileType: 'txt',
          content: data.aiLastResult,
          title: pageTitle || data.aiLastType || 'AI Result',
          url: pageUrl
        });

    if (response?.success) {
      setStatus('AI export complete!');
    } else {
      setStatus('AI export failed');
    }

    setTimeout(() => setStatus(''), 2000);
  }

  function bind() {
    document.getElementById('exportTransTxtBtn')?.addEventListener('click', () => exportTranslation('txt'));
    document.getElementById('exportTransPdfBtn')?.addEventListener('click', () => exportTranslation('pdf'));
    document.getElementById('exportTxtBtn')?.addEventListener('click', () => exportAiResult('txt'));
    document.getElementById('exportPdfBtn')?.addEventListener('click', () => exportAiResult('pdf'));
  }

  return { bind };
}
