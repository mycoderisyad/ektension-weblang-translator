// Backend API communication with timeout and retry support

export const MESSAGE_TIMEOUT_MS = 45000;
export const BATCH_RETRY_DELAYS = [800, 2000, 4000];

export function getSelectedTranslationEngine() {
  return new Promise((resolve) => {
    try {
      chrome.storage.sync.get(['translationEngine'], (data) => {
        if (chrome.runtime.lastError) {
          resolve('default');
          return;
        }
        resolve(data?.translationEngine || 'default');
      });
    } catch {
      resolve('default');
    }
  });
}

/**
 * Send message to background with timeout
 * @param {Object} message - Message to send
 * @param {number} timeoutMs - Timeout in milliseconds
 * @returns {Promise<Object>} Response from background
 */
export function sendMessageWithTimeout(message, timeoutMs = MESSAGE_TIMEOUT_MS) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      resolve({ success: false, error: 'Message timeout', timedOut: true });
    }, timeoutMs);

    try {
      chrome.runtime.sendMessage(message, (resp) => {
        clearTimeout(timer);
        if (chrome.runtime.lastError) {
          resolve({ success: false, error: chrome.runtime.lastError.message });
          return;
        }
        resolve(resp || { success: false, error: 'No response' });
      });
    } catch (error) {
      clearTimeout(timer);
      resolve({ success: false, error: error.message || 'Send failed' });
    }
  });
}

/**
 * Generate unique batch separator to avoid collision
 * @returns {string} Unique separator string
 */
export function generateBatchSeparator() {
  const randomPart = Math.random().toString(36).substring(2, 10);
  return `\n<<<WL_SEP_${randomPart}>>>\n`;
}

/**
 * Translate batch of texts
 * @param {string[]} texts - Array of texts to translate
 * @param {string} fromLang - Source language
 * @param {string} toLang - Target language
 * @returns {Promise<string[]>} Array of translations (null for failures)
 */
export async function translateBatch(texts, fromLang, toLang) {
  if (!texts?.length) {
    return [];
  }

  const separator = generateBatchSeparator();
  const joinedText = texts.join(separator);

  try {
    const response = await sendMessageWithTimeout({
      type: 'TRANSLATE_BATCH',
      text: joinedText,
      from: fromLang,
      to: toLang,
      count: texts.length,
      separator: separator,
    });

    if (response.timedOut) {
      console.warn('[API] Batch translation timed out');
      return Array(texts.length).fill(null);
    }

    if (response.success && response.translations) {
      const translated = response.translations;
      const parts = translated.split(separator);

      if (parts.length === texts.length) {
        return parts;
      }

      // A provider that mangled the separator leaves us unable to tell which
      // fragment belongs to which node. Guessing (slicing / padding) writes
      // translations onto the wrong elements, so report a miss instead and let
      // the caller retry or fall back to one request per text.
      if (parts.length === 1 && texts.length > 1) {
        const lines = translated.split('\n').filter((line) => line.trim());
        if (lines.length === texts.length) {
          return lines;
        }
      }

      console.warn(
        `[API] Batch split mismatch: expected ${texts.length} segments, got ${parts.length}`
      );
    }
  } catch (error) {
    console.error('[API] Batch translation failed:', error);
  }

  return Array(texts.length).fill(null);
}

/**
 * Translate batch with automatic retry on failure
 * @param {string[]} texts - Array of texts to translate
 * @param {string} fromLang - Source language
 * @param {string} toLang - Target language
 * @param {number} maxRetries - Maximum retry attempts
 * @param {Function} shouldStopFn - Function to check if should stop (optional)
 * @returns {Promise<string[]>} Array of translations (null for failures)
 */
export async function translateBatchWithRetry(texts, fromLang, toLang, maxRetries = 3, shouldStopFn = null) {
  const selectedEngine = await getSelectedTranslationEngine();
  const effectiveRetries = selectedEngine === 'ai' ? 1 : maxRetries;

  for (let attempt = 0; attempt < effectiveRetries; attempt++) {
    if (shouldStopFn && shouldStopFn()) {
      return Array(texts.length).fill(null);
    }

    const results = await translateBatch(texts, fromLang, toLang);
    
    const hasValidResult = results && results.some(r => r !== null && r !== undefined);
    if (hasValidResult) {
      return results;
    }

    if (attempt < effectiveRetries - 1) {
      const delay = BATCH_RETRY_DELAYS[attempt] || 1000;
      console.warn(`[API] Batch retry ${attempt + 1}/${effectiveRetries} after ${delay}ms`);
      await new Promise(r => setTimeout(r, delay));
    }
  }

  console.error('[API] All batch retries failed');
  return Array(texts.length).fill(null);
}

/**
 * Translate single text
 * @param {string} text - Text to translate
 * @param {string} fromLang - Source language
 * @param {string} toLang - Target language
 * @returns {Promise<string|null>} Translated text or null
 */
export async function translateSingle(text, fromLang, toLang) {
  if (!text || text.trim().length < 2) {
    return null;
  }

  const selectedEngine = await getSelectedTranslationEngine();
  if (selectedEngine === 'ai') {
    return null;
  }

  try {
    const response = await sendMessageWithTimeout(
      { type: 'TRANSLATE_TEXT', text: text.trim(), from: fromLang, to: toLang },
      MESSAGE_TIMEOUT_MS
    );

    if (response.timedOut) {
      console.warn('[API] Single translation timed out');
      return null;
    }

    if (
      response.success &&
      response.translation &&
      response.translation !== text &&
      response.translation.length > 0
    ) {
      return response.translation;
    }
  } catch (error) {
    console.error('[API] Single translation failed:', error);
  }

  return null;
}

