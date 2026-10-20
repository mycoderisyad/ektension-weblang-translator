// Default/generic site adapter - Fallback for all other sites

export const DefaultAdapter = {
  name: 'Default',

  /**
   * Always matches (this is the fallback)
   * @returns {boolean} Always true
   */
  matches() {
    return true;
  },

  /**
   * Get main content root - just return the fallback
   * @param {Element} fallback - Fallback element
   * @returns {Element} Content root element
   */
  getContentRoot(fallback = document.body) {
    return fallback;
  },

  /**
   * Full-page mode should walk the whole page (including doc sidebars implemented as nav).
   * Paragraph mode skips nav/chrome separately via isExcludedParagraphRegion in dom/filters.js.
   * @returns {boolean} Always false
   */
  shouldSkipElement() {
    return false;
  },
};
