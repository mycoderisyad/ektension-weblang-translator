// Public entry point of the page translation engine used by content/main.js.
// The work is split across translationEngine/ (sessions, queue, modes) and
// dom/ (filters, paragraph units, text registry).

import { Tooltip } from './tooltip.js';
import { resetActiveAdapter } from './siteAdapters/index.js';
import { cancelSessionRequests } from './translationEngine/api.js';
import { createFullPageMode } from './translationEngine/fullPageMode.js';
import { createParagraphMode } from './translationEngine/paragraphMode.js';
import { restoreAll } from './translationEngine/restore.js';
import {
  createSession,
  createTranslationData,
  getActiveSession,
  setActiveSession,
} from './translationEngine/session.js';
import { getTranslationSettings } from './translationEngine/settings.js';

export const TranslationEngine = (() => {
  let lastData = createTranslationData();
  let startToken = 0;

  function disposeActiveSession(reason) {
    const session = getActiveSession();
    if (!session) return null;
    setActiveSession(null);
    session.dispose(reason);
    return session;
  }

  /**
   * Starts a translation session. Any previous session is disposed and the
   * page is restored first, so a new language never mixes with the old one.
   */
  async function start(mode, sourceLang, targetLang, onProgress, { translationEngine } = {}) {
    const token = ++startToken;
    disposeActiveSession('replaced');
    restoreAll();
    resetActiveAdapter();

    const settings = await getTranslationSettings();
    if (token !== startToken) {
      // A newer start or a stop happened while settings loaded.
      return { success: false, stopped: true, superseded: true, error: 'Translation stopped', message: 'Translation stopped' };
    }
    if (translationEngine) settings.translationEngine = translationEngine;

    const session = createSession({ mode, sourceLang, targetLang, settings, onProgress });
    lastData = session.data;
    setActiveSession(session);

    const controller = mode === 'paragraph' ? createParagraphMode(session) : createFullPageMode(session);
    session.addCleanup(() => cancelSessionRequests(session.id));
    session.addCleanup(() => controller.stop());

    const found = controller.start();
    if (!found) {
      disposeActiveSession('empty');
      return { success: true, message: 'No content to translate' };
    }

    if (settings.showOriginalOnHover !== false) {
      Tooltip.enable();
    }
    return {
      success: true,
      keepAlive: true,
      message: mode === 'paragraph'
        ? `Tracking ${found} paragraphs`
        : `Translation active for ${found} text items`,
    };
  }

  function stopTranslation() {
    startToken++;
    const session = disposeActiveSession('stopped');
    if (session) {
      session.data.progress.message = '';
    }
    return { success: true, finalized: true, state: 'idle' };
  }

  function restoreOriginalText() {
    stopTranslation();
    restoreAll();
    Tooltip.disable();
    lastData = createTranslationData();
    return true;
  }

  return {
    translateParagraphMode: (sourceLang, targetLang, onProgress, options) =>
      start('paragraph', sourceLang, targetLang, onProgress, options),
    translateFullPageMode: (sourceLang, targetLang, onProgress, options) =>
      start('fullpage', sourceLang, targetLang, onProgress, options),
    restoreOriginalText,
    resetState: stopTranslation,
    isTranslating: () => !!getActiveSession(),
    stopTranslation,
    getTranslationData: () => lastData,
    getState: () => (getActiveSession() ? 'running' : 'idle'),
  };
})();
