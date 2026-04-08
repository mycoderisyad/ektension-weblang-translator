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
   * No site-specific skip rules
   * @returns {boolean} Always false
   */
  shouldSkipElement() {
    return false;
  },
};
