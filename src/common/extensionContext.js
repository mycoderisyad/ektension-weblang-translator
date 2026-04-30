/**
 * Checks whether the Chrome extension runtime context is still valid.
 * Content scripts lose their context when the extension is updated,
 * reloaded, or uninstalled while the page is still open.
 * @returns {boolean}
 */
export function isExtensionContextValid() {
  try {
    return !!(chrome && chrome.runtime && chrome.runtime.id);
  } catch {
    return false;
  }
}
