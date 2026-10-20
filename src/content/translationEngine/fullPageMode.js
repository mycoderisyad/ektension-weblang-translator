// Full-page mode: every text node is translated in place, viewport first,
// then the rest of the page in the background. New content keeps being
// translated until the session is stopped.

import { collectTextNodes } from '../dom/walk.js';
import { isOwnUiElement, isWithinSkipped } from '../dom/filters.js';
import { isCreatedNode, isTranslatedNode, pruneDetachedNodes, sourceOf, touchedCount } from '../dom/textRegistry.js';
import { getContentRoot } from '../siteAdapters/index.js';
import { applyNodeTranslation, markTranslatedElement } from './applyText.js';
import { applyAttributeTranslation, collectAttributeJobs } from './attributeJobs.js';
import { createTranslationQueue } from './scheduler.js';
import { isLive, recordTranslation } from './session.js';
import { RETRY_DELAYS_MS } from './paragraphMode.js';

const BUFFER_TOP_PX = 120;
const BUFFER_BOTTOM_RATIO = 0.85;
const PREFETCH_DELAY_MS = 1500;
const MUTATION_DEBOUNCE_MS = 180;

/**
 * @param {object} session see session.js
 * @param {{ request?: Function, retryDelays?: number[], prefetchDelayMs?: number }} [options] test hooks
 */
export function createFullPageMode(session, {
  request,
  retryDelays = RETRY_DELAYS_MS,
  prefetchDelayMs = PREFETCH_DELAY_MS,
} = {}) {
  const nodeStates = new WeakMap(); // Text -> { status, attempts }
  const nodesByParent = new WeakMap(); // Element -> Set<Text>
  const pendingNodes = new Set(); // registered but not queued yet, for the prefetch pass
  const timers = new Set();
  const data = session.data;
  let intersectionObserver = null;
  let mutationObserver = null;
  let mutationBuffer = [];
  let mutationTimer = null;

  const queue = createTranslationQueue(session, { onResult, request });

  function settle(status, message) {
    data.progress.current++;
    const { current, total } = data.progress;
    session.reportProgress(current >= total ? 'Translation active. Scroll to continue or press Stop.' : message);
    return status;
  }

  // ── Registration ────────────────────────────────────────────────

  function register(nodes) {
    let added = 0;
    for (const node of nodes) {
      const state = nodeStates.get(node);
      if (state && state.status !== 'done' && state.status !== 'failed') continue;
      nodeStates.set(node, { status: 'pending', attempts: state?.attempts || 0 });
      pendingNodes.add(node);
      const parent = node.parentElement;
      if (parent) {
        let set = nodesByParent.get(parent);
        if (!set) {
          set = new Set();
          nodesByParent.set(parent, set);
        }
        set.add(node);
        intersectionObserver.observe(parent);
      }
      data.progress.total++;
      added++;
    }
    return added;
  }

  function collect(root) {
    if (!root?.isConnected || isWithinSkipped(root)) return [];
    return collectTextNodes(root, (node) => !isTranslatedNode(node) && !isCreatedNode(node));
  }

  function enqueueNode(node, priority) {
    const state = nodeStates.get(node);
    if (!state || state.status !== 'pending' || !node.isConnected) return;
    state.status = 'queued';
    pendingNodes.delete(node);
    queue.enqueue({ kind: 'node', node, text: sourceOf(node).trim(), format: 'text' }, priority);
  }

  // ── Results ─────────────────────────────────────────────────────

  function onResult(job, translation) {
    if (job.kind === 'attr') {
      if (translation && applyAttributeTranslation(job.element, job.attributeName, translation)) {
        recordTranslation(data, job.text, translation.trim());
      }
      settle('done', 'Translating page...');
      return;
    }

    const { node, text } = job;
    const state = nodeStates.get(node);
    if (!state || state.status !== 'queued') return;
    if (!node.isConnected || sourceOf(node).trim() !== text) {
      // Removed or rewritten by the page; a mutation re-registers it.
      state.status = 'done';
      settle('done', 'Translating page...');
      return;
    }
    if (translation && applyNodeTranslation(node, translation)) {
      markTranslatedElement(node.parentElement);
      recordTranslation(data, text, translation.trim());
      state.status = 'done';
      settle('done', 'Translating page...');
      return;
    }

    state.attempts++;
    if (state.attempts > retryDelays.length) {
      state.status = 'failed';
      settle('failed', 'Translating page...');
      return;
    }
    state.status = 'retry';
    const timer = setTimeout(() => {
      timers.delete(timer);
      if (!isLive(session) || state.status !== 'retry') return;
      state.status = 'pending';
      enqueueNode(node, 'low');
    }, retryDelays[state.attempts - 1]);
    timers.add(timer);
  }

  // ── Observers ───────────────────────────────────────────────────

  function onIntersect(entries) {
    if (!isLive(session)) return;
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      intersectionObserver.unobserve(entry.target);
      nodesByParent.get(entry.target)?.forEach((node) => enqueueNode(node, 'high'));
    }
  }

  function prefetchRemaining() {
    if (!isLive(session)) return;
    Array.from(pendingNodes).forEach((node) => enqueueNode(node, 'low'));
  }

  function flushMutations() {
    mutationTimer = null;
    if (!isLive(session)) return;
    const records = mutationBuffer;
    mutationBuffer = [];
    const fresh = [];
    if (touchedCount() > 500) pruneDetachedNodes();

    for (const record of records) {
      if (record.type === 'characterData') {
        const node = record.target;
        if (node.isConnected && !isTranslatedNode(node) && !isCreatedNode(node)) {
          fresh.push(...collect(node.parentElement).filter((candidate) => candidate === node));
        }
        continue;
      }
      record.addedNodes.forEach((node) => {
        if (node.nodeType === 3) {
          if (!isCreatedNode(node) && node.parentElement) {
            fresh.push(...collect(node.parentElement).filter((candidate) => candidate === node));
          }
        } else if (node.nodeType === 1 && !isOwnUiElement(node)) {
          fresh.push(...collect(node));
          collectAttributeJobs(node).forEach(enqueueAttribute);
        }
      });
    }
    if (register(fresh)) {
      session.reportProgress('Translating newly visible content...');
      // Newly added content that is not on screen is still prefetched.
      setTimeout(prefetchRemaining, prefetchDelayMs);
    }
  }

  function onMutations(records) {
    if (!isLive(session)) return;
    mutationBuffer.push(...records);
    if (!mutationTimer) mutationTimer = setTimeout(flushMutations, MUTATION_DEBOUNCE_MS);
  }

  function enqueueAttribute(job) {
    data.progress.total++;
    queue.enqueue({ kind: 'attr', ...job, format: 'text' }, 'high');
  }

  return {
    /** @returns {number} number of text nodes and attributes found */
    start() {
      const bottom = Math.round(window.innerHeight * BUFFER_BOTTOM_RATIO);
      intersectionObserver = new IntersectionObserver(onIntersect, {
        rootMargin: `${BUFFER_TOP_PX}px 0px ${bottom}px 0px`,
        threshold: 0,
      });

      let root = getContentRoot(document.body);
      let nodes = collect(root);
      if (!nodes.length && root !== document.body) {
        root = document.body;
        nodes = collect(root);
      }
      const attributeJobs = collectAttributeJobs(root);
      if (!nodes.length && !attributeJobs.length) return 0;

      register(nodes);
      attributeJobs.forEach(enqueueAttribute);
      const prefetchTimer = setTimeout(() => {
        timers.delete(prefetchTimer);
        prefetchRemaining();
      }, prefetchDelayMs);
      timers.add(prefetchTimer);

      mutationObserver = new MutationObserver(onMutations);
      mutationObserver.observe(document.body, { childList: true, subtree: true, characterData: true });
      session.reportProgress('Translating visible content...');
      return nodes.length + attributeJobs.length;
    },
    stop() {
      intersectionObserver?.disconnect();
      mutationObserver?.disconnect();
      clearTimeout(mutationTimer);
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
      pendingNodes.clear();
      queue.clear();
    },
    queue,
  };
}
