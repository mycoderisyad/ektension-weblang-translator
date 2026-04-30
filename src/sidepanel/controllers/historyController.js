import { StorageUtils } from '../../common/storage.js';
import { isFeatureEnabled } from '../../common/featureFlags.js';
import { isValidHistoryUrl } from '../../common/history.js';
import { RuntimeEvents } from '../../common/runtimeEvents.js';

function formatTimestamp(timestamp) {
  if (!timestamp) return 'Unknown time';
  try {
    return new Date(timestamp).toLocaleString();
  } catch {
    return timestamp;
  }
}

function renderEntries(entries) {
  const list = document.getElementById('historyList');
  const empty = document.getElementById('historyEmpty');
  if (!list || !empty) return;

  list.innerHTML = '';

  if (!entries.length) {
    empty.hidden = false;
    return;
  }

  empty.hidden = true;

  entries.forEach((entry) => {
    const item = document.createElement('div');
    item.className = 'history-item';
    const header = document.createElement('div');
    header.className = 'history-item-header';

    const mode = document.createElement('span');
    mode.className = 'history-mode';
    mode.textContent = entry.mode;

    const time = document.createElement('span');
    time.className = 'history-time';
    time.textContent = formatTimestamp(entry.timestamp);

    header.append(mode, time);

    const title = document.createElement('div');
    title.className = 'history-title';
    title.title = entry.title || entry.url;
    title.textContent = entry.title || entry.url || 'Untitled page';

    const footer = document.createElement('div');
    footer.className = 'history-item-footer';

    const meta = document.createElement('div');
    meta.className = 'history-meta';
    meta.textContent = `${entry.sourceLang} -> ${entry.targetLang} | ${entry.wordCount || 0} words`;
    footer.appendChild(meta);

    if (isValidHistoryUrl(entry.url)) {
      const visitButton = document.createElement('button');
      visitButton.className = 'history-visit-btn';
      visitButton.type = 'button';
      visitButton.setAttribute('data-history-url', entry.url);
      visitButton.setAttribute('aria-label', 'Visit translated page');
      visitButton.title = 'Visit translated page';
      visitButton.innerHTML = `
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M14 3h7v7"></path>
          <path d="M10 14L21 3"></path>
          <path d="M21 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path>
        </svg>
        <span>Visit</span>
      `;
      footer.appendChild(visitButton);
    }

    item.append(header, title, footer);
    list.appendChild(item);
  });
}

export function createHistoryController({ sendToBackground, setStatus }) {
  async function isEnabled() {
    const prefs = await StorageUtils.get(['homeFeatureFlags']);
    return isFeatureEnabled(prefs.homeFeatureFlags, 'history');
  }

  async function refresh() {
    if (!(await isEnabled())) {
      return;
    }

    const response = await sendToBackground({ type: 'GET_TRANSLATION_HISTORY' });
    if (!response?.success) {
      return;
    }
    renderEntries(response.entries || []);
  }

  async function clear() {
    if (!(await isEnabled())) {
      setStatus('History is disabled in settings');
      setTimeout(() => setStatus(''), 2000);
      return;
    }

    const response = await sendToBackground({ type: 'CLEAR_TRANSLATION_HISTORY' });
    if (!response?.success) {
      setStatus('Failed to clear history');
      setTimeout(() => setStatus(''), 2000);
      return;
    }

    await refresh();
    setStatus('History cleared');
    setTimeout(() => setStatus(''), 2000);
  }

  async function visit(url) {
    if (!(await isEnabled())) {
      setStatus('History is disabled in settings');
      setTimeout(() => setStatus(''), 2000);
      return;
    }

    const response = await sendToBackground({ type: 'OPEN_HISTORY_URL', url });
    if (!response?.success) {
      setStatus('Failed to open page');
      setTimeout(() => setStatus(''), 2000);
    }
  }

  function bind() {
    document.getElementById('clearHistoryBtn')?.addEventListener('click', clear);
    document.getElementById('historyList')?.addEventListener('click', (event) => {
      const target = event.target instanceof Element ? event.target.closest('[data-history-url]') : null;
      if (!target) return;
      visit(target.getAttribute('data-history-url') || '');
    });

    chrome.runtime.onMessage.addListener((message) => {
      if (message?.type === RuntimeEvents.HISTORY_UPDATED) {
        refresh();
      }
    });

    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === 'local' && changes.translationHistory) {
        refresh();
      }
      if (areaName === 'sync' && changes.homeFeatureFlags) {
        refresh();
      }
    });

    refresh();
  }

  return { bind, refresh };
}
