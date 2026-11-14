// A paragraph unit is one block host translated as a single string, with its
// inline elements replaced by numbered placeholders (see markupCodec.js).
// Applying a translation only rewrites or creates text nodes: elements are
// never moved, cloned or replaced, so links, listeners and framework
// references survive.

import { isOwnUiElement, isSkippedElement, isTranslatableText } from './filters.js';
import { isAtomicInline, isBlockHost } from './blocks.js';
import { sourceOf, writeText, trackCreatedNode, isTranslatedNode } from './textRegistry.js';
import {
  closeTag,
  containsPlaceholderLikeText,
  openTag,
  parseMarkup,
  plainTextOf,
  splitRuns,
  validateAgainstShape,
} from '../translationEngine/markupCodec.js';

export const UNIT_MAX_TAGS = 24;
export const UNIT_MAX_CHARS = 2500;

// Target languages written without spaces between words.
const NO_SPACE_LANGS = new Set(['ja', 'zh', 'zh-CN', 'zh-TW', 'th', 'lo', 'km', 'my']);

export function isNoSpaceLanguage(lang) {
  return NO_SPACE_LANGS.has(lang) || NO_SPACE_LANGS.has(String(lang || '').split('-')[0]);
}

const collapse = (text) => String(text || '').replace(/\s+/g, ' ');

function isAtomicElement(element, memo) {
  return isSkippedElement(element) || isAtomicInline(element) || isBlockHost(element, memo);
}

/** True when the container's own slots (or nested paired tags) carry text. */
function containerHasText(container) {
  return container.items.some((item) => (item.type === 'slot'
    ? isTranslatableText(item.raw)
    : item.kind === 'g' && containerHasText(item.container)));
}

/** The single inline child of `element` when it carries all of its content. */
function soleInlineChild(element, memo) {
  let only = null;
  for (const child of element.childNodes) {
    if (child.nodeType === 3) {
      if (child.data.trim()) return null;
      continue;
    }
    if (child.nodeType !== 1) continue;
    if (only) return null;
    only = child;
  }
  return only && !isAtomicElement(only, memo) ? only : null;
}

/**
 * Builds the unit for a block host.
 * @param {Element} host
 * @param {{ memo?: Map, maxTags?: number, maxChars?: number, isPreformatted?: (el: Element) => boolean }} [options]
 */
export function buildParagraphUnit(host, {
  memo = new Map(),
  maxTags = UNIT_MAX_TAGS,
  maxChars = UNIT_MAX_CHARS,
  isPreformatted = () => false,
} = {}) {
  let nextId = 1;
  let rawText = '';

  function newSlot() {
    return { type: 'slot', nodes: [], raw: '' };
  }

  function buildContainer(element) {
    const container = { element, items: [] };
    let slot = newSlot();
    for (const child of element.childNodes) {
      if (child.nodeType === 3) {
        const text = sourceOf(child);
        slot.nodes.push(child);
        slot.raw += text;
        rawText += text;
        continue;
      }
      // Our own translation block is not part of the paragraph.
      if (child.nodeType !== 1 || isOwnUiElement(child)) continue;
      container.items.push(slot, buildTag(child));
      slot = newSlot();
    }
    container.items.push(slot);
    return container;
  }

  function buildTag(element) {
    const id = nextId++;
    if (isAtomicElement(element, memo)) {
      return { type: 'tag', kind: 'x', id, element };
    }
    // <a><strong>text</strong></a> becomes one placeholder whose text is
    // written into the innermost element.
    let inner = element;
    for (let child = soleInlineChild(inner, memo); child; child = soleInlineChild(inner, memo)) {
      inner = child;
    }
    const container = buildContainer(inner);
    // An inline element whose text sits only inside atomic or block children
    // (e.g. <a><div>Card title</div></a>) has nothing of its own to translate.
    if (!containerHasText(container)) {
      return { type: 'tag', kind: 'x', id, element };
    }
    return { type: 'tag', kind: 'g', id, element, container };
  }

  const root = buildContainer(host);

  // Atomic elements at the very start or end of the block (a leading icon, a
  // trailing footnote marker) are left out of the string entirely.
  let start = 0;
  let end = root.items.length - 1;
  while (start + 2 <= end && !root.items[start].raw.trim() && root.items[start + 1].kind === 'x') {
    root.items[start + 1].omitted = true;
    start += 2;
  }
  while (end - 2 >= start && !root.items[end].raw.trim() && root.items[end - 1].kind === 'x') {
    root.items[end - 1].omitted = true;
    end -= 2;
  }
  root.range = { start, end };

  let tagCount = 0;
  function serialize(items, withTags) {
    let out = '';
    for (const item of items) {
      if (item.type === 'slot') {
        out += collapse(item.raw);
      } else if (!withTags) {
        if (item.kind === 'g') out += serialize(item.container.items, false);
      } else if (item.kind === 'x') {
        tagCount++;
        out += openTag('x', item.id);
      } else {
        tagCount++;
        out += openTag('g', item.id) + serialize(item.container.items, true) + closeTag(item.id);
      }
    }
    return out;
  }

  function shapeOf(items) {
    return items
      .filter((item) => item.type === 'tag')
      .map((tag) => (tag.kind === 'x'
        ? { kind: 'x', id: tag.id }
        : { kind: 'g', id: tag.id, hasText: true, tags: shapeOf(tag.container.items) }));
  }

  function textNodesOf(items, out) {
    for (const item of items) {
      if (item.type === 'slot') {
        item.nodes.forEach((node) => isTranslatableText(sourceOf(node)) && out.push(node));
      } else if (item.kind === 'g') {
        textNodesOf(item.container.items, out);
      }
    }
    return out;
  }

  const effectiveItems = root.items.slice(start, end + 1);
  const source = serialize(effectiveItems, true).trim();
  const plain = serialize(effectiveItems, false).trim();

  let forcePerNode = false;
  let reason = '';
  if (tagCount > maxTags) { forcePerNode = true; reason = 'too_many_tags'; }
  else if (source.length > maxChars) { forcePerNode = true; reason = 'too_long'; }
  else if (/\n/.test(rawText) && isPreformatted(host)) { forcePerNode = true; reason = 'preformatted'; }
  else if (containsPlaceholderLikeText(rawText)) { forcePerNode = true; reason = 'placeholder_text'; }

  return {
    host,
    root,
    source,
    plain,
    tagCount,
    shape: { kind: 'root', id: 0, tags: shapeOf(effectiveItems) },
    textNodes: textNodesOf(effectiveItems, []),
    forcePerNode,
    reason,
  };
}

/**
 * False when the page changed the unit's nodes after it was built, so a late
 * translation is not written over newer content.
 */
export function isUnitCurrent(unit) {
  if (!unit?.host?.isConnected) return false;
  const check = (container) => container.items.every((item) => {
    if (item.type === 'tag') {
      return item.element.parentNode === container.element && (item.kind !== 'g' || check(item.container));
    }
    let raw = '';
    for (const node of item.nodes) {
      if (node.parentNode !== container.element) return false;
      raw += sourceOf(node);
    }
    return raw === item.raw;
  });
  return check(unit.root);
}

function boundaryWhitespace(original, translatedHas, noSpace) {
  if (noSpace) return translatedHas ? ' ' : '';
  if (original) return original;
  return translatedHas ? ' ' : '';
}

function planSlot(slot, text, { first, last, noSpace }) {
  const collapsed = collapse(text);
  const core = collapsed.trim();
  const rawIsBlank = !slot.raw.trim();
  if (!core) {
    if (rawIsBlank) return slot.raw;
    if (noSpace && !first && !last) return '';
    return /\s/.test(slot.raw) ? ' ' : '';
  }
  const originalLead = rawIsBlank ? slot.raw : slot.raw.match(/^\s*/)[0];
  const originalTrail = rawIsBlank ? '' : slot.raw.match(/\s*$/)[0];
  const lead = first ? originalLead : boundaryWhitespace(originalLead, /^\s/.test(collapsed), noSpace);
  const trail = last ? originalTrail : boundaryWhitespace(originalTrail, /\s$/.test(collapsed), noSpace);
  return `${lead}${core}${trail}`;
}

function planContainer(items, parsedNode, writes, noSpace) {
  const { texts, tags } = splitRuns(parsedNode);
  const slots = items.filter((item) => item.type === 'slot');
  const shapeTags = items.filter((item) => item.type === 'tag');

  slots.forEach((slot, index) => {
    writes.push({
      slot,
      value: planSlot(slot, texts[index], {
        first: index === 0,
        last: index === slots.length - 1,
        noSpace,
      }),
      prevTag: shapeTags[index - 1] || null,
      nextTag: shapeTags[index] || null,
    });
  });
  shapeTags.forEach((tag, index) => {
    if (tag.kind === 'g') planContainer(tag.container.items, tags[index], writes, noSpace);
  });
}

function commitSlot({ slot, value, prevTag, nextTag }, container) {
  if (slot.nodes.length) {
    slot.nodes.forEach((node, index) => {
      const next = index === 0 ? value : '';
      if (node.data === next && !isTranslatedNode(node)) return;
      writeText(node, next);
    });
    return;
  }
  if (!value) return;
  const textNode = document.createTextNode(value);
  if (prevTag) prevTag.element.after(textNode);
  else if (nextTag) nextTag.element.before(textNode);
  else container.append(textNode);
  trackCreatedNode(textNode);
}

/**
 * Applies a translated markup string. Nothing is written unless the result
 * parses and matches the unit's tag structure.
 * @returns {{ ok: true, identity: boolean, plain: string } | { ok: false, reason: string }}
 */
export function applyParagraphTranslation(unit, translated, { targetLang = '' } = {}) {
  const parsed = parseMarkup(translated);
  if (!parsed.ok) return parsed;
  const valid = validateAgainstShape(parsed.root, unit.shape);
  if (!valid.ok) return valid;

  const plain = collapse(plainTextOf(parsed.root)).trim();
  if (!plain) return { ok: false, reason: 'empty' };
  if (plain === unit.plain) return { ok: true, identity: true, plain };

  const { start, end } = unit.root.range;
  const writes = [];
  planContainer(unit.root.items.slice(start, end + 1), parsed.root, writes, isNoSpaceLanguage(targetLang));

  // Every slot belongs to the container element of the tag (or host) it sits in.
  const containerOf = new Map();
  (function index(container) {
    container.items.forEach((item) => {
      if (item.type === 'slot') containerOf.set(item, container.element);
      else if (item.kind === 'g') index(item.container);
    });
  })(unit.root);

  writes.forEach((write) => commitSlot(write, containerOf.get(write.slot)));
  return { ok: true, identity: false, plain };
}
