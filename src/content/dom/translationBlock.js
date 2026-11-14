// Bilingual rendering for paragraph mode: the translation is shown in its own
// block right below the paragraph's original text. The block lives inside the
// host element, so it inherits the paragraph's font, colour and list or table
// context, and the original nodes are never touched.

import { isOwnUiElement } from './filters.js';
import { isBlockHost } from './blocks.js';
import { parseMarkup, plainTextOf, stripPlaceholders, validateAgainstShape } from '../translationEngine/markupCodec.js';

export const TRANSLATION_CLASS = 'weblang-translation';
export const TRANSLATION_INNER_CLASS = 'weblang-translation-inner';
const HIGHLIGHT_ATTR = 'data-weblang-highlight';

// Longest plain text sent as one request item.
export const BLOCK_MAX_CHARS = 4500;
// Short texts inside links and buttons are controls, not prose.
const CONTROL_MAX_CHARS = 80;
const CONTROL_SELECTOR = 'a, button, label, summary, [role="button"], [role="tab"], [role="menuitem"], [role="option"], [role="link"]';

// Atomic elements that are not copied into the translation.
const NO_CLONE_TAGS = new Set([
  'script', 'style', 'noscript', 'template', 'iframe', 'object', 'embed', 'video', 'audio',
  'canvas', 'input', 'select', 'textarea', 'meter', 'progress', 'pre',
]);

const blocks = new Set(); // strong refs, so blocks inside shadow roots can be removed too
const removedByEngine = new WeakSet();

/** Tells our own removals apart from the page dropping a block on re-render. */
export function wasRemovedByEngine(block) {
  return removedByEngine.has(block);
}

function discard(block) {
  blocks.delete(block);
  removedByEngine.add(block);
  block.remove();
}

const collapse = (text) => String(text || '').replace(/\s+/g, ' ');

function stripMarkers(element) {
  element.removeAttribute('id');
  element.removeAttribute('data-weblang-tooltip');
  element.removeAttribute(HIGHLIGHT_ATTR);
}

function cloneAtomic(element, memo) {
  if (NO_CLONE_TAGS.has(element.localName) || isOwnUiElement(element) || isBlockHost(element, memo)) return null;
  const editable = element.getAttribute('contenteditable');
  if (editable !== null && editable !== 'false') return null;
  const clone = element.cloneNode(true);
  stripMarkers(clone);
  clone.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
  return clone;
}

/** Shallow copy of an inline element chain (`<a><strong>`), returning its ends. */
function clonePaired(tag) {
  const chain = [];
  for (let element = tag.container.element; element; element = element.parentElement) {
    chain.unshift(element);
    if (element === tag.element) break;
  }
  let outer = null;
  let inner = null;
  for (const element of chain) {
    const clone = element.cloneNode(false);
    stripMarkers(clone);
    if (inner) inner.appendChild(clone);
    else outer = clone;
    inner = clone;
  }
  return { outer, inner };
}

function indexTags(container, out) {
  for (const item of container.items) {
    if (item.type !== 'tag') continue;
    out.set(item.id, item);
    if (item.kind === 'g') indexTags(item.container, out);
  }
  return out;
}

function appendParsed(parent, parsedNode, tagsById, memo) {
  for (const item of parsedNode.items) {
    if (typeof item === 'string') {
      parent.appendChild(document.createTextNode(collapse(item)));
      continue;
    }
    const tag = tagsById.get(item.id);
    if (!tag) continue;
    if (item.kind === 'x') {
      const clone = cloneAtomic(tag.element, memo);
      if (clone) parent.appendChild(clone);
      continue;
    }
    const { outer, inner } = clonePaired(tag);
    appendParsed(inner, item, tagsById, memo);
    parent.appendChild(outer);
  }
}

/**
 * Turns a provider reply into the content of a translation block. With
 * `markup`, inline elements are copied around their translated text; a reply
 * whose placeholders do not validate is shown as plain text instead of being
 * requested again.
 * @returns {{ ok: false } | { ok: true, identity: boolean, plain: string, structured: boolean, fragment: DocumentFragment }}
 */
export function buildTranslationContent(unit, translated, { markup = false, memo = null } = {}) {
  const fragment = document.createDocumentFragment();
  let plain = '';
  let structured = false;

  if (markup) {
    const parsed = parseMarkup(translated);
    if (parsed.ok && validateAgainstShape(parsed.root, unit.shape).ok) {
      structured = true;
      plain = collapse(plainTextOf(parsed.root)).trim();
      appendParsed(fragment, parsed.root, indexTags(unit.root, new Map()), memo);
    } else {
      plain = collapse(stripPlaceholders(translated)).trim();
    }
  } else {
    plain = collapse(translated).trim();
  }

  if (!plain) return { ok: false };
  if (!structured) fragment.appendChild(document.createTextNode(plain));
  return { ok: true, identity: plain === unit.plain, plain, structured, fragment };
}

/** Last node of the paragraph's own content: the block goes right after it. */
function anchorOf(unit) {
  const { start, end } = unit.root.range;
  for (let index = end; index >= start; index--) {
    const item = unit.root.items[index];
    if (item.type === 'tag') return item.element;
    if (item.nodes.length) return item.nodes[item.nodes.length - 1];
  }
  return null;
}

export function removeTranslationBlock(host) {
  for (const child of Array.from(host?.children || [])) {
    if (child.classList.contains(TRANSLATION_CLASS)) discard(child);
  }
}

/**
 * Inserts the translation below the paragraph's own text (before any nested
 * list or block that follows it) and returns the new block.
 */
export function insertTranslationBlock(unit, fragment, { targetLang = '' } = {}) {
  removeTranslationBlock(unit.host);

  const block = document.createElement('font');
  block.className = TRANSLATION_CLASS;
  block.setAttribute('translate', 'no');
  block.setAttribute('dir', 'auto');
  if (targetLang) block.setAttribute('lang', targetLang);
  // Inline, so the layout also holds inside shadow roots our stylesheet cannot reach.
  block.style.cssText = 'display:block;margin:0.35em 0 0;padding:0;';

  const inner = document.createElement('font');
  inner.className = TRANSLATION_INNER_CLASS;
  inner.setAttribute(HIGHLIGHT_ATTR, 'true');
  inner.appendChild(fragment);
  block.appendChild(inner);

  const anchor = anchorOf(unit);
  if (anchor?.parentNode === unit.host) anchor.after(block);
  else unit.host.appendChild(block);
  blocks.add(block);
  return block;
}

export function removeAllTranslationBlocks() {
  Array.from(blocks).forEach(discard);
}

/** Forgets blocks the page has removed (re-renders, SPA route changes). */
export function pruneDetachedBlocks() {
  for (const block of blocks) {
    if (!block.isConnected) blocks.delete(block);
  }
}

function styleOf(element) {
  try {
    return window.getComputedStyle(element);
  } catch {
    return null;
  }
}

/**
 * True for hosts where a second block would break the layout or double a
 * control's label: horizontal flex rows and grids, single-line or clamped
 * text, preformatted text, and short link or button labels. Those are
 * translated in place instead.
 */
export function shouldTranslateInPlace(host, unit) {
  if (unit.reason === 'preformatted' || unit.plain.length > BLOCK_MAX_CHARS) return true;

  const style = styleOf(host);
  if (style) {
    const display = style.display || '';
    if (display.includes('grid')) return true;
    if (display.includes('flex') && !(style.flexDirection || '').startsWith('column')) return true;
    if (style.whiteSpace === 'nowrap' || style.textOverflow === 'ellipsis') return true;
    const clamp = style.webkitLineClamp || style.getPropertyValue?.('-webkit-line-clamp');
    if (clamp && clamp !== 'none') return true;
  }

  if (unit.plain.length > CONTROL_MAX_CHARS) return false;
  if (host.closest(CONTROL_SELECTOR)) return true;
  return unit.textNodes.every((node) => {
    const control = node.parentElement?.closest(CONTROL_SELECTOR);
    return !!control && host.contains(control);
  });
}

/**
 * True when the block sticks out of a fixed-height ancestor (it would be
 * clipped or drawn over the content that follows). Reads layout.
 */
export function isBlockClipped(block) {
  if (!block?.isConnected) return false;
  const rect = block.getBoundingClientRect();
  if (!rect.height) return false;
  let element = block.parentElement;
  for (let depth = 0; element && element !== document.body && depth < 3; depth++, element = element.parentElement) {
    const style = styleOf(element);
    const display = style?.display || '';
    if (!style || display.startsWith('inline') || display === 'contents') continue;
    if (style.overflowY === 'auto' || style.overflowY === 'scroll') return false;
    const box = element.getBoundingClientRect();
    if (box.height && rect.bottom > box.bottom + 2) return true;
  }
  return false;
}
