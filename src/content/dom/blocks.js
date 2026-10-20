// Paragraph discovery: every text node belongs to exactly one block host.

import { collectTextNodes } from './walk.js';

// Elements that flow inside a paragraph. Their text is part of the
// surrounding block and is sent with it as one unit.
const INLINE_TAGS = new Set([
  'a', 'abbr', 'b', 'bdi', 'bdo', 'big', 'button', 'cite', 'data', 'del', 'dfn', 'em',
  'font', 'i', 'ins', 'label', 'mark', 'nobr', 'q', 's', 'small', 'span', 'strike',
  'strong', 'sub', 'sup', 'time', 'tt', 'u', 'output',
]);

// Inline elements that are kept exactly as they are inside a unit.
const ATOMIC_INLINE_TAGS = new Set([
  'br', 'wbr', 'img', 'picture', 'ruby', 'input', 'select', 'textarea', 'meter', 'progress',
]);

const KNOWN_BLOCK_TAGS = new Set([
  'address', 'article', 'aside', 'blockquote', 'body', 'caption', 'center', 'dd', 'details',
  'dialog', 'dir', 'div', 'dl', 'dt', 'fieldset', 'figcaption', 'figure', 'footer', 'form',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hgroup', 'hr', 'html', 'legend', 'li',
  'main', 'menu', 'nav', 'ol', 'p', 'pre', 'section', 'summary', 'table', 'tbody', 'td',
  'tfoot', 'th', 'thead', 'tr', 'ul',
]);

export function isAtomicInline(element) {
  return ATOMIC_INLINE_TAGS.has(element.localName);
}

/**
 * 'inline' for elements that flow within a paragraph, 'block' otherwise.
 * Known tags are classified by name; only custom or unknown elements pay for
 * a computed-style lookup (cached in `memo`).
 */
export function classifyElement(element, memo = null) {
  const name = element.localName;
  if (INLINE_TAGS.has(name) || ATOMIC_INLINE_TAGS.has(name)) return 'inline';
  if (KNOWN_BLOCK_TAGS.has(name)) return 'block';

  const cached = memo?.get(element);
  if (cached) return cached;
  let kind = 'inline';
  try {
    const display = window.getComputedStyle(element).display || 'inline';
    kind = display.startsWith('inline') || display === 'contents' ? 'inline' : 'block';
  } catch {
    // Detached or foreign element; treat it as inline.
  }
  memo?.set(element, kind);
  return kind;
}

export function isBlockHost(element, memo = null) {
  return element?.nodeType === 1 && classifyElement(element, memo) === 'block';
}

/** Nearest block ancestor of a text node: the paragraph that owns it. */
export function hostOf(textNode, memo = null) {
  let element = textNode?.parentElement || null;
  let last = element;
  while (element && classifyElement(element, memo) === 'inline') {
    last = element;
    element = element.parentElement;
  }
  return element || last;
}

/**
 * Returns the block hosts below `root` that own at least one translatable
 * text node, in document order.
 * @param {Node} root
 * @param {{ acceptText?: (node: Text) => boolean, memo?: Map }} [options]
 */
export function collectParagraphHosts(root, { acceptText, memo = new Map() } = {}) {
  const hosts = new Set();
  for (const node of collectTextNodes(root, acceptText)) {
    const host = hostOf(node, memo);
    if (host) hosts.add(host);
  }
  return Array.from(hosts);
}
