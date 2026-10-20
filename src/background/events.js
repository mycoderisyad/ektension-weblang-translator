/** Notifies open extension pages (side panel, options). */
export function broadcastRuntimeEvent(type, payload = {}) {
  try {
    // MV3 returns a promise that rejects when no page is listening; the
    // rejection is expected and must not surface as an unhandled error.
    const result = chrome.runtime.sendMessage({ type, ...payload });
    result?.catch?.(() => {});
  } catch {
    // Extension context unavailable.
  }
}
