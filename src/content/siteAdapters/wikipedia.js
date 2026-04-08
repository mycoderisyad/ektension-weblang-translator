// Wikipedia/MediaWiki site adapter

export const WikipediaAdapter = {
  name: 'Wikipedia/MediaWiki',

  /**
   * Check if current page is Wikipedia or MediaWiki site
   * @returns {boolean} True if matches
   */
  matches() {
    return document.querySelector('.mw-parser-output, #mw-content-text') !== null;
  },

  /**
   * Get main content root for Wikipedia
   * @param {Element} fallback - Fallback element
   * @returns {Element} Content root element
   */
  getContentRoot(fallback = document.body) {
    return (
      document.querySelector('.mw-parser-output') ||
      document.querySelector('#mw-content-text') ||
      document.querySelector('.mw-body-content') ||
      fallback
    );
  },

  /**
   * Check if element should be skipped (Wikipedia-specific)
   * @param {Element} element - Element to check
   * @returns {boolean} True if should skip
   */
  shouldSkipElement(element) {
    if (!element || !element.classList) {
      return false;
    }

    // Skip edit links, references, navigation boxes, infoboxes
    return (
      element.classList.contains('mw-editsection') ||
      element.classList.contains('reference') ||
      element.classList.contains('reflist') ||
      element.classList.contains('navbox') ||
      element.classList.contains('infobox') ||
      element.classList.contains('sidebar') ||
      element.classList.contains('noprint') ||
      element.classList.contains('mbox') ||
      element.getAttribute('role') === 'navigation'
    );
  },
};
