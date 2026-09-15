import { getColorScheme, getNotificationColor } from '../common/colorSchemes.js';

export const UI = (() => {
  function updateTranslationColor(theme) {
    const apply = (selectedTheme) => {
      const scheme = getColorScheme(selectedTheme || 'default');
      const styleId = 'weblang-translation-color-override';
      let styleTag = document.getElementById(styleId);
      const css = `[data-weblang-highlight="true"]{background-color:${scheme.bg} !important;box-decoration-break:clone;-webkit-box-decoration-break:clone;}`;
      if (!styleTag) {
        styleTag = document.createElement('style');
        styleTag.id = styleId;
        document.head.appendChild(styleTag);
      }
      styleTag.textContent = css;
    };

    if (theme) {
      apply(theme);
      return;
    }
    getUserPreferences().then((prefs) => apply(prefs.translationColor));
  }

  function getUserPreferences() {
    return new Promise((resolve) => {
      try {
        chrome.storage.sync.get(['translationColor', 'sourceLang', 'targetLang'], (data) => resolve(data || {}));
      } catch {
        resolve({ translationColor: 'default', sourceLang: 'auto', targetLang: 'id' });
      }
    });
  }

  async function injectTranslation(element, translation, mode = 'replace') {
    if (!element || !translation?.trim()) return false;
    if (mode === 'after') mode = 'replace';
    return replaceTextPreservingStructure(element, translation);
  }

  function replaceTextPreservingStructure(element, translation) {
    const nodes = [];
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => node.textContent?.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT,
    });
    let node = walker.nextNode();
    while (node) {
      nodes.push(node);
      node = walker.nextNode();
    }
    if (nodes.length !== 1) return false;
    if (!element.hasAttribute('data-weblang-original')) element.setAttribute('data-weblang-original', nodes[0].textContent);
    nodes[0].textContent = translation;
    element.setAttribute('data-weblang-highlight', 'true');
    return true;
  }

  function showProgress() {
    // Progress is rendered in the side panel through lifecycle events.
  }

  function showNotification(message, type = 'info') {
    const el = document.createElement('div');
    el.setAttribute('role', type === 'error' ? 'alert' : 'status');
    el.setAttribute('aria-live', type === 'error' ? 'assertive' : 'polite');
    el.style.cssText = `position:fixed;bottom:20px;right:20px;max-width:min(360px,calc(100vw - 40px));background:${getNotificationColor(type)};color:#fff;padding:12px 16px;border-radius:8px;z-index:2147483000;font:600 13px/1.45 system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.2);`;
    el.textContent = message;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 3500);
  }

  return {
    injectTranslation,
    replaceTextPreservingStructure,
    updateTranslationColor,
    showProgress,
    showNotification,
    getUserPreferences,
    getColorScheme,
  };
})();
