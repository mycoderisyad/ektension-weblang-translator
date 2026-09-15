export function t(key, fallback = '', substitutions) {
  try {
    return chrome.i18n.getMessage(key, substitutions) || fallback || key;
  } catch {
    return fallback || key;
  }
}

export function localizeDocument(root = document) {
  root.querySelectorAll('[data-i18n]').forEach((element) => {
    const value = t(element.dataset.i18n, element.textContent.trim());
    if (value) element.textContent = value;
  });
  root.querySelectorAll('[data-i18n-placeholder]').forEach((element) => {
    element.setAttribute('placeholder', t(element.dataset.i18nPlaceholder, element.getAttribute('placeholder') || ''));
  });
  root.querySelectorAll('[data-i18n-aria-label]').forEach((element) => {
    element.setAttribute('aria-label', t(element.dataset.i18nAriaLabel, element.getAttribute('aria-label') || ''));
  });

  const knownText = {
    Paragraph: 'paragraph',
    'Full Page': 'fullPage',
    Default: 'defaultLabel',
    Translate: 'translatePage',
    Restore: 'restoreOriginal',
    'Quick translate': 'quickTranslate',
    'Show original text on hover': 'showOriginalHover',
    'Auto translate from history': 'autoHistory',
    'Translation Color': 'translationColor',
    'Highlight Color': 'highlightColor',
    'Translation History': 'history',
    'No translations recorded yet.': 'historyEmpty',
    'Clear History': 'clearHistory',
    Back: 'back',
    'Translation Experience': 'translationExperience',
    'API Keys and AI': 'apiKeysAndAi',
    'Translation APIs': 'translationApis',
    'Translation Engine': 'translationEngine',
    'Translation Provider Priority': 'providerPriority',
    'AI Provider': 'aiProvider',
    'Default Languages': 'defaultLanguages',
    'Home Panel': 'homePanel',
    'Save Settings': 'saveSettings',
    'Test AI connection': 'testAiConnection',
    'Test LibreTranslate': 'testLibreTranslate',
    'Enable LibreTranslate': 'enableLibreTranslate',
  };
  const walker = document.createTreeWalker(root.body || root, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    const value = node.nodeValue || '';
    const trimmed = value.trim();
    const key = knownText[trimmed];
    if (key && !node.parentElement?.closest('script, style')) {
      node.nodeValue = value.replace(trimmed, t(key, trimmed));
    }
    node = walker.nextNode();
  }
}
