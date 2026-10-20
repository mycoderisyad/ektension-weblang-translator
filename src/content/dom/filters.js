// Element and text filters shared by full-page and paragraph translation.

import { getActiveAdapter } from '../siteAdapters/index.js';

const HTML_NS = 'http://www.w3.org/1999/xhtml';

// Subtrees that are never translated. Compared against `localName`, which is
// lowercase for HTML and keeps SVG/MathML names such as `svg` and `math`.
const SKIP_LOCAL_NAMES = new Set([
  'script', 'style', 'noscript', 'template', 'code', 'pre', 'kbd', 'samp', 'var',
  'textarea', 'input', 'select', 'option', 'svg', 'math', 'canvas', 'video',
  'audio', 'iframe', 'object', 'embed',
]);

const OWN_UI_CLASSES = ['weblang-translation', 'weblang-tooltip', 'weblang-quick-popup', 'weblang-qt-trigger'];

const CODE_SELECTOR = [
  'div.highlight', '.code-block', '.prettyprint', '.syntaxhighlighter', '.hljs',
  '[class*="language-"]', '.cm-editor', '.CodeMirror', '.monaco-editor',
].join(',');

const RX_LETTER = /\p{L}/u;

export function isOwnUiElement(element) {
  const classList = element?.classList;
  return !!classList && OWN_UI_CLASSES.some((name) => classList.contains(name));
}

/** True when the element and its whole subtree must be left untouched. */
export function isSkippedElement(element) {
  if (!element || element.nodeType !== 1) return false;
  if (SKIP_LOCAL_NAMES.has(element.localName)) return true;
  if (element.namespaceURI && element.namespaceURI !== HTML_NS) return true;
  if (element.getAttribute('translate') === 'no') return true;
  if (element.classList?.contains('notranslate') || isOwnUiElement(element)) return true;
  const editable = element.getAttribute('contenteditable');
  if (editable !== null && editable !== 'false') return true;
  try {
    if (element.matches(CODE_SELECTOR)) return true;
  } catch {
    // Ignore selector support issues.
  }
  return getActiveAdapter().shouldSkipElement?.(element) || false;
}

/** Ancestor check for roots that did not come from a filtered walk. */
export function isWithinSkipped(node, stopAt = null) {
  let element = node?.nodeType === 1 ? node : node?.parentElement;
  while (element && element !== stopAt) {
    if (isSkippedElement(element)) return true;
    element = element.parentElement;
  }
  return false;
}

/**
 * Reject stylesheet-like strings (injected widgets, zoid, style blocks rendered as text).
 * Keeps normal prose that only mentions a CSS keyword.
 */
export function isLikelyCssOrStylesheetLikeText(text) {
  const t = text.trim();
  if (t.length < 60) return false;
  if (/zoid-[a-z0-9_-]+/i.test(t) && (/[{};]/.test(t) || /:\s*[^;\n]+;/.test(t))) return true;

  const openB = (t.match(/\{/g) || []).length;
  const closeB = (t.match(/\}/g) || []).length;
  const semis = (t.match(/;/g) || []).length;
  if (openB >= 2 && closeB >= 2 && semis >= 4) return true;
  if (openB >= 1 && closeB >= 1 && semis >= 5 && /[.#][a-zA-Z0-9_-]+\s*\{/.test(t)) return true;
  const propLike = (t.match(/[a-zA-Z][a-zA-Z0-9-]*\s*:/g) || []).length;
  if (semis >= 10 && propLike >= 8) return true;
  return /@(media|keyframes|import|supports|charset)\b/i.test(t) && openB >= 1;
}

export function isTranslatableText(text) {
  if (!text || typeof text !== 'string') return false;
  const trimmed = text.trim();
  if (trimmed.length < 2) return false;
  if (!RX_LETTER.test(trimmed)) return false;
  if (/^(https?:\/\/|www\.|mailto:)\S*$/i.test(trimmed)) return false;
  if (/^\w+\.(js|css|html|php|json|xml)$/i.test(trimmed)) return false;
  return !isLikelyCssOrStylesheetLikeText(trimmed);
}

export function isElementVisible(element) {
  if (!element?.isConnected) return false;
  const style = window.getComputedStyle(element);
  return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';
}

function computed(element, memo) {
  if (!memo) return window.getComputedStyle(element);
  let style = memo.get(element);
  if (!style) {
    style = window.getComputedStyle(element);
    memo.set(element, style);
  }
  return style;
}

function isHorizontalFlex(element, memo) {
  if (!element) return false;
  const style = computed(element, memo);
  return (style.display === 'flex' || style.display === 'inline-flex') &&
    (style.flexDirection === 'row' || style.flexDirection === 'row-reverse');
}

/** Short items laid out in a horizontal flex row are menus, not prose. */
function isFlexMenuItem(host, memo) {
  const parent = host.parentElement;
  if (!parent || !isHorizontalFlex(parent, memo)) return false;
  const siblings = Array.from(parent.children);
  if (siblings.length < 3) return false;
  if (host.localName === 'li') return siblings.filter((child) => child.localName === 'li').length >= 3;
  if (!['div', 'span', 'button'].includes(host.localName)) return false;
  return (host.textContent || '').trim().length <= 100;
}

/**
 * Paragraph mode skips page chrome (navigation, banners, footers, dialogs,
 * fixed or sticky bars). Full-page mode translates those too.
 * `memo` is a per-scan Map used to cache computed styles.
 */
export function isExcludedParagraphRegion(host, memo = null) {
  if (!host?.closest) return false;
  if (host.closest('nav, [role="navigation"], [role="banner"], [role="dialog"], [role="alertdialog"], dialog, [role="contentinfo"], #footer')) {
    return true;
  }
  const header = host.closest('header');
  if (header && !header.closest('article') && header.querySelector('nav, [role="navigation"]')) return true;
  const footer = host.closest('footer');
  if (footer && !footer.closest('article')) return true;
  // Some frameworks (ASP.NET WebForms) wrap the whole page in a <form>; only
  // small forms without prose are treated as chrome.
  const form = host.closest('form');
  if (form && !form.querySelector('article, main, p')) return true;

  let current = host;
  for (let depth = 0; current && depth < 8; depth++, current = current.parentElement) {
    const position = computed(current, memo).position;
    if (position === 'fixed' || position === 'sticky') return true;
  }
  return isFlexMenuItem(host, memo);
}
