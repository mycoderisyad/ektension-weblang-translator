// Site adapters - Auto-detect and load appropriate adapter for current page

import { WikipediaAdapter } from './wikipedia.js';
import { DefaultAdapter } from './default.js';

const adapters = [
  WikipediaAdapter,
];

/**
 * Detects and returns the appropriate site adapter for the current page
 * @returns {Object} The matching adapter or DefaultAdapter
 */
export function detectSiteAdapter() {
  for (const adapter of adapters) {
    if (adapter.matches()) {
      return adapter;
    }
  }
  return DefaultAdapter;
}

/**
 * Gets the content root element for translation based on current site
 * @param {Element} fallbackRoot - Fallback element if no adapter matches
 * @returns {Element} The best root element for content collection
 */
export function getContentRoot(fallbackRoot = document.body) {
  const adapter = detectSiteAdapter();
  return adapter.getContentRoot?.(fallbackRoot) || fallbackRoot;
}

/**
 * Checks if an element should be skipped based on site-specific rules
 * @param {Element} element - Element to check
 * @returns {boolean} True if should skip
 */
export function shouldSkipElement(element) {
  const adapter = detectSiteAdapter();
  return adapter.shouldSkipElement?.(element) || false;
}

export { WikipediaAdapter, DefaultAdapter };
