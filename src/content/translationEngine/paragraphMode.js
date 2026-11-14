// Paragraph mode: each block host is translated as one unit (inline formatting
// kept through placeholders) and shown bilingually: the original stays and the
// translation is added in a block right below it. Hosts where a second block
// would break the layout (controls, flex rows, clamped text) are translated in
// place instead, and so is everything when the user turned bilingual display
// off. The viewport goes first, the rest of the page follows in the
// background, and the page is kept up to date while it changes.

import { collectParagraphHosts, hostOf } from '../dom/blocks.js';
import { isElementVisible, isExcludedParagraphRegion, isOwnUiElement, isWithinSkipped } from '../dom/filters.js';
import { buildParagraphUnit, applyParagraphTranslation, isUnitCurrent } from '../dom/paragraphUnit.js';
import { isCreatedNode, isTranslatedNode, pruneDetachedNodes, setHostOriginal, sourceOf, touchedCount } from '../dom/textRegistry.js';
import { getContentRoot } from '../siteAdapters/index.js';
import {
  buildTranslationContent,
  insertTranslationBlock,
  isBlockClipped,
  pruneDetachedBlocks,
  removeTranslationBlock,
  shouldTranslateInPlace,
  wasRemovedByEngine,
  TRANSLATION_CLASS,
} from '../dom/translationBlock.js';
import { applyNodeTranslation, markTranslatedElement } from './applyText.js';
import { createTranslationQueue } from './scheduler.js';
import { isLive, recordTranslation } from './session.js';

// Viewport heights translated ahead of the visible area with high priority.
const MARGIN_ABOVE_RATIO = 0.5;
const MARGIN_BELOW_RATIO = 1;
// The rest of the page is translated in the background after this delay.
export const PREFETCH_DELAY_MS = 600;
const PREFETCH_CHUNK = 120;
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

function hasLayout(element) {
  if (typeof element.checkVisibility === 'function') return element.checkVisibility();
  return isElementVisible(element);
}

const nextFrame = (callback) => (typeof requestAnimationFrame === 'function'
  ? requestAnimationFrame(callback)
  : setTimeout(callback, 16));

function resolveContentRoot() {
  const adapterRoot = getContentRoot(document.body);
  if (adapterRoot && adapterRoot !== document.body) return adapterRoot;
  return document.querySelector('main[role="main"], main') || document.body;
}

/**
 * @param {object} session see session.js
 * @param {{ request?: Function, retryDelays?: number[], prefetchDelayMs?: number|null }} [options]
 *   test hooks; `prefetchDelayMs: null` turns background prefetching off
 */
export function createParagraphMode(session, {
  request,
  retryDelays = RETRY_DELAYS_MS,
  prefetchDelayMs = PREFETCH_DELAY_MS,
} = {}) {
  // Element -> { status, attempts, revivals, priority, inPlace, recorded, unit, nodesLeft, nodesOk }
  const hostStates = new WeakMap();
  const pendingHosts = new Set(); // not dispatched yet, in document order, for the prefetch pass
  const layoutChecks = []; // inserted blocks waiting for an overflow check
  let layoutFrame = null;
  let prefetchTimer = null;
  let prefetchList = null;
  let prefetchIndex = 0;
  const classifyMemo = new WeakMap();
  const timers = new Set();
  const markupStats = { ok: 0, failed: 0, disabled: false };
  const hiddenHosts = new Map(); // Element -> number of visibility checks
  let hiddenTimer = null;
  const data = session.data;
  const bilingual = session.settings?.paragraphBilingual !== false;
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
      pendingHosts.add(host);
      intersectionObserver.observe(host);
      data.progress.total++;
      added++;
    }
    if (added) schedulePrefetch();
    return added;
  }

  // ── Dispatch ────────────────────────────────────────────────────

  function dispatch(host, priority = 'high') {
    const state = hostStates.get(host);
    if (!state || state.status !== 'pending' || !isLive(session)) return;
    pendingHosts.delete(host);

    const unit = buildParagraphUnit(host, { memo: classifyMemo, isPreformatted });
    if (!unit.textNodes.length) {
      settle(host, 'done');
      return;
    }
    state.status = 'queued';
    state.unit = unit;
    state.priority = priority;
    // `prose` hosts could carry a block; the rest are controls and tight layouts.
    state.prose = !shouldTranslateInPlace(host, unit);
    state.inPlace = !bilingual || !state.prose;
    const useMarkup = unit.tagCount > 0 && !unit.forcePerNode && !markupStats.disabled;

    if (!state.inPlace) {
      // Without usable markup the paragraph is sent, and shown, as plain text.
      queue.enqueue({
        kind: 'unit',
        host,
        unit,
        text: useMarkup ? unit.source : unit.plain,
        format: useMarkup ? 'markup' : 'text',
      }, priority);
      return;
    }
    if (unit.forcePerNode || markupStats.disabled) {
      enqueuePerNode(host, unit, priority);
      return;
    }
    queue.enqueue({ kind: 'unit', host, unit, text: unit.source, format: useMarkup ? 'markup' : 'text' }, priority);
  }

  function enqueuePerNode(host, unit, priority = 'high') {
    const state = hostStates.get(host);
    state.nodesLeft = unit.textNodes.length;
    state.nodesOk = 0;
    unit.textNodes.forEach((node) => {
      queue.enqueue({ kind: 'node', host, node, text: sourceOf(node).trim(), format: 'text' }, priority);
    });
  }

  // ── Background prefetch ─────────────────────────────────────────

  function schedulePrefetch() {
    if (prefetchTimer || prefetchDelayMs === null) return;
    prefetchList = null;
    prefetchTimer = setTimeout(runPrefetch, prefetchDelayMs);
  }

  // Queues the paragraphs outside the viewport with low priority, a chunk at
  // a time so a long page never blocks the main thread.
  function runPrefetch() {
    prefetchTimer = null;
    if (!isLive(session)) return;
    if (!prefetchList) {
      prefetchList = Array.from(pendingHosts);
      prefetchIndex = 0;
    }
    const end = Math.min(prefetchList.length, prefetchIndex + PREFETCH_CHUNK);
    for (; prefetchIndex < end; prefetchIndex++) {
      const host = prefetchList[prefetchIndex];
      if (!host.isConnected || hostStates.get(host)?.status !== 'pending') {
        pendingHosts.delete(host);
        continue;
      }
      // Hidden hosts (collapsed sections, closed menus) wait for the observer.
      if (hasLayout(host)) dispatch(host, 'low');
    }
    if (prefetchIndex < prefetchList.length) prefetchTimer = setTimeout(runPrefetch, 0);
    else prefetchList = null;
  }

  // ── Results ─────────────────────────────────────────────────────

  function onResult(job, translation) {
    const state = hostStates.get(job.host);
    if (!state || state.status !== 'queued') return;
    if (job.kind === 'unit') onUnitResult(job, state, translation);
    else onNodeResult(job, state, translation);
  }

  function noteMarkupResult(ok) {
    if (ok) {
      markupStats.ok++;
      return;
    }
    markupStats.failed++;
    const attempts = markupStats.ok + markupStats.failed;
    if (!markupStats.disabled &&
      markupStats.failed >= MARKUP_DISABLE_MIN_FAILURES &&
      markupStats.failed / attempts >= MARKUP_DISABLE_RATIO) {
      markupStats.disabled = true;
      console.warn('[TranslationEngine] Provider keeps breaking inline markup; sending plain text for this session.');
    }
  }

  function onUnitResult({ host, unit, format }, state, translation) {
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
    const markup = format === 'markup';

    if (!state.inPlace) {
      const content = buildTranslationContent(unit, translation, { markup, memo: classifyMemo });
      if (!content.ok) {
        fail(host);
        return;
      }
      if (markup) noteMarkupResult(content.structured);
      if (content.identity) {
        finish(host, unit, null);
        return;
      }
      const block = insertTranslationBlock(unit, content.fragment, { targetLang: session.targetLang });
      queueLayoutCheck({ host, unit, block, translation, markup });
      finish(host, unit, content.plain);
      return;
    }

    const result = applyParagraphTranslation(unit, translation, { targetLang: session.targetLang });
    if (result.ok) {
      if (unit.tagCount) noteMarkupResult(true);
      finish(host, unit, result.identity ? null : result.plain);
      return;
    }
    noteMarkupResult(false);
    enqueuePerNode(host, unit, state.priority);
  }

  // ── Layout fallback ─────────────────────────────────────────────

  function queueLayoutCheck(entry) {
    layoutChecks.push(entry);
    if (layoutFrame === null) layoutFrame = nextFrame(runLayoutChecks);
  }

  // A block that does not fit (fixed-height card, clipped row) would overlap
  // or be cut off: the same translation is written in place instead. All
  // reads happen before the first write.
  function runLayoutChecks() {
    layoutFrame = null;
    if (!isLive(session)) return;
    const clipped = layoutChecks.splice(0).filter((entry) => isBlockClipped(entry.block));
    clipped.forEach(moveInPlace);
  }

  function moveInPlace({ host, unit, translation, markup }) {
    const state = hostStates.get(host);
    if (!state || state.status !== 'done' || !isUnitCurrent(unit)) return;
    removeTranslationBlock(host);
    state.inPlace = true;

    if (markup && applyParagraphTranslation(unit, translation, { targetLang: session.targetLang }).ok) {
      markInPlace(host, unit);
      return;
    }
    if (!markup && unit.textNodes.length === 1 && applyNodeTranslation(unit.textNodes[0], translation)) {
      markInPlace(host, unit);
      return;
    }
    // Several text nodes and no usable markup: one request per node.
    state.status = 'queued';
    state.unit = unit;
    data.progress.total++;
    enqueuePerNode(host, unit, state.priority);
  }

  function markInPlace(host, unit) {
    setHostOriginal(host, unit.plain);
    // Replaced prose is tinted; controls keep their own look.
    markTranslatedElement(host, { highlight: !bilingual && !!hostStates.get(host)?.prose });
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
    const state = hostStates.get(host);
    if (translatedPlain !== null) {
      if (state.inPlace) markInPlace(host, unit);
      if (!state.recorded) {
        state.recorded = true;
        recordTranslation(data, unit.plain, translatedPlain);
      }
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
      pendingHosts.add(host);
      intersectionObserver.observe(host);
      schedulePrefetch();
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
    const promoted = new Set();
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const host = entry.target;
      const state = hostStates.get(host);
      intersectionObserver.unobserve(host);
      if (!state) continue;
      if (state.status === 'queued' && state.priority === 'low') {
        // Prefetched but still waiting: the user got there first.
        state.priority = 'high';
        promoted.add(host);
        continue;
      }
      if (state.status !== 'pending') continue;
      if (isElementVisible(host)) dispatch(host);
      else deferHidden(host);
    }
    if (promoted.size) queue.promote((job) => promoted.has(job.host));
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
      // The page re-rendered a paragraph and dropped our block with it.
      record.removedNodes.forEach((node) => {
        if (node.nodeType === 1 && node.classList.contains(TRANSLATION_CLASS) &&
          !wasRemovedByEngine(node) && record.target.isConnected) {
          roots.add(record.target);
        }
      });
    }

    if (touchedCount() > REGISTRY_PRUNE_THRESHOLD) pruneDetachedNodes();
    pruneDetachedBlocks();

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
      const viewport = window.innerHeight || 800;
      intersectionObserver = new IntersectionObserver(onIntersect, {
        rootMargin: `${Math.round(viewport * MARGIN_ABOVE_RATIO)}px 0px ${Math.round(viewport * MARGIN_BELOW_RATIO)}px 0px`,
        threshold: 0,
      });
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
      clearTimeout(prefetchTimer);
      prefetchTimer = null;
      prefetchList = null;
      pendingHosts.clear();
      layoutChecks.length = 0;
      hiddenHosts.clear();
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
      queue.clear();
    },
    queue,
    markupStats,
  };
}
