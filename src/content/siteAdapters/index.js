// Site adapters - Auto-detect and load appropriate adapter for current page

import { WikipediaAdapter } from './wikipedia.js';
import { DefaultAdapter } from './default.js';

const adapters = [
  WikipediaAdapter,
];

let cachedAdapter = null;
let cachedHref = '';

/**
 * Returns the adapter for the current page. Detection runs a DOM query, so the
 * result is cached per URL instead of being recomputed for every node.
 * @returns {Object} The matching adapter or DefaultAdapter
 */
export function getActiveAdapter() {
  const href = typeof location !== 'undefined' ? location.href : '';
  if (cachedAdapter && cachedHref === href) {
    return cachedAdapter;
  }
  cachedAdapter = adapters.find((adapter) => adapter.matches()) || DefaultAdapter;
  cachedHref = href;
  return cachedAdapter;
}

/** Forces detection to run again, e.g. when a new translation session starts. */
export function resetActiveAdapter() {
  cachedAdapter = null;
  cachedHref = '';
}

/**
 * Gets the content root element for translation based on current site
 * @param {Element} fallbackRoot - Fallback element if no adapter matches
 * @returns {Element} The best root element for content collection
 */
export function getContentRoot(fallbackRoot = document.body) {
  return getActiveAdapter().getContentRoot?.(fallbackRoot) || fallbackRoot;
}

/**
 * Checks if an element should be skipped based on site-specific rules
 * @param {Element} element - Element to check
 * @returns {boolean} True if should skip
 */
export function shouldSkipElement(element) {
  return getActiveAdapter().shouldSkipElement?.(element) || false;
}
