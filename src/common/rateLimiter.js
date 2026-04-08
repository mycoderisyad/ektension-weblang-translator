export const RateLimiter = (() => {
  let lastRequestAt = 0;
  let requestCount = 0;
  let windowStart = Date.now();

  // Per-provider tracking for smarter rate limiting
  const providerStats = new Map();
  const PROVIDER_WINDOW_MS = 60000; // 1 minute window per provider
  const PROVIDER_LIMITS = {
    googleFree: 150,
    googleFreeBatch: 80,
    myMemory: 30,
    libre: 20,
    default: 200,
  };

  /**
   * Returns true if the caller should be throttled.
   * Allows at most 150 requests per 15-second window with a minimum
   * 30 ms gap between consecutive requests.
   * @param {number} [ms=30] - Minimum milliseconds between requests.
   */
  function isLimited(ms = 30) {
    const now = Date.now();

    // Reset window every 15 seconds (increased from 10)
    if (now - windowStart > 15000) {
      requestCount = 0;
      windowStart = now;
    }

    // Allow up to 150 requests per window (increased from 100)
    if (requestCount >= 150) {
      return true;
    }

    // Minimum gap of 30ms (reduced from 50ms)
    if (now - lastRequestAt < ms) {
      return true;
    }

    lastRequestAt = now;
    requestCount++;
    return false;
  }

  /**
   * Check if a specific provider is rate limited.
   * @param {string} provider - Provider name (googleFree, myMemory, etc.)
   * @returns {boolean} - True if provider should be throttled
   */
  function isProviderLimited(provider) {
    const now = Date.now();
    let stats = providerStats.get(provider);

    if (!stats || now - stats.windowStart > PROVIDER_WINDOW_MS) {
      stats = { count: 0, windowStart: now, lastFailure: 0 };
      providerStats.set(provider, stats);
    }

    const limit = PROVIDER_LIMITS[provider] || PROVIDER_LIMITS.default;
    
    // Check if provider hit its limit
    if (stats.count >= limit) {
      return true;
    }

    // Back off if provider failed recently (exponential backoff)
    if (stats.lastFailure > 0) {
      const failedAgo = now - stats.lastFailure;
      const backoffMs = Math.min(30000, 1000 * Math.pow(2, stats.failureCount || 0));
      if (failedAgo < backoffMs) {
        return true;
      }
    }

    stats.count++;
    return false;
  }

  /**
   * Record a provider failure for backoff tracking.
   * @param {string} provider - Provider name
   */
  function recordProviderFailure(provider) {
    const now = Date.now();
    let stats = providerStats.get(provider);

    if (!stats) {
      stats = { count: 0, windowStart: now, lastFailure: 0, failureCount: 0 };
      providerStats.set(provider, stats);
    }

    stats.lastFailure = now;
    stats.failureCount = (stats.failureCount || 0) + 1;
  }

  /**
   * Reset provider failure tracking after successful request.
   * @param {string} provider - Provider name
   */
  function recordProviderSuccess(provider) {
    const stats = providerStats.get(provider);
    if (stats) {
      stats.failureCount = 0;
      stats.lastFailure = 0;
    }
  }

  return { 
    isLimited, 
    isProviderLimited, 
    recordProviderFailure, 
    recordProviderSuccess 
  };
})();
