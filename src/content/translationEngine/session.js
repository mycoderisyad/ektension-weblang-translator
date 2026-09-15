// Session management for fullpage and paragraph translation modes

export const PARAGRAPH_SETTLE_MS = 4000;

/**
 * Create a new fullpage translation session
 * @param {string} sourceLang - Source language
 * @param {string} targetLang - Target language
 * @param {Function} onProgress - Progress callback
 * @returns {Object} Session object
 */
export function createFullPageSession(sourceLang, targetLang, onProgress) {
  return {
    sourceLang,
    targetLang,
    onProgress,
    knownNodes: new Set(),
    pendingNodes: [],
    backgroundNodes: [],
    pendingSet: new Set(),
    translatingNodes: new Set(),
    translatedNodes: new WeakSet(),
    failedNodes: new WeakSet(),
    drainPromise: null,
    mutationBuffer: [],
    mutationTimer: null,
    settleTimer: null,
  };
}

/**
 * Create a new paragraph translation session
 * @param {string} sourceLang - Source language
 * @param {string} targetLang - Target language
 * @param {Function} onProgress - Progress callback
 * @returns {Object} Session object
 */
export function createParagraphSession(sourceLang, targetLang, onProgress) {
  return {
    sourceLang,
    targetLang,
    onProgress,
    discoveredElements: new WeakSet(),
    processingElements: new Set(),
    translatedNodes: new WeakSet(),
    failedNodes: new WeakSet(),
    observer: null,
    intersectionObserver: null,
    scanTimer: null,
    settleTimer: null,
    scanInFlight: false,
    scanQueued: false,
    failedParagraphIds: new Set(),
    paragraphAttempts: new Map(),
    nextParagraphId: 1,
    pendingMessage: 'Scanning visible paragraphs...',
    scrollHandler: null,
    resizeHandler: null,
  };
}

/**
 * Clear a session timer
 * @param {number} timerId - Timer ID
 */
export function clearSessionTimer(timerId) {
  if (timerId) {
    clearTimeout(timerId);
  }
}

/**
 * Clear fullpage settle timer
 * @param {Object} session - Session object
 */
export function clearFullPageSettleTimer(session) {
  if (!session) {
    return;
  }

  clearSessionTimer(session.settleTimer);
  session.settleTimer = null;
}

/**
 * Clear all paragraph timers
 * @param {Object} session - Session object
 */
export function clearParagraphTimers(session) {
  if (!session) {
    return;
  }

  clearSessionTimer(session.scanTimer);
  clearSessionTimer(session.settleTimer);
  session.scanTimer = null;
  session.settleTimer = null;
}
