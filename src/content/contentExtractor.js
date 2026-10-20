// Readable page and selection extraction for AI analysis.

import { getContentRoot, shouldSkipElement } from './siteAdapters/index.js';
import { hostOf } from './dom/blocks.js';

const EXCLUDED_SELECTOR = [
  'nav', 'header:not(article header)', 'footer:not(article footer)', 'form',
  'dialog', '[role="dialog"]', '[role="alertdialog"]', '[role="navigation"]',
  'script', 'style', 'noscript', 'template', 'textarea', 'input', 'select',
  'svg', '[aria-hidden="true"]', '[contenteditable="true"]',
  '.weblang-quick-popup', '.weblang-qt-trigger', '.weblang-tooltip',
].join(',');

// Below this many characters an <article>/<main> is probably a teaser card.
const MIN_ROOT_CHARS = 400;

function normalizeText(value) {
  return String(value || '')
    .replace(/[\t\f\v  ]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function countWords(text) {
  return text ? text.split(/\s+/).filter(Boolean).length : 0;
}

function readSelection() {
  const selection = window.getSelection();
  const text = normalizeText(selection?.toString());
  return selection && !selection.isCollapsed && text.length >= 2 ? text : '';
}

/** The largest article/main region, else the site adapter's root, else body. */
function pickRoot() {
  const body = document.body || document.documentElement;
  const adapterRoot = getContentRoot(body);
  if (adapterRoot && adapterRoot !== body) return adapterRoot;

  let best = null;
  let bestLength = 0;
  document.querySelectorAll('article, main, [role="main"]').forEach((candidate) => {
    const length = candidate.textContent?.length || 0;
    if (length > bestLength) {
      best = candidate;
      bestLength = length;
    }
  });
  return best && bestLength >= MIN_ROOT_CHARS ? best : body;
}

function createReadableCheck() {
  const memo = new Map(); // Element -> boolean
  const isReadableElement = (element) => {
    if (!element) return true;
    if (memo.has(element)) return memo.get(element);
    let readable = true;
    if (element.matches(EXCLUDED_SELECTOR) || shouldSkipElement(element)) {
      readable = false;
    } else {
      const style = getComputedStyle(element);
      if (style.display === 'none' || style.visibility === 'hidden' || style.position === 'fixed' || style.position === 'sticky') {
        readable = false;
      } else {
        readable = isReadableElement(element.parentElement);
      }
    }
    memo.set(element, readable);
    return readable;
  };
  return (node) => !!node.data.trim() && isReadableElement(node.parentElement);
}

/** Page text with one line per block, so sentences split by links stay whole. */
function extractPageText() {
  const root = pickRoot();
  if (!root) return '';
  const isReadable = createReadableCheck();
  const hostMemo = new WeakMap();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => (isReadable(node) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT),
  });

  const blocks = [];
  let currentHost = null;
  let current = '';
  const flush = () => {
    const text = normalizeText(current.replace(/\s+/g, ' '));
    if (text && text !== blocks[blocks.length - 1]) blocks.push(text);
    current = '';
  };

  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const host = hostOf(node, hostMemo);
    if (host !== currentHost) {
      flush();
      currentHost = host;
    }
    current += node.data;
  }
  flush();
  return blocks.join('\n');
}

export function getAnalysisContext(kind = 'page') {
  const selectionText = readSelection();
  const selectedKind = kind === 'selection' ? 'selection' : 'page';
  const text = selectedKind === 'selection' ? selectionText : extractPageText();
  return {
    kind: selectedKind,
    text,
    title: document.title || '',
    url: window.location.href,
    wordCount: countWords(text),
    truncated: false,
    hasSelection: Boolean(selectionText),
    selectionWordCount: countWords(selectionText),
  };
}
