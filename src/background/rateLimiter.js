// Per-provider request pacing for the background service worker. Requests
// wait for a slot instead of being rejected, and providers that keep failing
// back off exponentially.

export const RateLimiter = (() => {
  const WINDOW_MS = 60000;
  const PROVIDER_LIMITS = {
    googleFree: 150,
    googleFreeBatch: 80,
    myMemory: 30,
    libre: 20,
    default: 200,
  };
  const MAX_BACKOFF_MS = 30000;

  const requestTimes = new Map(); // provider -> timestamps inside the window
  const failures = new Map(); // provider -> { count, lastAt }

  function abortError() {
    const error = new Error('Request aborted');
    error.name = 'AbortError';
    return error;
  }

  function wait(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(abortError());
        return;
      }
      const onAbort = () => {
        clearTimeout(timer);
        reject(abortError());
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  /** Resolves when `provider` may send another request; rejects on abort. */
  async function acquire(provider, signal) {
    const limit = PROVIDER_LIMITS[provider] || PROVIDER_LIMITS.default;
    for (;;) {
      if (signal?.aborted) throw abortError();
      const now = Date.now();
      const times = (requestTimes.get(provider) || []).filter((time) => now - time < WINDOW_MS);
      if (times.length < limit) {
        times.push(now);
        requestTimes.set(provider, times);
        return;
      }
      requestTimes.set(provider, times);
      await wait(Math.min(1000, times[0] + WINDOW_MS - now), signal);
    }
  }

  function isBackingOff(provider) {
    const state = failures.get(provider);
    if (!state?.count) return false;
    const backoff = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** (state.count - 1));
    return Date.now() - state.lastAt < backoff;
  }

  function recordProviderFailure(provider) {
    const state = failures.get(provider) || { count: 0, lastAt: 0 };
    state.count++;
    state.lastAt = Date.now();
    failures.set(provider, state);
  }

  function recordProviderSuccess(provider) {
    failures.delete(provider);
  }

  return { acquire, isBackingOff, recordProviderFailure, recordProviderSuccess };
})();
