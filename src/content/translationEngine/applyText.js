// Per-node writes used by full-page mode and the paragraph fallback.

import { sourceOf, writeText } from '../dom/textRegistry.js';

export const TOOLTIP_ATTR = 'data-weblang-tooltip';
export const HIGHLIGHT_ATTR = 'data-weblang-highlight';

/**
 * Replaces a text node's content with its translation, keeping the original
 * leading and trailing whitespace.
 */
export function applyNodeTranslation(node, translation) {
  const core = String(translation || '').trim();
  if (!node || node.nodeType !== 3 || !core) return false;
  const raw = sourceOf(node);
  if (!raw.trim()) return false;
  const lead = raw.match(/^\s*/)[0];
  const trail = raw.slice(lead.length).match(/\s*$/)[0];
  writeText(node, `${lead}${core}${trail}`);
  return true;
}

export function markTranslatedElement(element, { highlight = false } = {}) {
  if (!element?.setAttribute) return;
  element.setAttribute(TOOLTIP_ATTR, '');
  if (highlight) element.setAttribute(HIGHLIGHT_ATTR, 'true');
}
