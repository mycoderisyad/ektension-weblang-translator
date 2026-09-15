import { getContentRoot, shouldSkipElement } from './siteAdapters/index.js';

const EXCLUDED_SELECTOR = [
  'nav', 'header:not(article header)', 'footer:not(article footer)', 'form',
  'dialog', '[role="dialog"]', '[role="alertdialog"]', '[role="navigation"]',
  'script', 'style', 'noscript', 'code', 'pre', 'textarea', 'input', 'select',
  '[contenteditable="true"]', '.weblang-quick-popup', '.weblang-qt-trigger',
].join(',');

function normalizeText(value) {
  return String(value || '')
    .replace(/[\t\f\v ]+/g, ' ')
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

function isReadableNode(node) {
  const parent = node.parentElement;
  if (!parent || !node.textContent?.trim()) return false;
  if (parent.closest(EXCLUDED_SELECTOR) || shouldSkipElement(parent)) return false;
  const style = getComputedStyle(parent);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
  let current = parent;
  for (let depth = 0; current && depth < 8; depth++, current = current.parentElement) {
    const position = getComputedStyle(current).position;
    if (position === 'fixed' || position === 'sticky') return false;
  }
  return true;
}

function extractPageText() {
  const root = getContentRoot(document.querySelector('article, main') || document.body);
  const blocks = [];
  const seen = new Set();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      return isReadableNode(node) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });

  let node = walker.nextNode();
  while (node) {
    const text = normalizeText(node.textContent);
    if (text && !seen.has(text)) {
      seen.add(text);
      blocks.push(text);
    }
    node = walker.nextNode();
  }
  return normalizeText(blocks.join('\n'));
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
