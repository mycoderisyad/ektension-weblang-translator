// DOM traversal helpers that also descend into open shadow roots.

import { isSkippedElement, isTranslatableText } from './filters.js';

export function walkOpenRoots(startRoot, visitRoot) {
  if (!startRoot) return;

  const stack = [startRoot];
  const visitedRoots = new Set();

  while (stack.length > 0) {
    const root = stack.pop();
    if (!root || visitedRoots.has(root)) continue;

    visitedRoots.add(root);
    visitRoot(root);

    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    let current = walker.currentNode;
    while (current) {
      if (current.nodeType === 1 && current.shadowRoot) {
        stack.push(current.shadowRoot);
      }
      current = walker.nextNode();
    }
  }
}

/**
 * Collects text nodes with translatable text below `root`, rejecting skipped
 * subtrees as a whole (code, svg, translate="no", our own UI…).
 * @param {Node} root
 * @param {(node: Text) => boolean} [acceptText] extra per-node filter
 */
export function collectTextNodes(root, acceptText = () => true) {
  const nodes = [];
  const filter = {
    acceptNode(node) {
      if (node.nodeType === 1) {
        return isSkippedElement(node) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
      }
      return isTranslatableText(node.data) && acceptText(node)
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_SKIP;
    },
  };

  walkOpenRoots(root, (scope) => {
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, filter);
    let node = walker.nextNode();
    while (node) {
      if (node.nodeType === 3) nodes.push(node);
      node = walker.nextNode();
    }
  });
  return nodes;
}
