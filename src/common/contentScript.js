// Injects the content script on demand. Shared by the background worker and
// the side panel, which only differ in how they ping the tab.

export const CONTENT_SCRIPT_FILE = 'content.js';

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * @param {number} tabId
 * @param {() => Promise<boolean>} ping resolves true when the script answers
 * @returns {Promise<boolean>} true when the content script is ready
 */
export async function ensureContentScriptInTab(tabId, ping) {
  if (!tabId) return false;
  if (await ping()) return true;

  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: [CONTENT_SCRIPT_FILE] });
  } catch {
    // Restricted pages (chrome://, the Web Store, PDF viewer) cannot be scripted.
    return false;
  }

  for (let attempt = 0; attempt < 8; attempt++) {
    await delay(100);
    if (await ping()) return true;
  }
  return false;
}
