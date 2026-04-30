import { getColorScheme, getNotificationColor } from '../common/colorSchemes.js';

export const UI = (() => {
  let progressElement = null;

  function updateTranslationColor(theme) {
    const scheme = getColorScheme(theme || 'default');
    const styleId = 'weblang-translation-color-override';
    let styleTag = document.getElementById(styleId);
    const css = `.weblang-translation{color:${scheme.color} !important;background:${scheme.bg} !important;border:2px dashed ${scheme.border} !important;border-radius:6px !important;box-shadow:0 2px 4px rgba(0,0,0,.05) !important;writing-mode:horizontal-tb !important;direction:inherit !important;box-sizing:border-box !important;max-width:min(100%,50vw) !important;overflow-wrap:anywhere !important;word-break:break-word !important;min-width:0 !important;contain:layout !important;isolation:isolate !important;}`;
    if (!styleTag) {
      styleTag = document.createElement('style');
      styleTag.id = styleId;
      styleTag.textContent = css;
      document.head.appendChild(styleTag);
    } else {
      styleTag.textContent = css;
    }
  }

  function getUserPreferences() {
    return new Promise((resolve) => {
      try {
        if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) {
          chrome.storage.sync.get(['translationColor', 'sourceLang', 'targetLang'], (data) => resolve(data || {}));
        } else {
          resolve({ translationColor: 'default', sourceLang: 'auto', targetLang: 'id' });
        }
      } catch {
        resolve({ translationColor: 'default', sourceLang: 'auto', targetLang: 'id' });
      }
    });
  }

  /**
   * When the anchor shares a row flex or grid parent, a naive flex item becomes a narrow
   * column (vertical text). Force a full row so the translation sits below the row content.
   */
  function applyParagraphSiblingLayout(div, anchorElement, insertedAfterRow = false) {
    if (insertedAfterRow) {
      div.style.setProperty('width', '100%', 'important');
      div.style.setProperty('max-width', 'min(100%, 50vw)', 'important');
      return;
    }

    const rowParent = anchorElement.parentElement;
    if (!rowParent) return;

    const ps = window.getComputedStyle(rowParent);
    if (ps.display === 'grid') {
      div.style.setProperty('grid-column', '1 / -1', 'important');
      div.style.setProperty('width', '100%', 'important');
      div.style.setProperty('max-width', 'min(100%, 50vw)', 'important');
      return;
    }
    if (ps.display !== 'flex' && ps.display !== 'inline-flex') return;

    const dir = ps.flexDirection;
    if (dir !== 'row' && dir !== 'row-reverse') return;

    div.style.setProperty('flex', '1 1 100%', 'important');
    div.style.setProperty('min-width', '100%', 'important');
    div.style.setProperty('max-width', 'min(100%, 50vw)', 'important');
    div.style.setProperty('width', '100%', 'important');
    div.style.setProperty('box-sizing', 'border-box', 'important');
  }

  function getMultiChildFlexRowParent(element) {
    const fp = element.parentElement;
    if (!fp) return null;

    const ps = window.getComputedStyle(fp);
    const isRow =
      (ps.display === 'flex' || ps.display === 'inline-flex') &&
      (ps.flexDirection === 'row' || ps.flexDirection === 'row-reverse');

    return (isRow && fp.children.length > 1) ? fp : null;
  }

  function findFixedOrAbsoluteLayerParent(element) {
    let current = element?.parentElement;
    let depth = 0;

    while (current && depth < 12) {
      const style = window.getComputedStyle(current);
      if ((style.position === 'fixed' || style.position === 'absolute') && style.zIndex !== 'auto') {
        return current;
      }
      current = current.parentElement;
      depth += 1;
    }

    return null;
  }

  async function injectTranslation(element, translation, mode = 'after', options = {}) {
    if (!translation || translation.length < 2) return;
    if (!element || !element.parentNode) return;

    const prefs = await getUserPreferences();
    const scheme = getColorScheme(prefs.translationColor || 'default');

    if (mode === 'after') {
      const paragraphId = typeof options.paragraphId === 'string' ? options.paragraphId : '';
      const existingTranslation = paragraphId
        ? document.querySelector(`.weblang-translation[data-weblang-paragraph-id="${paragraphId}"]`)
        : element.nextElementSibling?.classList.contains('weblang-translation')
          ? element.nextElementSibling
          : null;

      if (existingTranslation) {
        existingTranslation.textContent = translation;
        applyParagraphSiblingLayout(existingTranslation, element, false);
        return;
      }

      const div = document.createElement('div');
      div.className = 'weblang-translation';
      if (paragraphId) {
        div.setAttribute('data-weblang-paragraph-id', paragraphId);
      }
      div.style.cssText = `margin:8px 0 12px 0;padding:10px 14px;color:${scheme.color};background:${scheme.bg};border:2px dashed ${scheme.border};border-radius:8px;display:block;line-height:1.55;box-shadow:0 2px 4px rgba(0,0,0,.05);writing-mode:horizontal-tb;direction:inherit;box-sizing:border-box;max-width:min(100%,50vw);overflow-wrap:anywhere;word-break:break-word;min-width:0;contain:layout;isolation:isolate;`;
      div.textContent = translation;

      const layerParent = findFixedOrAbsoluteLayerParent(element);
      if (layerParent && layerParent.contains(element)) {
        try {
          applyParagraphSiblingLayout(div, element, false);
          const directParent = element.parentNode || layerParent;
          element.nextSibling
            ? directParent.insertBefore(div, element.nextSibling)
            : directParent.appendChild(div);
          return;
        } catch {
          // Fallback to regular sibling insertion below.
        }
      }

      const flexRowParent = getMultiChildFlexRowParent(element);
      const insertAfterWholeRow = !!(flexRowParent?.parentNode);
      applyParagraphSiblingLayout(div, element, insertAfterWholeRow);

      try {
        if (insertAfterWholeRow) {
          const outer = flexRowParent.parentNode;
          if (outer) {
            flexRowParent.nextSibling
              ? outer.insertBefore(div, flexRowParent.nextSibling)
              : outer.appendChild(div);
          }
        } else {
          const parent = element.parentNode || element.closest('p, div, section, article') || document.body;
          element.nextSibling ? parent.insertBefore(div, element.nextSibling) : parent.appendChild(div);
        }
      } catch {
        element.textContent = translation;
      }
    } else {
      if (!element.hasAttribute('data-weblang-original')) {
        element.setAttribute('data-weblang-original', element.textContent);
      }
      replaceTextPreservingStructure(element, translation);
    }
  }

  function replaceTextPreservingStructure(element, translation) {
    const links = element.querySelectorAll('a[href]');
    if (links.length > 0) {
      links.forEach((link) => {
        const originalHref = link.href;
        const originalTarget = link.target;
        const originalRel = link.rel;
        const originalClass = link.className;

        link.textContent = translation;
        link.href = originalHref;
        if (originalTarget) link.target = originalTarget;
        if (originalRel) link.rel = originalRel;
        if (originalClass) link.className = originalClass;
      });
    } else {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, {
        acceptNode: (node) =>
          node.nodeValue?.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT,
      });

      const textNodes = [];
      let node;
      while ((node = walker.nextNode())) {
        textNodes.push(node);
      }

      if (textNodes.length === 1) {
        textNodes[0].nodeValue = translation;
      } else if (textNodes.length > 1) {
        const words = translation.split(' ');
        const wordsPerNode = Math.ceil(words.length / textNodes.length);

        textNodes.forEach((textNode, index) => {
          const startIdx = index * wordsPerNode;
          const endIdx = Math.min(startIdx + wordsPerNode, words.length);
          textNode.nodeValue = words.slice(startIdx, endIdx).join(' ') + (endIdx < words.length ? ' ' : '');
        });
      } else {
        element.textContent = translation;
      }
    }
  }

  function showProgress(current, total, message = 'Translating') {
    if (progressElement) {
      progressElement.remove();
      progressElement = null;
    }
    if (current >= total || !message) return;
  }

  function showNotification(message, type = 'info') {
    const bgColor = getNotificationColor(type);
    const el = document.createElement('div');
    el.style.cssText = `position:fixed;bottom:20px;right:20px;background:${bgColor};color:#fff;padding:12px 20px;border-radius:8px;z-index:2147483647;font-size:13px;box-shadow:0 4px 12px rgba(0,0,0,0.15);opacity:0;transform:translateY(8px);transition:opacity 0.18s ease,transform 0.18s ease;`;
    el.textContent = message;
    document.body.appendChild(el);

    requestAnimationFrame(() => {
      el.style.opacity = '1';
      el.style.transform = 'translateY(0)';
    });

    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(8px)';
      setTimeout(() => el.remove(), 200);
    }, 3000);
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
