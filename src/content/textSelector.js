// Text selection and DOM collection utilities.

export const TextSelector = (() => {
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
  ]);
  const GENERIC_PARAGRAPH_TAGS = new Set([
    'DIV',
    'SECTION',
    'ARTICLE',
    'MAIN',
    'ASIDE',
    'BUTTON',
    'LABEL',
  ]);

  const RX_LETTER = /\p{L}/u;

  const nodesAll = new Set();
  const nodesInViewport = new Set();
  const originalTexts = new WeakMap();
  const parentTextNodes = new WeakMap();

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

  function isValidForTranslation(element) {
    if (!element) {
      return false;
    }

    if (SKIP_TAGS.includes(element.tagName)) {
      return false;
    }

    if (
      element.hasAttribute?.('data-weblang-processed') ||
      element.classList?.contains('weblang-translation') ||
      element.classList?.contains('weblang-tooltip') ||
      element.classList?.contains('weblang-quick-popup')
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

    return RX_LETTER.test(trimmed);
  }

  function isTranslatableNode(node) {
    if (node instanceof Text) {
      const parent = node.parentElement;
      return !!parent && isValidForTranslation(parent) && isTranslatableText(node.textContent || '');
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

    walkOpenRoots(rootElem, (root) => {
      const walker = document.createTreeWalker(
        root,
        NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
        {
          acceptNode: (node) => {
            if (node instanceof Text) {
              const parent = node.parentElement;
              if (!parent || !isValidForTranslation(parent)) {
                return NodeFilter.FILTER_REJECT;
              }

              return isTranslatableText(node.textContent || '')
                ? NodeFilter.FILTER_ACCEPT
                : NodeFilter.FILTER_REJECT;
            }

            if (node instanceof Element) {
              if (SKIP_TAGS.includes(node.tagName) || !isValidForTranslation(node)) {
                return NodeFilter.FILTER_REJECT;
              }
            }

            return NodeFilter.FILTER_SKIP;
          },
        }
      );

      let current = walker.currentNode;
      while (current) {
        if (current instanceof Text) {
          nodes.add(current);
        }
        current = walker.nextNode();
      }
    });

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

  function isNearViewport(element, options = {}) {
    if (!element?.isConnected || !isElementVisible(element)) {
      return false;
    }

    const rect = element.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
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

    function isParagraphLeafCandidate(element) {
      if (!(element instanceof Element) || !isValidForTranslation(element)) {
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

      if (element.querySelector?.('.weblang-translation, [data-weblang-processed]')) {
        return false;
      }

      const text = element.textContent || '';
      if (!isTranslatableText(text)) {
        return false;
      }

      if (PARAGRAPH_TAGS.has(element.tagName)) {
        return true;
      }

      if (!GENERIC_PARAGRAPH_TAGS.has(element.tagName)) {
        return false;
      }

      const style = window.getComputedStyle(element);
      if (style.display === 'inline' || style.display === 'contents') {
        return false;
      }

      for (const child of Array.from(element.children)) {
        if (!isValidForTranslation(child)) {
          continue;
        }

        const childText = child.textContent || '';
        if (!isTranslatableText(childText)) {
          continue;
        }

        const childStyle = window.getComputedStyle(child);
        const childIsBlockLike =
          PARAGRAPH_TAGS.has(child.tagName) ||
          GENERIC_PARAGRAPH_TAGS.has(child.tagName) ||
          !['inline', 'contents'].includes(childStyle.display);

        if (childIsBlockLike) {
          return false;
        }
      }

      return true;
    }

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
    collectNodes,
    collectAndImport,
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
