// AI analysis, connection tests and Gemini text-to-speech.

import { DEFAULT_TARGET_LANG } from '../../common/storage.js';
import { isFeatureEnabled } from '../../common/featureFlags.js';
import { RuntimeEvents } from '../../common/runtimeEvents.js';
import { DEFAULT_GEMINI_TTS_VOICE, normalizeGeminiTtsVoice } from '../../common/geminiTts.js';
import { AiService } from '../aiService.js';
import { AiProviderError, cancelAiRequest, finishAiRequest, getAiProviderInfo } from '../aiProviders.js';
import { addApiLog } from '../apiLog.js';
import { broadcastRuntimeEvent } from '../events.js';

async function runAnalysis(type, sourceContext, targetLang, settings, requestId) {
  const providerInfo = getAiProviderInfo(settings);
  try {
    const response = await AiService.run(type, sourceContext, targetLang, settings, {
      requestId,
      onProgress: (progress) => broadcastRuntimeEvent(RuntimeEvents.AI_PROGRESS, progress),
    });
    addApiLog({ type, provider: response.provider, model: response.model, success: true, targetLang });
    return { success: true, ...response };
  } catch (error) {
    const details = error instanceof AiProviderError
      ? error.toJSON()
      : {
        message: error?.message || 'AI request failed',
        provider: providerInfo.name,
        model: providerInfo.model,
        code: 'internal_error',
        status: 0,
        retryable: false,
      };
    addApiLog({ type, provider: details.provider, model: details.model, success: false, code: details.code, status: details.status, targetLang });
    return { success: false, error: details.message, details };
  } finally {
    finishAiRequest(requestId);
  }
}

async function analyze(message, { getSettings }) {
  const settings = await getSettings();
  if (!isFeatureEnabled(settings.homeFeatureFlags, 'aiAnalysis')) {
    return { success: false, error: 'AI Analysis is disabled in settings', details: { code: 'disabled' } };
  }
  if (settings.enableAiService === false) {
    return { success: false, error: 'AI service is disabled in settings', details: { code: 'disabled' } };
  }
  const text = String(message.sourceContext?.text || message.text || '');
  const sourceContext = message.sourceContext || {
    kind: 'page',
    text,
    title: '',
    url: '',
    wordCount: text.trim().split(/\s+/).filter(Boolean).length,
    truncated: false,
  };
  return runAnalysis(message.type, sourceContext, message.targetLang || DEFAULT_TARGET_LANG, settings, message.requestId);
}

export const aiHandlers = {
  AI_SUMMARIZE: analyze,
  AI_ANALYZE: analyze,
  AI_KEYWORDS: analyze,

  // Handled without reading settings so a cancel is never queued behind storage.
  AI_CANCEL(message) {
    return { success: cancelAiRequest(message.requestId) };
  },

  async TEST_AI_PROVIDER(message, { getSettings }) {
    const settings = { ...(await getSettings()), ...(message.settings || {}) };
    const response = await runAnalysis(
      'AI_SUMMARIZE',
      { kind: 'selection', text: 'WebLang connection test.', title: '', url: '', wordCount: 3, truncated: false },
      message.targetLang || 'en',
      settings,
      message.requestId || `test-${Date.now()}`,
    );
    return response.success ? { success: true, provider: response.provider, model: response.model } : response;
  },

  async GENERATE_TTS(message, { getSettings }) {
    const settings = await getSettings();
    if (!settings.geminiKey) return { success: false, error: 'Gemini API key not configured' };
    if (settings.enableGeminiTts === false) return { success: false, error: 'Gemini TTS is disabled in settings' };

    let result = null;
    try {
      result = await AiService.generateSpeech(
        message.text,
        settings.geminiKey,
        message.lang || 'en',
        normalizeGeminiTtsVoice(settings.geminiTtsVoice || DEFAULT_GEMINI_TTS_VOICE),
      );
    } catch (error) {
      console.warn('[TTS] Gemini speech failed:', error?.message || error);
    }
    addApiLog({ type: 'GENERATE_TTS', provider: 'gemini', success: !!result, targetLang: message.lang || 'en' });
    return result ? { success: true, ...result } : { success: false, error: 'Gemini TTS failed' };
  },
};
