// Paragraph mode: each block host near the viewport is translated as one unit
// (inline formatting kept through placeholders), lazily as the user scrolls,
// and kept up to date while the page changes.

import { collectParagraphHosts, hostOf } from '../dom/blocks.js';
import { isElementVisible, isExcludedParagraphRegion, isOwnUiElement, isWithinSkipped } from '../dom/filters.js';
import { buildParagraphUnit, applyParagraphTranslation, isUnitCurrent } from '../dom/paragraphUnit.js';
import { isCreatedNode, isTranslatedNode, pruneDetachedNodes, setHostOriginal, sourceOf, touchedCount } from '../dom/textRegistry.js';
import { getContentRoot } from '../siteAdapters/index.js';
import { applyNodeTranslation, markTranslatedElement } from './applyText.js';
import { createTranslationQueue } from './scheduler.js';
import { isLive, recordTranslation } from './session.js';

const ROOT_MARGIN = '200px 0px 320px 0px';
const MUTATION_DEBOUNCE_MS = 200;
export const RETRY_DELAYS_MS = [2000, 8000, 30000];
const MARKUP_DISABLE_MIN_FAILURES = 5;
// A host whose content keeps changing (tickers, typing effects) is
// re-translated at most this many times per session.
const MAX_REVIVALS = 5;
const HIDDEN_RECHECK_MS = 1000;
const HIDDEN_MAX_CHECKS = 30;
const REGISTRY_PRUNE_THRESHOLD = 500;
const MARKUP_DISABLE_RATIO = 0.4;

function isPreformatted(element) {
  try {
    return (window.getComputedStyle(element).whiteSpace || '').startsWith('pre');
  } catch {
    return false;
  }
}

function resolveContentRoot() {
  const adapterRoot = getContentRoot(document.body);
  if (adapterRoot && adapterRoot !== document.body) return adapterRoot;
  return document.querySelector('main[role="main"], main') || document.body;
}

/**
 * @param {object} session see session.js
 * @param {{ request?: Function, retryDelays?: number[] }} [options] test hooks
 */
export function createParagraphMode(session, { request, retryDelays = RETRY_DELAYS_MS } = {}) {
  const hostStates = new WeakMap(); // Element -> { status, attempts, unit, nodesLeft, nodesOk }
  const classifyMemo = new WeakMap();
  const timers = new Set();
  const markupStats = { ok: 0, failed: 0, disabled: false };
  const hiddenHosts = new Map(); // Element -> number of visibility checks
  let hiddenTimer = null;
  const data = session.data;
  let contentRoot = null;
  let intersectionObserver = null;
  let mutationObserver = null;
  let mutationBuffer = [];
  let mutationTimer = null;

  const queue = createTranslationQueue(session, { onResult, request });

  function report(message) {
    session.reportProgress(message);
  }

  function getRoot() {
    if (!contentRoot?.isConnected) contentRoot = resolveContentRoot();
    return contentRoot;
  }

  // ── Discovery ───────────────────────────────────────────────────

  function discover(root) {
    if (!root?.isConnected || isWithinSkipped(root)) return 0;
    const styleMemo = new Map();
    const hosts = collectParagraphHosts(root, {
      memo: classifyMemo,
      acceptText: (node) => !isTranslatedNode(node) && !isCreatedNode(node),
    });

    let added = 0;
    for (const host of hosts) {
      const state = hostStates.get(host);
      let next = { status: 'pending', attempts: 0, revivals: 0 };
      if (state) {
        if (state.status !== 'done' && state.status !== 'failed') continue;
        // Finished hosts are only revisited when the change happened inside
        // them; unrelated mutations elsewhere must not re-request them.
        if (!host.contains(root) || state.revivals >= MAX_REVIVALS) continue;
        next = {
          status: 'pending',
          // A failed host keeps its attempt count so it cannot retry forever.
          attempts: state.status === 'failed' ? state.attempts : 0,
          revivals: state.revivals + 1,
        };
      } else if (isExcludedParagraphRegion(host, styleMemo)) {
        hostStates.set(host, { status: 'excluded', attempts: 0, revivals: 0 });
        continue;
      }
      // New host, or a finished host whose text changed or grew.
      hostStates.set(host, next);
      intersectionObserver.observe(host);
      data.progress.total++;
      added++;
    }
    return added;
  }

  // ── Dispatch ────────────────────────────────────────────────────

  function dispatch(host) {
    const state = hostStates.get(host);
    if (!state || state.status !== 'pending' || !isLive(session)) return;

    const unit = buildParagraphUnit(host, { memo: classifyMemo, isPreformatted });
    if (!unit.textNodes.length) {
      settle(host, 'done');
      return;
    }
    state.status = 'queued';
    state.unit = unit;
    if (unit.forcePerNode || markupStats.disabled) {
      enqueuePerNode(host, unit);
      return;
    }
    queue.enqueue({ kind: 'unit', host, unit, text: unit.source, format: unit.tagCount ? 'markup' : 'text' });
  }

  function enqueuePerNode(host, unit) {
    const state = hostStates.get(host);
    state.nodesLeft = unit.textNodes.length;
    state.nodesOk = 0;
    unit.textNodes.forEach((node) => {
      queue.enqueue({ kind: 'node', host, node, text: sourceOf(node).trim(), format: 'text' });
    });
  }

  // ── Results ─────────────────────────────────────────────────────

  function onResult(job, translation) {
    const state = hostStates.get(job.host);
    if (!state || state.status !== 'queued') return;
    if (job.kind === 'unit') onUnitResult(job, state, translation);
    else onNodeResult(job, state, translation);
  }

  function onUnitResult({ host, unit }, state, translation) {
    if (!isUnitCurrent(unit)) {
      // The page changed the paragraph while it was being translated. Counted
      // as an attempt, so constantly changing text backs off and gives up.
      fail(host);
      return;
    }
    if (!translation) {
      fail(host);
      return;
    }

    const result = applyParagraphTranslation(unit, translation, { targetLang: session.targetLang });
    if (result.ok) {
      if (unit.tagCount) markupStats.ok++;
      finish(host, unit, result.identity ? null : result.plain);
      return;
    }

    markupStats.failed++;
    const attempts = markupStats.ok + markupStats.failed;
    if (!markupStats.disabled &&
      markupStats.failed >= MARKUP_DISABLE_MIN_FAILURES &&
      markupStats.failed / attempts >= MARKUP_DISABLE_RATIO) {
      markupStats.disabled = true;
      console.warn('[TranslationEngine] Provider keeps breaking inline markup; using per-node translation for this session.');
    }
    enqueuePerNode(host, unit);
  }

  function onNodeResult({ host, node, text }, state, translation) {
    if (translation && node.isConnected && sourceOf(node).trim() === text && applyNodeTranslation(node, translation)) {
      state.nodesOk++;
    }
    state.nodesLeft--;
    if (state.nodesLeft > 0) return;
    if (state.nodesOk > 0) finish(host, state.unit, host.textContent.replace(/\s+/g, ' ').trim());
    else fail(host);
  }

  function finish(host, unit, translatedPlain) {
    if (translatedPlain !== null) {
      setHostOriginal(host, unit.plain);
      markTranslatedElement(host, { highlight: true });
      recordTranslation(data, unit.plain, translatedPlain);
    }
    settle(host, 'done');
  }

  function fail(host) {
    const state = hostStates.get(host);
    state.attempts++;
    if (state.attempts > retryDelays.length || !host.isConnected) {
      settle(host, 'failed');
      return;
    }
    state.status = 'retry';
    const timer = setTimeout(() => {
      timers.delete(timer);
      if (!isLive(session) || !host.isConnected || state.status !== 'retry') return;
      state.status = 'pending';
      intersectionObserver.observe(host);
    }, retryDelays[state.attempts - 1]);
    timers.add(timer);
  }

  function settle(host, status) {
    const state = hostStates.get(host);
    state.status = status;
    state.unit = null;
    data.progress.current++;
    const { current, total } = data.progress;
    report(current >= total ? 'Translation active. Scroll to continue or press Stop.' : 'Translating visible paragraphs...');
  }

  // ── Observers ───────────────────────────────────────────────────

  function onIntersect(entries) {
    if (!isLive(session)) return;
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const host = entry.target;
      const state = hostStates.get(host);
      if (!state || state.status !== 'pending') {
        intersectionObserver.unobserve(host);
        continue;
      }
      intersectionObserver.unobserve(host);
      if (isElementVisible(host)) dispatch(host);
      else deferHidden(host);
    }
  }

  // The observer does not fire again while a host stays in view, so hosts
  // that are hidden when they arrive (fade-in animations) are polled briefly.
  function deferHidden(host) {
    if (!hiddenHosts.has(host)) hiddenHosts.set(host, 0);
    if (!hiddenTimer) hiddenTimer = setTimeout(recheckHidden, HIDDEN_RECHECK_MS);
  }

  function recheckHidden() {
    hiddenTimer = null;
    if (!isLive(session)) return;
    for (const [host, checks] of hiddenHosts) {
      const state = hostStates.get(host);
      if (!host.isConnected || state?.status !== 'pending') {
        hiddenHosts.delete(host);
      } else if (isElementVisible(host)) {
        hiddenHosts.delete(host);
        dispatch(host);
      } else if (checks + 1 >= HIDDEN_MAX_CHECKS) {
        // Still hidden (collapsed section): wait for it to scroll in again.
        hiddenHosts.delete(host);
        intersectionObserver.observe(host);
      } else {
        hiddenHosts.set(host, checks + 1);
      }
    }
    if (hiddenHosts.size) hiddenTimer = setTimeout(recheckHidden, HIDDEN_RECHECK_MS);
  }

  function flushMutations() {
    mutationTimer = null;
    if (!isLive(session)) return;
    const records = mutationBuffer;
    mutationBuffer = [];
    const root = getRoot();
    const roots = new Set();

    for (const record of records) {
      if (record.type === 'characterData') {
        const node = record.target;
        if (!node.isConnected || isTranslatedNode(node) || isCreatedNode(node)) continue;
        // The page rewrote text we had translated, or text inside a host.
        const host = hostOf(node, classifyMemo);
        if (host) roots.add(host);
        continue;
      }
      record.addedNodes.forEach((node) => {
        if (node.nodeType === 3) {
          if (!isCreatedNode(node) && node.parentElement) roots.add(node.parentElement);
        } else if (node.nodeType === 1 && !isOwnUiElement(node)) {
          roots.add(node);
        }
      });
    }

    if (touchedCount() > REGISTRY_PRUNE_THRESHOLD) pruneDetachedNodes();

    let added = 0;
    for (const candidate of roots) {
      if (!candidate.isConnected) continue;
      if (candidate.contains(root) && candidate !== root) added += discover(root);
      else if (root.contains(candidate)) added += discover(candidate);
    }
    if (added) report('Translating newly added content...');
  }

  function onMutations(records) {
    if (!isLive(session)) return;
    mutationBuffer.push(...records);
    if (!mutationTimer) mutationTimer = setTimeout(flushMutations, MUTATION_DEBOUNCE_MS);
  }

  return {
    /** @returns {number} number of paragraphs found */
    start() {
      intersectionObserver = new IntersectionObserver(onIntersect, { rootMargin: ROOT_MARGIN, threshold: 0 });
      let found = discover(getRoot());
      if (!found && contentRoot !== document.body) {
        contentRoot = document.body;
        found = discover(contentRoot);
      }
      if (!found) return 0;

      mutationObserver = new MutationObserver(onMutations);
      mutationObserver.observe(document.body, { childList: true, subtree: true, characterData: true });
      report('Translating visible paragraphs...');
      return found;
    },
    stop() {
      intersectionObserver?.disconnect();
      mutationObserver?.disconnect();
      clearTimeout(mutationTimer);
      clearTimeout(hiddenTimer);
      hiddenHosts.clear();
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
      queue.clear();
    },
    queue,
    markupStats,
  };
}
