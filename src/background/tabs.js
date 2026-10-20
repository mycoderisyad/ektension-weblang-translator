// Tab helpers for the background worker.

import { ensureContentScriptInTab } from '../common/contentScript.js';

async function ping(tabId) {
  try {
    const response = await chrome.tabs.sendMessage(tabId, { type: 'PING' });
    return !!response?.success;
  } catch {
    return false;
  }
}

export function ensureContentScript(tabId) {
  return ensureContentScriptInTab(tabId, () => ping(tabId));
}

export async function sendMessageToTab(tabId, message) {
  if (!(await ensureContentScript(tabId))) {
    return { success: false, error: 'Content script unavailable' };
  }
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch (error) {
    return { success: false, error: error.message };
  }
}

export async function withActiveTab(callback) {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab?.id) return { success: false, error: 'No active tab found' };
  return callback(tab);
}

export async function setBadge(tabId, { text = '', color = '#64748b' } = {}) {
  if (!tabId) return;
  try {
    await chrome.action.setBadgeBackgroundColor({ tabId, color });
    await chrome.action.setBadgeText({ tabId, text });
  } catch {
    // Tab closed.
  }
}

export async function clearBadge(tabId) {
  await setBadge(tabId, { text: '' });
}
