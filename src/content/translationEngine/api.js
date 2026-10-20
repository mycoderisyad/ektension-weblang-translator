// Backend communication: array-based batch transport with timeout,
// cancellation and a single retry for transport failures.

import { sleep } from './session.js';

export const MESSAGE_TIMEOUT_MS = 45000;
const TRANSPORT_RETRY_DELAY_MS = 800;
// Only failures where the background never got (or dropped) the request are
// retried. A timeout is not: the batch is probably still running there.
const TRANSPORT_ERROR_RE = /could not establish connection|message port closed|receiving end does not exist|no response/i;

/**
 * Sends a runtime message. Resolves (never rejects) with the response, or with
 * `{ success: false, timedOut | cancelled, error }`.
 */
export function sendRuntimeMessage(message, { timeoutMs = MESSAGE_TIMEOUT_MS, signal } = {}) {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve({ success: false, cancelled: true, error: 'Cancelled' });
      return;
    }

    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve(value);
    };
    const onAbort = () => finish({ success: false, cancelled: true, error: 'Cancelled' });
    const timer = setTimeout(() => finish({ success: false, timedOut: true, error: 'Message timeout' }), timeoutMs);
    signal?.addEventListener('abort', onAbort, { once: true });

    try {
      chrome.runtime.sendMessage(message, (response) => {
        if (chrome.runtime.lastError) {
          finish({ success: false, error: chrome.runtime.lastError.message });
          return;
        }
        finish(response || { success: false, error: 'No response' });
      });
    } catch (error) {
      finish({ success: false, error: error?.message || 'Send failed' });
    }
  });
}

function isTransportFailure(response) {
  return !response?.timedOut && TRANSPORT_ERROR_RE.test(response?.error || '');
}

/**
 * Translates `texts` in one background request.
 * @param {string[]} texts
 * @param {{ from: string, to: string, format?: 'text'|'markup', engine?: string, requestId?: string, signal?: AbortSignal }} options
 * @returns {Promise<{ translations: (string|null)[], cancelled?: boolean, error?: string }>}
 */
export async function requestTranslations(texts, { from, to, format = 'text', engine, requestId, signal } = {}) {
  const empty = () => texts.map(() => null);
  if (!texts?.length) return { translations: [] };

  let lastError = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await sendRuntimeMessage(
      { type: 'TRANSLATE_BATCH', texts, from, to, format, engine, requestId: attempt ? `${requestId}r` : requestId },
      { signal }
    );
    if (response.cancelled || signal?.aborted) return { translations: empty(), cancelled: true };

    if (Array.isArray(response.translations) && response.translations.length === texts.length) {
      return {
        translations: response.translations.map((value) => (typeof value === 'string' && value.trim() ? value : null)),
      };
    }

    lastError = response.error || 'Batch translation failed';
    if (attempt === 0 && isTransportFailure(response)) {
      if (!(await sleep(TRANSPORT_RETRY_DELAY_MS, signal))) return { translations: empty(), cancelled: true };
      continue;
    }
    break;
  }

  console.warn('[TranslationEngine] Batch translation failed:', lastError);
  return { translations: empty(), error: lastError };
}

/** Aborts the background requests that belong to a session. */
export function cancelSessionRequests(sessionId) {
  try {
    chrome.runtime.sendMessage({ type: 'CANCEL_TRANSLATION_REQUESTS', sessionId }, () => {
      void chrome.runtime.lastError;
    });
  } catch {
    // Extension context invalidated.
  }
}
