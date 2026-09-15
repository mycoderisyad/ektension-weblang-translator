// Text selection and DOM collection utilities.

import * as SiteAdapters from './siteAdapters/index.js';

export const TextSelector = (() => {
  // ============================================================
  // CONFIGURATION
  // ============================================================
  
  const SKIP_TAGS = [
    'SCRIPT',
    'STYLE',
    'NOSCRIPT',
    'CODE',
    'PRE',
    'TEXTAREA',
    'INPUT',
    'SELECT',
    'SVG',
    'CANVAS',
    'VIDEO',
    'AUDIO',
    'IFRAME',
  ];

  const CODE_SELECTORS = [
    '.highlight',
    '.code-block',
    '.prettyprint',
    '.syntax',
    '[class*="language-"]',
    '[class*="lang-"]',
    '[class*="hljs"]',
    '.cm-editor',
    '.CodeMirror',
  ];
  
  const PARAGRAPH_TAGS = new Set([
    'P',
    'H1',
    'H2',
    'H3',
    'H4',
    'H5',
    'H6',
    'LI',
    'TD',
    'TH',
    'BLOCKQUOTE',
    'FIGCAPTION',
    'SUMMARY',
    'DT',
    'DD',
    'CAPTION',
    'CITE',
  ]);
  
  const GENERIC_PARAGRAPH_TAGS = new Set([
    'DIV',
    'SECTION',
    'ARTICLE',
    'MAIN',
    'ASIDE',
    'BUTTON',
    'LABEL',
    'SPAN',
  ]);

  // ============================================================
  // STATE
  // ============================================================

  const RX_LETTER = /\p{L}/u;

  const nodesAll = new Set();
  const nodesInViewport = new Set();
  const originalTexts = new WeakMap();
  const parentTextNodes = new WeakMap();
  // Text nodes whose content has already been replaced with a translation.
  // Tracked per node so that untranslated siblings inside an element that is
  // already marked `data-weblang-processed` remain eligible.
  let translatedTextNodes = new WeakSet();

  let intersectionObserver = null;
  let mutationObserver = null;
  let onNewNodesCallback = null;
  let onViewportNodesCallback = null;
  let observedViewportElements = new WeakSet();
  let observedMutationRoots = new WeakSet();

  function isElementVisible(element) {
    if (!element || !element.getBoundingClientRect) {
      return false;
    }

    const style = window.getComputedStyle(element);
    if (
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      style.opacity === '0'
    ) {
      return false;
    }

    return true;
  }

  /**
   * @param {Element} element
   * @param {{ignoreProcessedMarker?: boolean}} [options]
   *   `ignoreProcessedMarker` keeps an element eligible even when it already
   *   carries `data-weblang-processed`. Per-node translation state is tracked
   *   separately, so the marker alone must not lock out text that was added to
   *   the element after its first pass.
   */
  function isValidForTranslation(element, options = {}) {
    if (!element) {
      return false;
    }

    if (SKIP_TAGS.includes(element.tagName)) {
      return false;
    }

    if (!options.ignoreProcessedMarker && element.hasAttribute?.('data-weblang-processed')) {
      return false;
    }

    if (
      element.classList?.contains('weblang-translation') ||
      element.classList?.contains('weblang-tooltip') ||
      element.classList?.contains('weblang-quick-popup') ||
      element.classList?.contains('weblang-qt-trigger')
    ) {
      return false;
    }

    for (const selector of CODE_SELECTORS) {
      try {
        if (element.closest?.(selector)) {
          return false;
        }
      } catch {
        // Ignore selector issues from host pages.
      }
    }

    return true;
  }

  /**
   * Reject stylesheet-like strings (injected widgets, zoid, style blocks rendered as text).
   * Keeps normal prose that only mentions a CSS keyword.
   */
  function isLikelyCssOrStylesheetLikeText(text) {
    const t = text.trim();
    if (t.length < 60) {
      return false;
    }

    if (/zoid-[a-z0-9_-]+/i.test(t) && (/[{};]/.test(t) || /:\s*[^;\n]+;/.test(t))) {
      return true;
    }

    const openB = (t.match(/\{/g) || []).length;
    const closeB = (t.match(/\}/g) || []).length;
    const semis = (t.match(/;/g) || []).length;
    if (openB >= 2 && closeB >= 2 && semis >= 4) {
      return true;
    }
    if (openB >= 1 && closeB >= 1 && semis >= 5 && /[.#][a-zA-Z0-9_-]+\s*\{/.test(t)) {
      return true;
    }
    const propLike = (t.match(/[a-zA-Z][a-zA-Z0-9-]*\s*:/g) || []).length;
    if (semis >= 10 && propLike >= 8) {
      return true;
    }
    if (/@(media|keyframes|import|supports|charset)\b/i.test(t) && openB >= 1) {
      return true;
    }
    return false;
  }

  function isTranslatableText(text) {
    if (!text || typeof text !== 'string') {
      return false;
    }

    const trimmed = text.trim();
    if (trimmed.length < 2) {
      return false;
    }

    if (/^[\d\s\-_=.,:;!?/()[\]{}'"@#$%^&*<>|\\~`+]*$/.test(trimmed)) {
      return false;
    }

    if (/^(https?:\/\/|www\.|mailto:)/i.test(trimmed)) {
      return false;
    }

    if (/^\w+\.(js|css|html|php|json|xml)$/i.test(trimmed)) {
      return false;
    }

    if (isLikelyCssOrStylesheetLikeText(trimmed)) {
      return false;
    }

    return RX_LETTER.test(trimmed);
  }

  function markNodeTranslated(node) {
    if (node instanceof Text) {
      translatedTextNodes.add(node);
    }
  }

  function isNodeTranslated(node) {
    return node instanceof Text && translatedTextNodes.has(node);
  }

  function isTranslatableNode(node) {
    if (node instanceof Text) {
      if (translatedTextNodes.has(node)) {
        return false;
      }

      const parent = node.parentElement;
      return (
        !!parent &&
        isValidForTranslation(parent, { ignoreProcessedMarker: true }) &&
        isTranslatableText(node.textContent || '')
      );
    }

    if (node instanceof HTMLImageElement || node instanceof HTMLAreaElement) {
      return Boolean(node.alt && RX_LETTER.test(node.alt));
    }

    if (node instanceof HTMLInputElement) {
      if (['submit', 'reset', 'button'].includes(node.type)) {
        return Boolean(node.value && RX_LETTER.test(node.value));
      }

      return Boolean(node.placeholder && RX_LETTER.test(node.placeholder));
    }

    return false;
  }

  /**
   * True when the subtree still holds at least one text node that has not been
   * translated yet. Used instead of the `data-weblang-processed` marker so
   * partially translated blocks can be picked up again.
   */
  function hasUntranslatedText(element) {
    if (!(element instanceof Element)) {
      return false;
    }

    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, null);
    let node = walker.nextNode();
    while (node) {
      if (isTranslatableNode(node)) {
        return true;
      }
      node = walker.nextNode();
    }
    return false;
  }

  function getNodeContainer(node) {
    if (node instanceof Text) {
      return node.parentElement;
    }

    if (node instanceof Element) {
      return node;
    }

    return null;
  }

  function walkOpenRoots(startRoot, visitRoot) {
    if (!startRoot) {
      return;
    }

    const stack = [startRoot];
    const visitedRoots = new Set();

    while (stack.length > 0) {
      const root = stack.pop();
      if (!root || visitedRoots.has(root)) {
        continue;
      }

      visitedRoots.add(root);
      visitRoot(root);

      const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
      let current = walker.currentNode;
      while (current) {
        if (current instanceof Element && current.shadowRoot) {
          stack.push(current.shadowRoot);
        }
        current = walker.nextNode();
      }
    }
  }

  function collectNodes(rootElem = document.body) {
    const nodes = new Set();

    // Use site adapter to get the best content root
    let targetRoot = rootElem;
    if (rootElem === document.body) {
      targetRoot = SiteAdapters.getContentRoot(rootElem);
    }

    const createNodeFilter = () => ({
      acceptNode: (node) => {
        if (node instanceof Text) {
          const parent = node.parentElement;
          if (!parent || !isValidForTranslation(parent, { ignoreProcessedMarker: true })) {
            return NodeFilter.FILTER_REJECT;
          }
          // Check site-specific skip rules
          if (SiteAdapters.shouldSkipElement(parent)) {
            return NodeFilter.FILTER_REJECT;
          }
          return isTranslatableNode(node)
            ? NodeFilter.FILTER_ACCEPT
            : NodeFilter.FILTER_REJECT;
        }

        if (node instanceof Element) {
          if (
            SKIP_TAGS.includes(node.tagName) ||
            !isValidForTranslation(node, { ignoreProcessedMarker: true })
          ) {
            return NodeFilter.FILTER_REJECT;
          }
          // Check site-specific skip rules
          if (SiteAdapters.shouldSkipElement(node)) {
            return NodeFilter.FILTER_REJECT;
          }
        }

        return NodeFilter.FILTER_SKIP;
      },
    });

    walkOpenRoots(targetRoot, (root) => {
      const walker = document.createTreeWalker(
        root,
        NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
        createNodeFilter()
      );

      let current = walker.currentNode;
      while (current) {
        if (current instanceof Text) {
          nodes.add(current);
        }
        current = walker.nextNode();
      }
    });

    // If targeted root found no nodes, try the full body as fallback
    if (nodes.size === 0 && targetRoot !== rootElem) {
      walkOpenRoots(rootElem, (root) => {
        const walker = document.createTreeWalker(
          root,
          NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
          createNodeFilter()
        );

        let current = walker.currentNode;
        while (current) {
          if (current instanceof Text) {
            nodes.add(current);
          }
          current = walker.nextNode();
        }
      });
    }

    return Array.from(nodes);
  }

  function importNode(node) {
    if (!(node instanceof Text) || nodesAll.has(node)) {
      return false;
    }

    nodesAll.add(node);
    originalTexts.set(node, {
      trimmed: node.textContent?.trim() || '',
      raw: node.textContent || '',
    });

    const parent = node.parentElement;
    if (parent) {
      const children = parentTextNodes.get(parent) || new Set();
      children.add(node);
      parentTextNodes.set(parent, children);
    }

    return true;
  }

  function collectAndImport(rootElem = document.body) {
    const nodes = collectNodes(rootElem);
    nodes.forEach((node) => {
      importNode(node);
    });
    return nodes;
  }

  /**
   * Full-page mode: placeholders and aria-label are not Text nodes; translate them separately.
   */
  function collectTranslatableAttributeJobs(rootElem = document.body) {
    const jobs = [];
    const seen = new Set();

    let targetRoot = rootElem;
    if (rootElem === document.body) {
      targetRoot = SiteAdapters.getContentRoot(rootElem);
    }

    function consider(el, attrName, value) {
      const trimmed = (value || '').trim();
      if (!trimmed || !isTranslatableText(trimmed)) {
        return;
      }
      if (!isValidForTranslation(el) || SiteAdapters.shouldSkipElement(el)) {
        return;
      }
      if (!isElementVisible(el)) {
        return;
      }
      const dedupeKey = `${attrName}\0${el}`;
      if (seen.has(dedupeKey)) {
        return;
      }
      seen.add(dedupeKey);
      jobs.push({ element: el, attributeName: attrName, text: trimmed });
    }

    function scanRoot(root) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
      let current = walker.currentNode;
      while (current) {
        if (current instanceof Element) {
          if (isValidForTranslation(current) && !SiteAdapters.shouldSkipElement(current)) {
            if (current.hasAttribute('placeholder')) {
              consider(current, 'placeholder', current.getAttribute('placeholder'));
            }
            const aria = current.getAttribute('aria-label');
            if (
              aria &&
              (current.tagName === 'BUTTON' ||
                current.tagName === 'A' ||
                current.getAttribute('role') === 'button' ||
                current.tagName === 'INPUT')
            ) {
              consider(current, 'aria-label', aria);
            }
          }
        }
        current = walker.nextNode();
      }
    }

    walkOpenRoots(targetRoot, scanRoot);

    if (jobs.length === 0 && targetRoot !== rootElem) {
      walkOpenRoots(rootElem, scanRoot);
    }

    return jobs;
  }

  function isNearViewport(element, options = {}) {
    if (!element?.isConnected || !isElementVisible(element)) {
      return false;
    }

    const rect = element.getBoundingClientRect();
    // Allow elements with zero dimensions if they're connected and visible
    // This helps with Wikipedia's lazy-loaded content
    if (rect.width === 0 && rect.height === 0) {
      // Check if any parent has dimensions (element might be inside a visible container)
      let parent = element.parentElement;
      while (parent && parent !== document.body) {
        const parentRect = parent.getBoundingClientRect();
        if (parentRect.width > 0 && parentRect.height > 0) {
          // Parent is visible, use parent's position
          return parentRect.bottom >= -options.bufferTopPx && 
                 parentRect.top <= window.innerHeight + (options.bufferBottomPx ?? 
                   Math.round(window.innerHeight * (options.bufferBottomRatio ?? 0.75)));
        }
        parent = parent.parentElement;
      }
      return false;
    }

    const bufferTopPx = options.bufferTopPx ?? 120;
    const bufferBottomPx =
      options.bufferBottomPx ??
      Math.round(window.innerHeight * (options.bufferBottomRatio ?? 0.75));

    return rect.bottom >= -bufferTopPx && rect.top <= window.innerHeight + bufferBottomPx;
  }

  function addViewportNodes(nodes) {
    const newlyVisibleNodes = [];

    for (const node of nodes) {
      if (!(node instanceof Text) || nodesInViewport.has(node)) {
        continue;
      }

      nodesInViewport.add(node);
      newlyVisibleNodes.push(node);
    }

    if (newlyVisibleNodes.length > 0) {
      onViewportNodesCallback?.(newlyVisibleNodes);
    }
  }

  function collectViewportReadyNodes(nodes, options = {}) {
    const readyNodes = [];

    for (const node of nodes) {
      if (!(node instanceof Text)) {
        continue;
      }

      const container = getNodeContainer(node);
      if (container && isNearViewport(container, options)) {
        readyNodes.push(node);
      }
    }

    addViewportNodes(readyNodes);
    return readyNodes;
  }

  function observeViewportTarget(target) {
    if (!intersectionObserver || !target || observedViewportElements.has(target)) {
      return;
    }

    observedViewportElements.add(target);
    intersectionObserver.observe(target);
  }

  function startViewportObserver(nodes, options = {}) {
    if (intersectionObserver) {
      intersectionObserver.disconnect();
    }

    observedViewportElements = new WeakSet();

    const bufferTopPx = options.bufferTopPx ?? 120;
    const bufferBottomPx =
      options.bufferBottomPx ??
      Math.round(window.innerHeight * (options.bufferBottomRatio ?? 0.75));

    intersectionObserver = new IntersectionObserver(
      (entries) => {
        const readyNodes = [];

        for (const entry of entries) {
          if (!entry.isIntersecting) {
            continue;
          }

          const target = entry.target;

          if (isTranslatableNode(target)) {
            readyNodes.push(target);
          } else {
            const textNodes = parentTextNodes.get(target);
            if (textNodes) {
              readyNodes.push(...textNodes);
            }
          }

          intersectionObserver.unobserve(target);
        }

        addViewportNodes(readyNodes);
      },
      {
        rootMargin: `${bufferTopPx}px 0px ${bufferBottomPx}px 0px`,
        threshold: 0,
      }
    );

    nodes.forEach((node) => {
      const container = getNodeContainer(node);
      if (container) {
        observeViewportTarget(container);
      }
    });

    return () => {
      if (intersectionObserver) {
        intersectionObserver.disconnect();
        intersectionObserver = null;
      }
    };
  }

  function observeMutationRoot(root) {
    if (!mutationObserver || !root || observedMutationRoots.has(root)) {
      return;
    }

    observedMutationRoots.add(root);
    mutationObserver.observe(root, {
      subtree: true,
      childList: true,
      characterData: false,
    });
  }

  function startMutationObserver(rootElem = document.body) {
    if (mutationObserver) {
      mutationObserver.disconnect();
    }

    observedMutationRoots = new WeakSet();

    mutationObserver = new MutationObserver((mutations) => {
      const freshNodes = [];

      for (const mutation of mutations) {
        mutation.addedNodes.forEach((node) => {
          if (node instanceof Text) {
            if (!isTranslatableNode(node)) {
              return;
            }

            freshNodes.push(node);
            return;
          }

          if (!(node instanceof Element)) {
            return;
          }

          if (node.hasAttribute?.('data-weblang-processed')) {
            return;
          }

          if (node.shadowRoot) {
            observeMutationRoot(node.shadowRoot);
          }

          freshNodes.push(...collectNodes(node));
        });
      }

      if (freshNodes.length === 0) {
        return;
      }

      const importedNodes = freshNodes.filter((node) => importNode(node));
      if (importedNodes.length === 0) {
        return;
      }

      importedNodes.forEach((node) => {
        const container = getNodeContainer(node);
        if (container) {
          observeViewportTarget(container);
        }
      });

      onNewNodesCallback?.(importedNodes);
    });

    walkOpenRoots(rootElem, (root) => {
      observeMutationRoot(root);
    });

    return () => {
      if (mutationObserver) {
        mutationObserver.disconnect();
        mutationObserver = null;
      }
    };
  }

  function getVisibleTextNodes(container = document.body) {
    return collectNodes(container);
  }

  function getVisibleParagraphs(container = document.body) {
    const elements = [];
    const seen = new Set();

    // Detect Wikipedia-like sites that need special handling
    const isWikipediaLike = !!document.querySelector('.mw-parser-output, .mw-body, #mw-content-text');

    const FLEX_MENU_GENERIC_TAGS = new Set(['DIV', 'SPAN', 'BUTTON']);
    const FLEX_MENU_MAX_TEXT_LEN = 100;
    const LIST_PARENT_TAGS = new Set(['UL', 'OL']);

    function shouldSkipParagraphHost(element) {
      if (!element?.closest) {
        return false;
      }
      if (SiteAdapters.shouldSkipElement(element)) {
        return true;
      }
      if (element.closest('nav, [role="navigation"]')) {
        return true;
      }
      if (element.closest('[role="banner"]')) {
        return true;
      }
      const headerEl = element.closest('header');
      if (
        headerEl &&
        !headerEl.closest('article') &&
        headerEl.querySelector('nav, [role="navigation"]')
      ) {
        return true;
      }
      const footerEl = element.closest('footer');
      if (footerEl && !footerEl.closest('article')) {
        return true;
      }
      if (element.closest('[role="contentinfo"], #footer')) {
        return true;
      }
      if (element.closest('form')) {
        return true;
      }
      if (element.closest('[role="dialog"], [role="alertdialog"]')) {
        return true;
      }
      let current = element;
      for (let depth = 0; current && depth < 8; depth++, current = current.parentElement) {
        const position = window.getComputedStyle(current).position;
        if (position === 'fixed' || position === 'sticky') return true;
      }
      return false;
    }

    function isListItemInHorizontalFlexMenu(element) {
      if (element.tagName !== 'LI') {
        return false;
      }
      const parent = element.parentElement;
      if (!parent || !LIST_PARENT_TAGS.has(parent.tagName)) {
        return false;
      }
      const ps = window.getComputedStyle(parent);
      if (ps.display !== 'flex' && ps.display !== 'inline-flex') {
        return false;
      }
      const dir = ps.flexDirection;
      if (dir !== 'row' && dir !== 'row-reverse') {
        return false;
      }
      const visibleLis = Array.from(parent.children).filter(
        (c) => c.tagName === 'LI' && isElementVisible(c)
      );
      return visibleLis.length >= 3;
    }

    function isLikelyHorizontalFlexMenuItem(element) {
      if (!FLEX_MENU_GENERIC_TAGS.has(element.tagName)) {
        return false;
      }
      const parent = element.parentElement;
      if (!parent) {
        return false;
      }
      const ps = window.getComputedStyle(parent);
      if (ps.display !== 'flex' && ps.display !== 'inline-flex') {
        return false;
      }
      const dir = ps.flexDirection;
      if (dir !== 'row' && dir !== 'row-reverse') {
        return false;
      }
      const visibleSiblings = Array.from(parent.children).filter((c) => isElementVisible(c));
      if (visibleSiblings.length < 3) {
        return false;
      }
      const trimmed = (element.textContent || '').trim();
      return trimmed.length <= FLEX_MENU_MAX_TEXT_LEN;
    }

    function isParagraphLeafCandidate(element) {
      if (
        !(element instanceof Element) ||
        !isValidForTranslation(element, { ignoreProcessedMarker: true })
      ) {
        return false;
      }

      if (element.closest('.weblang-translation')) {
        return false;
      }

      if (!isElementVisible(element)) {
        return false;
      }

      if (element.nextElementSibling?.classList?.contains('weblang-translation')) {
        return false;
      }

      if (element.querySelector?.('.weblang-translation')) {
        return false;
      }

      const text = element.textContent || '';
      if (!isTranslatableText(text)) {
        return false;
      }

      // Skip blocks whose text is already fully translated instead of relying on
      // the `data-weblang-processed` marker, which would also lock out content
      // injected into the block after its first pass.
      if (!hasUntranslatedText(element)) {
        return false;
      }

      if (shouldSkipParagraphHost(element)) {
        return false;
      }

      // For Wikipedia and similar sites, be more lenient with paragraph detection
      if (isWikipediaLike) {
        // Accept standard paragraph tags immediately
        if (PARAGRAPH_TAGS.has(element.tagName)) {
          if (element.tagName === 'LI' && isListItemInHorizontalFlexMenu(element)) {
            return false;
          }
          return true;
        }
        
        // For Wikipedia, check if element is inside the main content area
        const isInContent = element.closest('.mw-parser-output, .mw-body-content, #mw-content-text, #bodyContent');
        if (isInContent && element.tagName === 'DIV') {
          // Check if this div has substantial text content
          const directTextLength = Array.from(element.childNodes)
            .filter(n => n.nodeType === Node.TEXT_NODE)
            .reduce((sum, n) => sum + (n.textContent?.trim().length || 0), 0);
          
          if (directTextLength > 20) {
            return true;
          }
        }
      }

      if (PARAGRAPH_TAGS.has(element.tagName)) {
        if (element.tagName === 'LI' && isListItemInHorizontalFlexMenu(element)) {
          return false;
        }
        return true;
      }

      if (!GENERIC_PARAGRAPH_TAGS.has(element.tagName)) {
        return false;
      }

      const style = window.getComputedStyle(element);
      if (style.display === 'inline' || style.display === 'contents') {
        return false;
      }

      if (isLikelyHorizontalFlexMenuItem(element)) {
        return false;
      }

      // More lenient child checking - only reject if child is a known block container
      for (const child of Array.from(element.children)) {
        if (!isValidForTranslation(child, { ignoreProcessedMarker: true })) {
          continue;
        }

        const childText = child.textContent || '';
        if (!isTranslatableText(childText)) {
          continue;
        }

        // Only reject if child is definitely a block-level paragraph container
        if (PARAGRAPH_TAGS.has(child.tagName) && child.tagName !== 'SPAN') {
          return false;
        }
        
        // Check computed style for block-level display
        const childStyle = window.getComputedStyle(child);
        const isBlock = ['block', 'flex', 'grid', 'table'].includes(childStyle.display);
        
        if (isBlock && GENERIC_PARAGRAPH_TAGS.has(child.tagName) && child.tagName !== 'SPAN') {
          return false;
        }
      }

      return true;
    }

    // Prefer main article content: Wikipedia container, else <main>, else full container
    let targetContainer = container;
    if (container === document.body) {
      const wikiContent = document.querySelector('.mw-parser-output, #mw-content-text, .mw-body-content');
      if (wikiContent) {
        targetContainer = wikiContent;
      } else {
        const mainEl = document.querySelector('main[role="main"], main');
        if (mainEl) {
          targetContainer = mainEl;
        }
      }
    }

    walkOpenRoots(targetContainer, (root) => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
      let current = walker.currentNode;

      while (current) {
        if (
          current instanceof Element &&
          !seen.has(current) &&
          isParagraphLeafCandidate(current)
        ) {
          seen.add(current);
          elements.push(current);
        }

        current = walker.nextNode();
      }
    });

    // If targeted container found nothing, fall back to full container
    if (elements.length === 0 && targetContainer !== container) {
      walkOpenRoots(container, (root) => {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
        let current = walker.currentNode;

        while (current) {
          if (
            current instanceof Element &&
            !seen.has(current) &&
            isParagraphLeafCandidate(current)
          ) {
            seen.add(current);
            elements.push(current);
          }

          current = walker.nextNode();
        }
      });
    }

    return elements;
  }

  function markAsProcessed(element, originalText = null) {
    if (!element?.setAttribute) {
      return;
    }

    element.setAttribute('data-weblang-processed', 'true');
    if (originalText) {
      element.setAttribute('data-weblang-original', originalText);
    }
  }

  function stopAllObservers() {
    if (intersectionObserver) {
      intersectionObserver.disconnect();
      intersectionObserver = null;
    }

    if (mutationObserver) {
      mutationObserver.disconnect();
      mutationObserver = null;
    }

    observedViewportElements = new WeakSet();
    observedMutationRoots = new WeakSet();
    onNewNodesCallback = null;
    onViewportNodesCallback = null;
  }

  function clearAll() {
    stopAllObservers();
    nodesAll.clear();
    nodesInViewport.clear();
    // A WeakSet cannot be emptied in place; swap it so restored pages can be
    // translated again.
    translatedTextNodes = new WeakSet();
  }

  function setOnNewNodes(callback) {
    onNewNodesCallback = callback;
  }

  function setOnViewportNodes(callback) {
    onViewportNodesCallback = callback;
  }

  return {
    isElementVisible,
    isValidForTranslation,
    isTranslatableText,
    isTranslatableNode,
    hasUntranslatedText,
    markNodeTranslated,
    isNodeTranslated,
    collectNodes,
    collectAndImport,
    collectTranslatableAttributeJobs,
    collectViewportReadyNodes,
    getVisibleTextNodes,
    getVisibleParagraphs,
    nodesAll,
    nodesInViewport,
    originalTexts,
    parentTextNodes,
    importNode,
    startViewportObserver,
    startMutationObserver,
    stopAllObservers,
    setOnNewNodes,
    setOnViewportNodes,
    markAsProcessed,
    clearAll,
  };
})();
