/**
 * WebLang Translator — Translation Color Schemes
 *
 * Single source of truth for translation highlight colors used in
 * content scripts (ui.js, quickTranslate.js, tooltip.js, aiPopup.js).
 *
 * Aligned with color-pallate.md brand system:
 * - Brand Orange: #F59E3A
 * - Light BG: #FDFBF7 / Text: #1F2937 / Border: #E5E7EB / Teal: #0D9488
 * - Dark BG: #13252C / Text: #F8FAFC / Border: #293B45 / Teal: #2DD4BF
 */

/** Translation highlight color schemes */
const SCHEMES = {
  default: { color: '#1F2937', bg: '#DCD7C9', border: '#BDB7AA' },
  red:     { color: '#1F2937', bg: '#BF9264', border: '#A67D55' },
  blue:    { color: '#1F2937', bg: '#AEC6CF', border: '#92A8B0' },
  green:   { color: '#1F2937', bg: '#A8BBA3', border: '#8A9A86' },
  yellow:  { color: '#1F2937', bg: '#F6EFBD', border: '#D0CA9F' },
};

/** Tooltip background tints per scheme (lighter variants for readability) */
const TOOLTIP_TINTS = {
  default: { bg: 'rgba(250, 247, 239, 0.96)', border: 'rgba(148, 163, 184, 0.55)' },
  red:     { bg: 'rgba(245, 228, 211, 0.98)', border: 'rgba(166, 125, 85, 0.6)' },
  blue:    { bg: 'rgba(231, 243, 247, 0.98)', border: 'rgba(146, 168, 176, 0.6)' },
  green:   { bg: 'rgba(236, 243, 233, 0.98)', border: 'rgba(138, 154, 134, 0.6)' },
  yellow:  { bg: 'rgba(253, 250, 229, 0.98)', border: 'rgba(208, 202, 159, 0.72)' },
};

/** Notification toast colors aligned with design tokens */
const NOTIFICATION_COLORS = {
  success: '#0D9488',
  error:   '#fb7185',
  info:    '#F59E3A',
};

/**
 * Returns the translation highlight color scheme for a given theme key.
 * @param {string} [theme='default']
 * @returns {{ color: string, bg: string, border: string }}
 */
export function getColorScheme(theme) {
  return SCHEMES[theme] || SCHEMES.default;
}

/**
 * Returns the tooltip tint for a given theme key.
 * @param {string} [theme='default']
 * @returns {{ bg: string, border: string }}
 */
export function getTooltipTint(theme) {
  return TOOLTIP_TINTS[theme] || TOOLTIP_TINTS.default;
}

/**
 * Returns the notification color for a given type.
 * @param {'success'|'error'|'info'} type
 * @returns {string} hex color
 */
export function getNotificationColor(type) {
  return NOTIFICATION_COLORS[type] || NOTIFICATION_COLORS.info;
}

/**
 * Detects which scheme is active on a given element by matching its
 * computed background color against known scheme backgrounds.
 * @param {Element} element
 * @returns {string} scheme key ('default', 'red', 'blue', etc.)
 */
export function detectSchemeFromElement(element) {
  if (!element) return 'default';

  const container = element.closest?.('.weblang-translation') || element;
  const bg = container.style?.background || '';

  for (const [key, scheme] of Object.entries(SCHEMES)) {
    if (bg.includes(scheme.bg)) return key;
  }

  return 'default';
}
