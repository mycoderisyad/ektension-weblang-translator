// History, export and API-log requests from the side panel.

import { isFeatureEnabled } from '../../common/featureFlags.js';
import { TranslationHistory, isValidHistoryUrl } from '../../common/history.js';
import { RuntimeEvents } from '../../common/runtimeEvents.js';
import { ExportUtils } from '../export.js';
import { getApiLogSummary } from '../apiLog.js';
import { broadcastRuntimeEvent } from '../events.js';

const DISABLED_MESSAGES = {
  history: 'History is disabled in settings',
  export: 'Export is disabled in settings',
};

/** Wraps a handler so it only runs when its home-panel feature is enabled. */
function requireFeature(feature, handler, extra = {}) {
  return async (message, context) => {
    const settings = await context.getSettings();
    if (!isFeatureEnabled(settings.homeFeatureFlags, feature)) {
      return { success: false, error: DISABLED_MESSAGES[feature], ...extra };
    }
    return handler(message, context);
  };
}

async function exportContent(message) {
  const isAiPdf = message.type === 'EXPORT_AI_PDF';
  try {
    const ok = await ExportUtils.doExport({
      fileType: isAiPdf ? 'pdf' : message.fileType,
      content: message.content,
      filename: isAiPdf ? `weblang-ai-result-${Date.now()}` : 'ai-analysis-result',
      title: message.title || (isAiPdf ? 'WebLang AI Result' : 'AI Result'),
      url: message.url || '',
    });
    return { success: ok };
  } catch (error) {
    console.error('Export error:', error);
    return { success: false, error: error.message || 'Export failed' };
  }
}

export const libraryHandlers = {
  GET_TRANSLATION_HISTORY: requireFeature('history', async () => ({
    success: true,
    entries: await TranslationHistory.getEntries(),
  }), { entries: [] }),

  CLEAR_TRANSLATION_HISTORY: requireFeature('history', async () => {
    await TranslationHistory.clearHistory();
    broadcastRuntimeEvent(RuntimeEvents.HISTORY_UPDATED);
    return { success: true };
  }),

  OPEN_HISTORY_URL: requireFeature('history', async (message) => {
    if (!isValidHistoryUrl(message.url)) return { success: false, error: 'Invalid history URL' };
    await chrome.tabs.create({ url: message.url });
    return { success: true };
  }),

  EXPORT_AI_PDF: requireFeature('export', exportContent),
  EXPORT_CONTENT: requireFeature('export', exportContent),

  EXPORT_TRANSLATION: requireFeature('export', async (message) => {
    try {
      return { success: await ExportUtils.exportTranslation(message) };
    } catch (error) {
      console.error('Export translation error:', error);
      return { success: false, error: error.message || 'Export failed' };
    }
  }),

  async GET_API_LOGS() {
    return { success: true, ...(await getApiLogSummary()) };
  },
};
