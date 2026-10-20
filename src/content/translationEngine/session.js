// Translation sessions. Each start creates a new session; stopping, restoring
// or starting again disposes the previous one. Work that finishes after its
// session was disposed must not touch the page, so every DOM write checks
// `isLive(session)` synchronously right before writing.

import { DEFAULT_SOURCE_LANG, DEFAULT_TARGET_LANG } from '../../common/storage.js';

let sequence = 0;
let activeSession = null;

export function createTranslationData({
  sourceLang = DEFAULT_SOURCE_LANG,
  targetLang = DEFAULT_TARGET_LANG,
  mode = 'paragraph',
} = {}) {
  return {
    originalTexts: [],
    translatedTexts: [],
    sourceLang,
    targetLang,
    mode,
    progress: { current: 0, total: 0, message: '' },
  };
}

// Kept for history word counts and export; bounded on long-lived pages.
const MAX_RECORDED_TEXTS = 10000;

export function recordTranslation(data, original, translated) {
  data.originalTexts.push(original);
  data.translatedTexts.push(translated);
  if (data.originalTexts.length > MAX_RECORDED_TEXTS) {
    data.originalTexts.shift();
    data.translatedTexts.shift();
  }
}

/**
 * @param {{ mode: string, sourceLang: string, targetLang: string, settings: object, onProgress?: Function }} options
 */
export function createSession({ mode, sourceLang, targetLang, settings, onProgress }) {
  const controller = new AbortController();
  const cleanups = [];
  let requestSeq = 0;

  return {
    id: `s${Date.now().toString(36)}${++sequence}`,
    mode,
    sourceLang,
    targetLang,
    settings,
    data: createTranslationData({ sourceLang, targetLang, mode }),
    signal: controller.signal,
    get cancelled() {
      return controller.signal.aborted;
    },
    nextRequestId() {
      return `${this.id}:${++requestSeq}`;
    },
    reportProgress(message) {
      const progress = this.data.progress;
      if (message) progress.message = message;
      onProgress?.(progress.current, progress.total, progress.message);
    },
    addCleanup(fn) {
      cleanups.push(fn);
    },
    dispose(reason = 'stopped') {
      if (controller.signal.aborted) return;
      controller.abort(reason);
      while (cleanups.length) {
        try {
          cleanups.pop()();
        } catch (error) {
          console.warn('[TranslationEngine] Cleanup failed:', error);
        }
      }
    },
  };
}

export function getActiveSession() {
  return activeSession;
}

export function setActiveSession(session) {
  activeSession = session;
}

export function isLive(session) {
  return !!session && !session.cancelled && activeSession === session;
}

/** Resolves after `ms`, or early (with `false`) when the signal aborts. */
export function sleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve(false);
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
