// Puts the page back the way it was before translation.

import { restoreAllText } from '../dom/textRegistry.js';
import { removeAllTranslationBlocks } from '../dom/translationBlock.js';
import { restoreAttributes } from './attributeJobs.js';
import { HIGHLIGHT_ATTR, TOOLTIP_ATTR } from './applyText.js';

// Markers written by this and earlier versions of the engine.
const MARKER_ATTRIBUTES = [
  TOOLTIP_ATTR,
  HIGHLIGHT_ATTR,
  'data-weblang-tooltip-source',
  'data-weblang-original',
  'data-weblang-processed',
  'data-weblang-processing',
  'data-weblang-paragraph-id',
];

export function restoreAll(root = document) {
  restoreAllText();
  restoreAttributes(root);
  removeAllTranslationBlocks();
  root.querySelectorAll('.weblang-translation').forEach((element) => element.remove());
  const selector = MARKER_ATTRIBUTES.map((name) => `[${name}]`).join(',');
  root.querySelectorAll(selector).forEach((element) => {
    MARKER_ATTRIBUTES.forEach((name) => element.removeAttribute(name));
  });
}
