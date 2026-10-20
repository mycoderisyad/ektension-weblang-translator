function queryTabs(queryInfo) {
  return new Promise((resolve) => {
    chrome.tabs.query(queryInfo, (tabs) => {
      if (chrome.runtime.lastError) {
        resolve([]);
        return;
      }
      resolve(tabs || []);
    });
  });
}

async function resolveActiveTab() {
  // The window that hosts the side panel first; lastFocusedWindow can point
  // at another browser window.
  const strategies = [
    { active: true, currentWindow: true },
    { active: true, lastFocusedWindow: true },
  ];

  for (const query of strategies) {
    const tabs = await queryTabs(query);
    const httpTab = tabs.find((tab) => tab?.id && /^https?:/i.test(tab.url || ''));
    if (httpTab) {
      return httpTab;
    }

    if (tabs[0]?.id) {
      return tabs[0];
    }
  }

  return null;
}

export function sendToContent(msg, timeout = 5000, tabId = null) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      resolve({ success: false, error: 'Timeout waiting for content script response' });
    }, timeout);

    const tabResolver = tabId
      ? Promise.resolve({ id: tabId })
      : resolveActiveTab();

    tabResolver.then((tab) => {
      if (!tab?.id) {
        clearTimeout(timer);
        resolve({ success: false, error: 'No active tab' });
        return;
      }

      chrome.tabs.sendMessage(tab.id, msg, (response) => {
        clearTimeout(timer);
        if (chrome.runtime.lastError) {
          resolve({ success: false, error: chrome.runtime.lastError.message });
          return;
        }
        resolve(response || { success: false, error: 'No response' });
      });
    });
  });
}

export function sendToBackground(msg, timeout = 15_000) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      resolve({ success: false, error: 'Background request timed out', details: { code: 'timeout' } });
    }, timeout);
    chrome.runtime.sendMessage(msg, (response) => {
      clearTimeout(timer);
      if (chrome.runtime.lastError) {
        resolve({ success: false, error: chrome.runtime.lastError.message });
        return;
      }
      resolve(response || { success: false, error: 'No response' });
    });
  });
}

export function getActiveTab() {
  return resolveActiveTab();
}
