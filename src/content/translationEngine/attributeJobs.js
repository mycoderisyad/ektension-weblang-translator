// Full-page mode also translates placeholder and aria-label attributes.

import { isElementVisible, isSkippedElement, isTranslatableText } from '../dom/filters.js';
import { walkOpenRoots } from '../dom/walk.js';

const ORIGINAL_PREFIX = 'data-weblang-original-';
const TRANSLATED_ATTRIBUTES = ['placeholder', 'aria-label'];

function wantsAriaLabel(element) {
  return element.localName === 'button' ||
    element.localName === 'a' ||
    element.localName === 'input' ||
    element.getAttribute('role') === 'button';
}

/** @returns {{ element: Element, attributeName: string, text: string }[]} */
export function collectAttributeJobs(root) {
  const jobs = [];
  const seen = new WeakMap(); // Element -> Set<attributeName>

  function consider(element, attributeName) {
    const text = (element.getAttribute(attributeName) || '').trim();
    if (!isTranslatableText(text)) return;
    let names = seen.get(element);
    if (!names) {
      names = new Set();
      seen.set(element, names);
    }
    if (names.has(attributeName)) return;
    names.add(attributeName);
    if (!isElementVisible(element)) return;
    jobs.push({ element, attributeName, text });
  }

  walkOpenRoots(root, (scope) => {
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_ELEMENT, {
      acceptNode(element) {
        // Inputs and textareas are skipped for their text content but their
        // placeholder is still user-facing UI text.
        if (element.localName === 'input' || element.localName === 'textarea') return NodeFilter.FILTER_ACCEPT;
        return isSkippedElement(element) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
      },
    });
    let element = walker.nextNode();
    while (element) {
      if (element.hasAttribute('placeholder')) consider(element, 'placeholder');
      if (element.hasAttribute('aria-label') && wantsAriaLabel(element)) consider(element, 'aria-label');
      element = walker.nextNode();
    }
  });
  return jobs;
}

export function applyAttributeTranslation(element, attributeName, translation) {
  const value = String(translation || '').trim();
  if (!value || !element?.isConnected) return false;
  const originalAttr = `${ORIGINAL_PREFIX}${attributeName}`;
  if (!element.hasAttribute(originalAttr)) {
    element.setAttribute(originalAttr, element.getAttribute(attributeName) || '');
  }
  element.setAttribute(attributeName, value);
  return true;
}

export function restoreAttributes(root = document) {
  for (const attributeName of TRANSLATED_ATTRIBUTES) {
    const originalAttr = `${ORIGINAL_PREFIX}${attributeName}`;
    root.querySelectorAll(`[${originalAttr}]`).forEach((element) => {
      const original = element.getAttribute(originalAttr);
      if (original) element.setAttribute(attributeName, original);
      else element.removeAttribute(attributeName);
      element.removeAttribute(originalAttr);
    });
  }
}
