import { TextSelector } from './textSelector.js';
import { UI } from './ui.js';
import { Tooltip } from './tooltip.js';
import {
  translateBatchWithRetry,
  getSelectedTranslationEngine,
  translateSingle,
} from './translationEngine/api.js';
import { packIntoBatches } from './translationEngine/batching.js';
import {
  getCached,
  setCacheBatch,
  applySharedTranslation,
} from './translationEngine/cache.js';
import {
  PARAGRAPH_SETTLE_MS,
  createFullPageSession,
  createParagraphSession,
  clearSessionTimer,
  clearFullPageSettleTimer,
  clearParagraphTimers,
} from './translationEngine/session.js';

export const TranslationEngine = (() => {
  const FULLPAGE_BUFFER_TOP_PX = 120;
  const FULLPAGE_BUFFER_BOTTOM_RATIO = 0.85;
  const FULLPAGE_BATCH_NODE_LIMIT = 50;
  const FULLPAGE_MUTATION_DEBOUNCE_MS = 180;
  const PARAGRAPH_SCAN_DEBOUNCE_MS = 160;
  const PARAGRAPH_MUTATION_ATTRIBUTES = ['class', 'style', 'hidden', 'open', 'aria-expanded'];
  const PARAGRAPH_ID_ATTR = 'data-weblang-paragraph-id';
  const AI_BATCH_CHAR_LIMIT = 6000;
  const AI_BATCH_ITEM_LIMIT = 18;

  let isTranslatingFlag = false;
  let isObserverTranslationActive = false;
  let shouldStop = false;
  let applyingTranslation = false;
  let fullPageSession = null;
  let paragraphSession = null;
  let translationState = 'idle';
  let fullPageStartPending = false;
  let translationData = {
    originalTexts: [],
    translatedTexts: [],
    sourceLang: 'auto',
    targetLang: 'id',
    mode: 'paragraph',
    progress: {
      current: 0,
      total: 0,
      message: '',
    },
  };

  function updateProgress(current, total, message = 'Translating') {
    translationData.progress = {
      current: Number(current) || 0,
      total: Number(total) || 0,
      message: message || 'Translating',
    };
  }

  function resetTranslationState() {
    isTranslatingFlag = false;
    isObserverTranslationActive = false;
    shouldStop = false;
    translationState = 'idle';
    updateProgress(
      translationData.progress.current,
      translationData.progress.total,
      ''
    );
  }

  function createStoppedResult(message = 'Translation stopped') {
    return {
      success: false,
      stopped: true,
      error: message,
      message,
    };
  }

  function yieldToMainThread() {
    return new Promise((resolve) => setTimeout(resolve, 0));
  }

  async function isAiEngineSelected() {
    const selectedEngine = await getSelectedTranslationEngine();
    return selectedEngine === 'ai';
  }

  async function buildTextBatches(texts) {
    if (!Array.isArray(texts) || texts.length === 0) {
      return [];
    }

    const aiSelected = await isAiEngineSelected();
    const rawBatches = packIntoBatches(texts, aiSelected ? AI_BATCH_CHAR_LIMIT : undefined);
    if (!aiSelected) {
      return rawBatches;
    }

    const normalizedBatches = [];
    for (const batch of rawBatches) {
      if (batch.length <= AI_BATCH_ITEM_LIMIT) {
        normalizedBatches.push(batch);
        continue;
      }

      for (let i = 0; i < batch.length; i += AI_BATCH_ITEM_LIMIT) {
        normalizedBatches.push(batch.slice(i, i + AI_BATCH_ITEM_LIMIT));
      }
    }

    return normalizedBatches;
  }

  function cleanupParagraphSession(session = paragraphSession) {
    if (!session) {
      return;
    }

    clearParagraphTimers(session);
    session.observer?.disconnect();
    if (session.scrollHandler) {
      window.removeEventListener('scroll', session.scrollHandler);
    }
    if (session.resizeHandler) {
      window.removeEventListener('resize', session.resizeHandler);
    }

    if (paragraphSession === session) {
      paragraphSession = null;
    }
  }

  function reportParagraphProgress(session, current, message) {
    updateProgress(current, translationData.progress.total, message);
    session?.onProgress?.(current, translationData.progress.total, message);
  }

  function registerKnownNodes(session, nodes) {
    let added = 0;

    for (const node of nodes) {
      if (!(node instanceof Text) || session.knownNodes.has(node)) {
        continue;
      }

      session.knownNodes.add(node);
      added++;
    }

    if (added > 0) {
      updateProgress(
        translationData.progress.current,
        translationData.progress.total + added,
        translationData.progress.message || 'Preparing page translation...'
      );
    }
  }

  function armFullPageSettleTimer() {
    // Full-page mode stays live until the user stops it so newly revealed
    // content such as dropdowns, accordions, or lazy-rendered sections
    // can still be translated without restarting the session.
  }

  function registerParagraphElements(session, elements) {
    let added = 0;

    for (const element of elements) {
      if (!(element instanceof Element)) {
        continue;
      }

      ensureParagraphId(session, element);

      if (session.discoveredElements.has(element)) {
        continue;
      }

      session.discoveredElements.add(element);
      added++;
    }

    if (added > 0) {
      updateProgress(
        translationData.progress.current,
        translationData.progress.total + added,
        translationData.progress.message || 'Scanning visible paragraphs...'
      );
    }
  }

  function ensureParagraphId(session, element) {
    if (!(element instanceof Element) || !session) {
      return '';
    }

    const existing = element.getAttribute(PARAGRAPH_ID_ATTR);
    if (existing) {
      return existing;
    }

    const nextId = `wlp-${Date.now().toString(36)}-${session.nextParagraphId++}`;
    element.setAttribute(PARAGRAPH_ID_ATTR, nextId);
    return nextId;
  }

  function getParagraphTranslationElement(element) {
    if (!(element instanceof Element)) {
      return null;
    }

    const paragraphId = element.getAttribute(PARAGRAPH_ID_ATTR);
    if (paragraphId) {
      const linked = document.querySelector(
        `.weblang-translation[data-weblang-paragraph-id="${paragraphId}"]`
      );
      if (linked) {
        return linked;
      }
    }

    if (element.nextElementSibling?.classList?.contains('weblang-translation')) {
      return element.nextElementSibling;
    }

    return null;
  }

  function collectPendingParagraphs(session) {
    return TextSelector.getVisibleParagraphs().filter((element) => {
      const paragraphId = ensureParagraphId(session, element);
      const existingTranslation = getParagraphTranslationElement(element);
      return (
        !element.hasAttribute('data-weblang-processed') &&
        !element.hasAttribute('data-weblang-processing') &&
        !session.processingElements.has(element) &&
        !session.failedParagraphIds.has(paragraphId) &&
        !existingTranslation
      );
    });
  }

  function markParagraphFailed(session, element) {
    if (!session || !(element instanceof Element)) {
      return;
    }

    const paragraphId = ensureParagraphId(session, element);
    if (!paragraphId) {
      return;
    }

    session.failedParagraphIds.add(paragraphId);
  }

  function markParagraphHandledWithoutInjection(session, element, originalText) {
    if (!session || !(element instanceof Element)) {
      return false;
    }

    TextSelector.markAsProcessed(element, originalText);
    session.failedParagraphIds.delete(ensureParagraphId(session, element));
    return true;
  }

  function isQueueEligible(session, node) {
    if (!(node instanceof Text) || !node.isConnected) {
      return false;
    }

    if (
      session.translatedNodes.has(node) ||
      session.failedNodes.has(node) ||
      session.pendingSet.has(node) ||
      session.translatingNodes.has(node)
    ) {
      return false;
    }

    return TextSelector.isTranslatableNode(node);
  }

  function enqueueNodes(
    session,
    nodes,
    message = 'Queued visible content for translation...',
    { priority = 'high' } = {}
  ) {
    let added = 0;
    let skipped = 0;

    for (const node of nodes) {
      if (!isQueueEligible(session, node)) {
        skipped++;
        continue;
      }

      session.pendingSet.add(node);
      if (priority === 'low') {
        session.backgroundNodes.push(node);
      } else {
        session.pendingNodes.push(node);
      }
      added++;
    }

    if (added > 0) {
      clearFullPageSettleTimer(session);
      updateProgress(
        translationData.progress.current,
        translationData.progress.total,
        message
      );
      scheduleFullPageDrain(session);
    }

    return added;
  }

  function drainMutationBuffer(session) {
    if (session.mutationTimer) {
      clearTimeout(session.mutationTimer);
    }

    session.mutationTimer = setTimeout(() => {
      session.mutationTimer = null;
      if (!session.mutationBuffer.length || !isObserverTranslationActive || shouldStop) {
        session.mutationBuffer.length = 0;
        return;
      }

      clearFullPageSettleTimer(session);
      const bufferedNodes = session.mutationBuffer.splice(0);
      registerKnownNodes(session, bufferedNodes);
      const readyNodes = TextSelector.collectViewportReadyNodes(bufferedNodes, {
        bufferTopPx: FULLPAGE_BUFFER_TOP_PX,
        bufferBottomRatio: FULLPAGE_BUFFER_BOTTOM_RATIO,
      });
      enqueueNodes(session, readyNodes, 'Translating newly visible content...');
    }, FULLPAGE_MUTATION_DEBOUNCE_MS);
  }

  async function scheduleFullPageDrain(session) {
    if (session.drainPromise) {
      return session.drainPromise;
    }

    session.drainPromise = (async () => {
      while (
        (session.pendingNodes.length > 0 || session.backgroundNodes.length > 0) &&
        isObserverTranslationActive &&
        !shouldStop
      ) {
        const batchNodes = [];

        while (
          batchNodes.length < FULLPAGE_BATCH_NODE_LIMIT &&
          (session.pendingNodes.length > 0 || session.backgroundNodes.length > 0)
        ) {
          const node =
            session.pendingNodes.length > 0
              ? session.pendingNodes.shift()
              : session.backgroundNodes.shift();
          session.pendingSet.delete(node);

          if (!isQueueEligible(session, node)) {
            continue;
          }

          session.translatingNodes.add(node);
          batchNodes.push(node);
        }

        if (!batchNodes.length) {
          continue;
        }

        try {
          await translateNodeBatch(batchNodes, session.sourceLang, session.targetLang, session);
        } finally {
          batchNodes.forEach((node) => {
            session.translatingNodes.delete(node);
          });
        }

        await yieldToMainThread();
      }
    })()
      .catch((error) => {
        console.error('[TranslationEngine] Full-page drain failed:', error);
      })
      .finally(() => {
        session.drainPromise = null;
        armFullPageSettleTimer(session);
      });

    return session.drainPromise;
  }

  function updateFullPageProgress(session, message) {
    const current = translationData.progress.current;
    const total = translationData.progress.total;

    updateProgress(current, total, message);
    session.onProgress?.(current, total, message);
  }

  function markTranslationApplied(session, node, originalText, translation) {
    if (session.translatedNodes.has(node)) {
      return false;
    }

    const applied = applyTranslation(node, translation, originalText);
    if (!applied) {
      session.failedNodes.add(node);
      return false;
    }

    session.translatedNodes.add(node);
    updateProgress(
      translationData.progress.current + 1,
      translationData.progress.total,
      translationData.progress.message
    );

    return true;
  }

  function dataWeblangOriginalAttrName(attributeName) {
    return `data-weblang-original-${attributeName}`;
  }

  function applyAttributeTranslation(element, attributeName, originalText, translation) {
    if (!element?.setAttribute || !translation?.trim()) {
      return false;
    }
    if (!element.isConnected) {
      return false;
    }

    const origAttr = dataWeblangOriginalAttrName(attributeName);
    if (!element.hasAttribute(origAttr)) {
      element.setAttribute(origAttr, element.getAttribute(attributeName) || '');
    }
    element.setAttribute(attributeName, translation.trim());

    translationData.originalTexts.push(originalText);
    translationData.translatedTexts.push(translation.trim());
    updateProgress(
      translationData.progress.current + 1,
      translationData.progress.total,
      translationData.progress.message
    );
    return true;
  }

  async function translateAttributeJobs(jobs, session, sourceLang, targetLang) {
    if (!jobs?.length) {
      return;
    }

    const pendingEntriesByText = new Map();
    const textsToTranslate = [];
    const jobTextMap = [];

    for (const job of jobs) {
      if (shouldStop) {
        break;
      }

      const { element, attributeName, text } = job;
      if (!element?.isConnected) {
        continue;
      }

      const cached = getCached(text, sourceLang, targetLang);
      if (cached) {
        jobTextMap.push({ element, attributeName, text, translation: cached, cached: true });
        continue;
      }

      const entry = { element, attributeName, text, translation: null, cached: false };
      jobTextMap.push(entry);
      if (!pendingEntriesByText.has(text)) {
        pendingEntriesByText.set(text, []);
        textsToTranslate.push(text);
      }
      pendingEntriesByText.get(text).push(entry);
    }

    for (const item of jobTextMap) {
      if (!item.cached || !item.translation) {
        continue;
      }
      applyAttributeTranslation(item.element, item.attributeName, item.text, item.translation);
    }

    if (!textsToTranslate.length || shouldStop) {
      return;
    }

    const batches = await buildTextBatches(textsToTranslate);
    for (let batchIndex = 0; batchIndex < batches.length; batchIndex++) {
      if (shouldStop) {
        break;
      }

      const batch = batches[batchIndex];
      await yieldToMainThread();

      if (session) {
        updateFullPageProgress(session, `Translating UI strings batch ${batchIndex + 1}/${batches.length}...`);
      }

      const translations = await translateBatchWithRetry(
        batch,
        sourceLang,
        targetLang,
        3,
        () => shouldStop
      );
      if (shouldStop) {
        break;
      }
      let results = translations;

      const hasAnyResult = translations && translations.some((t) => t !== null && t !== undefined);
      if (!hasAnyResult) {
        const aiSelected = await isAiEngineSelected();
        if (aiSelected) {
          results = Array(batch.length).fill(null);
        } else {
          results = [];
          for (const text of batch) {
            if (shouldStop) {
              break;
            }
            results.push(await translateSingle(text, sourceLang, targetLang));
          }
        }
      }

      if (shouldStop) {
        break;
      }

      setCacheBatch(batch, results, sourceLang, targetLang);

      for (let i = 0; i < batch.length; i++) {
        const translation = results[i];
        const entries = pendingEntriesByText.get(batch[i]) || [];

        if (!translation || !translation.trim()) {
          continue;
        }

        for (const entry of entries) {
          if (!entry.element.isConnected) {
            continue;
          }
          applyAttributeTranslation(
            entry.element,
            entry.attributeName,
            entry.text,
            translation
          );
        }
      }
    }
  }

  async function translateNodeBatch(nodes, sourceLang, targetLang, session = fullPageSession) {
    const pendingEntriesByText = new Map();
    const textsToTranslate = [];
    const nodeTextMap = [];

    for (const node of nodes) {
      if (shouldStop) {
        break;
      }

      if (!TextSelector.isTranslatableNode(node)) {
        session?.failedNodes.add(node);
        continue;
      }

      const original = TextSelector.originalTexts.get(node);
      const text = original ? original.trimmed : (node.textContent || '').trim();
      if (!text || text.length < 2) {
        session?.failedNodes.add(node);
        continue;
      }

      const cached = getCached(text, sourceLang, targetLang);
      if (cached) {
        nodeTextMap.push({ node, text, translation: cached, cached: true });
        continue;
      }

      const entry = { node, text, translation: null, cached: false };
      nodeTextMap.push(entry);
      if (!pendingEntriesByText.has(text)) {
        pendingEntriesByText.set(text, []);
        textsToTranslate.push(text);
      }
      pendingEntriesByText.get(text).push(entry);
    }

    if (!nodeTextMap.length) {
      return;
    }

    let appliedFromCache = 0;
    for (const item of nodeTextMap) {
      if (!item.cached || !item.translation) {
        continue;
      }

      const didApply = session
        ? markTranslationApplied(session, item.node, item.text, item.translation)
        : applyTranslation(item.node, item.translation, item.text);

      if (didApply) {
        appliedFromCache++;
      }
    }

    if (session && appliedFromCache > 0) {
      updateFullPageProgress(session, `Applied ${appliedFromCache} cached translations`);
    }

    if (!textsToTranslate.length) {
      return;
    }

    const batches = await buildTextBatches(textsToTranslate);

    for (let batchIndex = 0; batchIndex < batches.length; batchIndex++) {
      if (shouldStop) {
        break;
      }

      const batch = batches[batchIndex];
      await yieldToMainThread();

      if (session) {
        updateFullPageProgress(
          session,
          `Translating visible content batch ${batchIndex + 1}/${batches.length}...`
        );
      }

      const translations = await translateBatchWithRetry(
        batch,
        sourceLang,
        targetLang,
        3,
        () => shouldStop
      );
      if (shouldStop) {
        break;
      }
      let results = translations;

      const hasAnyResult = translations && translations.some((t) => t !== null && t !== undefined);
      if (!hasAnyResult) {
        const aiSelected = await isAiEngineSelected();
        if (aiSelected) {
          results = Array(batch.length).fill(null);
        } else {
          results = [];
          for (const text of batch) {
            if (shouldStop) {
              break;
            }
            results.push(await translateSingle(text, sourceLang, targetLang));
          }
        }
      }

      if (shouldStop) {
        break;
      }

      setCacheBatch(batch, results, sourceLang, targetLang);

      for (let i = 0; i < batch.length; i++) {
        const translation = results[i];
        const entries = pendingEntriesByText.get(batch[i]) || [];

        if (!translation || !translation.trim()) {
          if (session) {
            entries.forEach((entry) => {
              session.failedNodes.add(entry.node);
            });
          }
          continue;
        }

        applySharedTranslation(entries, translation, (entry, nextTranslation) => {
          if (session) {
            return markTranslationApplied(session, entry.node, entry.text, nextTranslation);
          }

          return applyTranslation(entry.node, nextTranslation, entry.text);
        });
      }

      if (session) {
        updateFullPageProgress(
          session,
          `Translated ${translationData.progress.current}/${translationData.progress.total}`
        );
      }
    }
  }

  function gatherAggregatedOriginalText(root) {
    if (!root) {
      return '';
    }
    const parts = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    let n = walker.nextNode();
    while (n) {
      const stored = TextSelector.originalTexts.get(n);
      parts.push(stored ? stored.raw : n.textContent || '');
      n = walker.nextNode();
    }
    return parts.join('');
  }

  /**
   * Only paragraph-scale hosts. Never article/main/section/div — those aggregate the whole page.
   */
  function findTooltipHost(directParent) {
    if (!directParent) {
      return null;
    }
    let el = directParent;
    for (let depth = 0; el && depth < 24; depth++) {
      const tag = el.tagName;
      if (
        tag === 'P' ||
        tag === 'LI' ||
        tag === 'TD' ||
        tag === 'TH' ||
        tag === 'BLOCKQUOTE' ||
        tag === 'FIGCAPTION' ||
        tag === 'DD' ||
        tag === 'DT' ||
        tag === 'CAPTION' ||
        tag === 'SUMMARY' ||
        /^H[1-6]$/.test(tag)
      ) {
        return el;
      }
      el = el.parentElement;
    }
    return null;
  }

  function applyTranslation(node, translation, originalText) {
    if (!(node instanceof Text) || !translation) {
      return false;
    }

    const raw = TextSelector.originalTexts.get(node)?.raw || node.textContent || '';
    const trimmed = raw.trim();
    const leadingIndex = trimmed ? raw.indexOf(trimmed) : 0;
    const leadingSpaces = leadingIndex > 0 ? raw.slice(0, leadingIndex) : '';
    const trailingSpaces = trimmed
      ? raw.slice(leadingSpaces.length + trimmed.length)
      : '';

    applyingTranslation = true;
    node.textContent = `${leadingSpaces}${translation}${trailingSpaces}`;

    const parent = node.parentElement;
    if (parent) {
      parent.setAttribute('data-weblang-original', originalText);
      parent.setAttribute('data-weblang-processed', 'true');
      parent.removeAttribute('data-weblang-tooltip');

      const host = findTooltipHost(parent);
      if (host) {
        host.setAttribute('data-weblang-tooltip', '');
        host.setAttribute('data-weblang-tooltip-source', gatherAggregatedOriginalText(host));
        if (host !== parent) {
          parent.removeAttribute('data-weblang-original');
        }
      } else {
        parent.setAttribute('data-weblang-tooltip', '');
        parent.setAttribute('data-weblang-tooltip-source', originalText);
      }
    }

    translationData.originalTexts.push(originalText);
    translationData.translatedTexts.push(translation);
    applyingTranslation = false;
    return true;
  }

  async function injectParagraphTranslation(session, element, translation, originalText) {
    if (!(element instanceof Element) || !translation?.trim()) {
      return false;
    }

    // If a translation div already exists for this element, skip — do not inject twice.
    const existingTranslation = getParagraphTranslationElement(element);
    if (existingTranslation) {
      // Update text if different, but never create a second div.
      if (existingTranslation.textContent?.trim() !== translation.trim()) {
        existingTranslation.textContent = translation;
      }
      return false;
    }

    if (element.hasAttribute('data-weblang-processed')) {
      return false;
    }

    const paragraphId = ensureParagraphId(session, element);
    applyingTranslation = true;
    try {
      await UI.injectTranslation(element, translation, 'after', { paragraphId });
      TextSelector.markAsProcessed(element, originalText);
      session.failedParagraphIds.delete(paragraphId);
      translationData.originalTexts.push(originalText);
      translationData.translatedTexts.push(translation);
      return true;
    } finally {
      applyingTranslation = false;
    }
  }

  async function translateParagraphElements(paragraphs, sourceLang, targetLang, session) {
    if (!paragraphs.length) {
      return 0;
    }

    let translated = translationData.progress.current;
    const paraTexts = paragraphs.map((paragraph) => paragraph.textContent?.trim() || '');
    const uncachedTexts = [];
    const uncachedGroups = new Map();
    const cachedResults = new Array(paraTexts.length).fill(null);

    for (let i = 0; i < paraTexts.length; i++) {
      const text = paraTexts[i];
      if (!text) {
        continue;
      }

      const cached = getCached(text, sourceLang, targetLang);
      if (cached) {
        cachedResults[i] = cached;
        continue;
      }

      if (!uncachedGroups.has(text)) {
        uncachedGroups.set(text, []);
        uncachedTexts.push(text);
      }
      uncachedGroups.get(text).push(i);
    }

    for (let i = 0; i < paraTexts.length; i++) {
      if (shouldStop) {
        break;
      }

      if (!cachedResults[i]) {
        continue;
      }

      const applied = await injectParagraphTranslation(session, paragraphs[i], cachedResults[i], paraTexts[i]);
      if (!applied) {
        continue;
      }

      translated++;
    }

    if (translated > translationData.progress.current) {
      reportParagraphProgress(
        session,
        translated,
        `Applied ${translated - translationData.progress.current} cached translations`
      );
    }

    if (uncachedTexts.length > 0) {
      const batches = await buildTextBatches(uncachedTexts);

      for (let batchIndex = 0; batchIndex < batches.length; batchIndex++) {
        if (shouldStop) {
          break;
        }

        const batch = batches[batchIndex];
        await yieldToMainThread();
        reportParagraphProgress(
          session,
          translated,
          `Translating visible paragraph batch ${batchIndex + 1}/${batches.length}...`
        );

        const translations = await translateBatchWithRetry(
          batch,
          sourceLang,
          targetLang,
          3,
          () => shouldStop
        );
        if (shouldStop) {
          break;
        }
        let results = translations;

        const hasAnyResult = translations && translations.some((t) => t !== null && t !== undefined);
        if (!hasAnyResult) {
          const aiSelected = await isAiEngineSelected();
          if (aiSelected) {
            results = Array(batch.length).fill(null);
          } else {
            results = [];
            for (const text of batch) {
              if (shouldStop) {
                break;
              }
              results.push(await translateSingle(text, sourceLang, targetLang));
            }
          }
        }

        if (shouldStop) {
          break;
        }

        setCacheBatch(batch, results, sourceLang, targetLang);

        for (let i = 0; i < batch.length; i++) {
          const translation = results[i];
          const indices = uncachedGroups.get(batch[i]) || [];

          if (!translation) {
            for (const globalIndex of indices) {
              markParagraphFailed(session, paragraphs[globalIndex]);
            }
            continue;
          }

          if (translation === batch[i]) {
            for (const globalIndex of indices) {
              const handled = markParagraphHandledWithoutInjection(
                session,
                paragraphs[globalIndex],
                batch[i]
              );
              if (handled) {
                translated++;
              }
            }
            continue;
          }

          for (const globalIndex of indices) {
            const applied = await injectParagraphTranslation(
              session,
              paragraphs[globalIndex],
              translation,
              batch[i]
            );
            if (applied) {
              translated++;
            }
          }
        }

        reportParagraphProgress(
          session,
          translated,
          `Translated ${translated}/${translationData.progress.total} paragraphs`
        );
      }
    }

    return translated;
  }

  function queueParagraphScan(session, message = 'Scanning visible paragraphs...') {
    if (!session || session !== paragraphSession || shouldStop) {
      return;
    }

    clearSessionTimer(session.settleTimer);
    session.settleTimer = null;
    session.pendingMessage = message;
    clearSessionTimer(session.scanTimer);
    session.scanTimer = setTimeout(() => {
      session.scanTimer = null;
      runParagraphScan(session, session.pendingMessage);
    }, PARAGRAPH_SCAN_DEBOUNCE_MS);
  }

  function armParagraphSettleTimer(session) {
    if (!session || session !== paragraphSession || shouldStop) {
      return;
    }

    clearSessionTimer(session.settleTimer);
    session.settleTimer = setTimeout(() => {
      if (
        session !== paragraphSession ||
        shouldStop ||
        session.scanInFlight ||
        session.scanQueued
      ) {
        // Re-arm the timer if there's still work in progress
        if (session.scanInFlight || session.scanQueued) {
          armParagraphSettleTimer(session);
        }
        return;
      }

      // Check if there are elements still being processed
      if (session.processingElements && session.processingElements.size > 0) {
        armParagraphSettleTimer(session);
        return;
      }

      const pending = collectPendingParagraphs(session);
      if (pending.length > 0) {
        queueParagraphScan(session, 'Translating updated content...');
        return;
      }

      cleanupParagraphSession(session);
      resetTranslationState();
    }, PARAGRAPH_SETTLE_MS);
  }

  async function runParagraphScan(session, message = 'Scanning visible paragraphs...') {
    if (!session || session !== paragraphSession || shouldStop) {
      return;
    }

    if (session.scanInFlight) {
      session.scanQueued = true;
      return;
    }

    session.scanInFlight = true;
    try {
      const paragraphs = collectPendingParagraphs(session);
      registerParagraphElements(session, paragraphs);

      if (!paragraphs.length) {
        return;
      }

      // Mark all elements as in-flight BEFORE any async work to prevent
      // the MutationObserver from re-queuing them mid-translation.
      paragraphs.forEach((element) => {
        session.processingElements.add(element);
        // Pre-stamp the processed attribute so collectPendingParagraphs
        // won't pick them up again while the async batch is in-flight.
        if (!element.hasAttribute('data-weblang-processing')) {
          element.setAttribute('data-weblang-processing', 'true');
        }
      });

      reportParagraphProgress(
        session,
        translationData.progress.current,
        message
      );

      await translateParagraphElements(
        paragraphs,
        session.sourceLang,
        session.targetLang,
        session
      );
    } finally {
      // Clean up the in-flight markers
      session.processingElements.forEach((el) => {
        el.removeAttribute('data-weblang-processing');
      });
      session.processingElements.clear();
      session.scanInFlight = false;

      if (session.scanQueued) {
        session.scanQueued = false;
        queueParagraphScan(session, 'Translating updated content...');
      } else {
        armParagraphSettleTimer(session);
      }
    }
  }

  function startParagraphObserver(session) {
    function hasRelevantParagraphTarget(target) {
      if (!(target instanceof Element)) {
        return false;
      }

      if (
        target.closest('.weblang-translation') ||
        target.closest('[data-weblang-processed]')
      ) {
        return false;
      }

      if (!TextSelector.isElementVisible(target)) {
        return false;
      }

      if (TextSelector.isTranslatableText(target.textContent || '')) {
        return true;
      }

      return TextSelector.getVisibleParagraphs(target).length > 0;
    }

    session.observer = new MutationObserver((mutations) => {
      if (!paragraphSession || paragraphSession !== session || shouldStop || applyingTranslation) {
        return;
      }

      const hasRelevantMutation = mutations.some((mutation) => {
        if (mutation.type === 'attributes') {
          return hasRelevantParagraphTarget(mutation.target);
        }

        return Array.from(mutation.addedNodes).some((node) => {
          if (node instanceof Text) {
            return hasRelevantParagraphTarget(node.parentElement);
          }

          return hasRelevantParagraphTarget(node);
        });
      });

      if (hasRelevantMutation) {
        queueParagraphScan(session, 'Translating updated content...');
      }
    });

    session.observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: PARAGRAPH_MUTATION_ATTRIBUTES,
    });

    session.scrollHandler = () => {
      if (!paragraphSession || paragraphSession !== session || shouldStop) {
        return;
      }

      queueParagraphScan(session, 'Scanning newly visible paragraphs...');
    };

    session.resizeHandler = () => {
      if (!paragraphSession || paragraphSession !== session || shouldStop) {
        return;
      }

      queueParagraphScan(session, 'Scanning newly visible paragraphs...');
    };

    window.addEventListener('scroll', session.scrollHandler, { passive: true });
    window.addEventListener('resize', session.resizeHandler);
    armParagraphSettleTimer(session);
  }

  async function translateFullPageMode(sourceLang, targetLang, onProgress) {
    cleanupParagraphSession();
    clearFullPageSettleTimer(fullPageSession);
    TextSelector.stopAllObservers();
    TextSelector.nodesInViewport.clear();
    fullPageSession = createFullPageSession(sourceLang, targetLang, onProgress);
    fullPageStartPending = true;

    const allNodes = TextSelector.collectAndImport();
    const attrJobs = TextSelector.collectTranslatableAttributeJobs();

    if (!allNodes.length && !attrJobs.length) {
      fullPageStartPending = false;
      resetTranslationState();
      return { success: true, message: 'No content to translate' };
    }

    isTranslatingFlag = true;
    isObserverTranslationActive = true;
    shouldStop = false;
    translationState = 'running';

    translationData = {
      originalTexts: [],
      translatedTexts: [],
      sourceLang,
      targetLang,
      mode: 'fullpage',
      progress: {
        current: 0,
        total: 0,
        message: 'Preparing page translation...',
      },
    };

    registerKnownNodes(fullPageSession, allNodes);
    if (attrJobs.length > 0) {
      updateProgress(
        translationData.progress.current,
        translationData.progress.total + attrJobs.length,
        translationData.progress.message || 'Preparing page translation...'
      );
    }
    updateFullPageProgress(fullPageSession, 'Scanning visible content...');

    const attrPromise =
      attrJobs.length > 0
        ? translateAttributeJobs(attrJobs, fullPageSession, sourceLang, targetLang)
        : Promise.resolve();

    TextSelector.setOnViewportNodes((nodes) => {
      if (!fullPageSession || !isObserverTranslationActive || shouldStop) {
        return;
      }

      enqueueNodes(fullPageSession, nodes, 'Translating visible content...');
    });

    TextSelector.setOnNewNodes((nodes) => {
      if (!fullPageSession || applyingTranslation || !isObserverTranslationActive || shouldStop) {
        return;
      }

      fullPageSession.mutationBuffer.push(...nodes);
      drainMutationBuffer(fullPageSession);
    });

    TextSelector.startViewportObserver(allNodes, {
      bufferTopPx: FULLPAGE_BUFFER_TOP_PX,
      bufferBottomRatio: FULLPAGE_BUFFER_BOTTOM_RATIO,
    });

    const initialNodes = TextSelector.collectViewportReadyNodes(allNodes, {
      bufferTopPx: FULLPAGE_BUFFER_TOP_PX,
      bufferBottomRatio: FULLPAGE_BUFFER_BOTTOM_RATIO,
    });

    enqueueNodes(fullPageSession, initialNodes, 'Translating visible content...');
    TextSelector.startMutationObserver();

    const drainWait = fullPageSession.drainPromise
      ? fullPageSession.drainPromise
      : Promise.resolve();
    await Promise.all([drainWait, attrPromise]);

    if (shouldStop) {
      TextSelector.stopAllObservers();
      fullPageStartPending = false;
      fullPageSession = null;
      resetTranslationState();
      return createStoppedResult(
        `Translation stopped after ${translationData.translatedTexts.length} text nodes`
      );
    }

    const tooltipEnabled = await getTooltipSetting();
    if (tooltipEnabled) {
      Tooltip.enable();
    }

    const initialNodeSet = new Set(initialNodes);
    const remainingNodes = allNodes.filter((node) => !initialNodeSet.has(node));

    if (remainingNodes.length > 0) {
      enqueueNodes(
        fullPageSession,
        remainingNodes,
        'Prefetching remaining page content...',
        { priority: 'low' }
      );
    } else {
      armFullPageSettleTimer(fullPageSession);
    }

    fullPageStartPending = false;
    updateProgress(
      translationData.progress.current,
      translationData.progress.total,
      remainingNodes.length > 0
        ? 'Translation active. Prefetching remaining page...'
        : 'Translation active. Scroll to continue or press Stop.'
    );

    return {
      success: true,
      keepAlive: true,
      message: `Translation active for ${translationData.translatedTexts.length} text nodes`,
    };
  }

  async function translateParagraphMode(sourceLang, targetLang, onProgress) {
    clearFullPageSettleTimer(fullPageSession);
    cleanupParagraphSession();
    TextSelector.stopAllObservers();

    const initialParagraphs = TextSelector.getVisibleParagraphs();

    if (!initialParagraphs.length) {
      return { success: true, message: 'No content to translate' };
    }

    paragraphSession = createParagraphSession(sourceLang, targetLang, onProgress);
    isTranslatingFlag = true;
    isObserverTranslationActive = true;
    shouldStop = false;
    translationState = 'running';
    translationData = {
      originalTexts: [],
      translatedTexts: [],
      sourceLang,
      targetLang,
      mode: 'paragraph',
      progress: {
        current: 0,
        total: 0,
        message: 'Preparing paragraph translation...',
      },
    };
    updateProgress(0, 0, 'Preparing paragraph translation...');

    registerParagraphElements(paragraphSession, initialParagraphs);
    startParagraphObserver(paragraphSession);
    queueParagraphScan(paragraphSession, 'Translating visible paragraphs...');

    return {
      success: true,
      keepAlive: true,
      message: `Tracking ${initialParagraphs.length} visible paragraphs`,
    };
  }

  function restoreOriginalText() {
    isObserverTranslationActive = false;
    cleanupParagraphSession();
    clearFullPageSettleTimer(fullPageSession);

    if (fullPageSession?.mutationTimer) {
      clearTimeout(fullPageSession.mutationTimer);
    }
    fullPageSession = null;

    TextSelector.nodesAll.forEach((node) => {
      const original = TextSelector.originalTexts.get(node);
      if (original && node instanceof Text) {
        node.textContent = original.raw;
      }
    });

    document.querySelectorAll('[data-weblang-original-placeholder]').forEach((el) => {
      const o = el.getAttribute('data-weblang-original-placeholder');
      if (o !== null && o !== '') {
        el.setAttribute('placeholder', o);
      } else {
        el.removeAttribute('placeholder');
      }
      el.removeAttribute('data-weblang-original-placeholder');
    });
    document.querySelectorAll('[data-weblang-original-aria-label]').forEach((el) => {
      const o = el.getAttribute('data-weblang-original-aria-label');
      if (o !== null && o !== '') {
        el.setAttribute('aria-label', o);
      } else {
        el.removeAttribute('aria-label');
      }
      el.removeAttribute('data-weblang-original-aria-label');
    });

    document
      .querySelectorAll('.weblang-translation')
      .forEach((element) => element.remove());

    document.querySelectorAll('[data-weblang-tooltip-source]').forEach((element) => {
      element.removeAttribute('data-weblang-tooltip-source');
      element.removeAttribute('data-weblang-tooltip');
    });

    document.querySelectorAll('[data-weblang-processed], [data-weblang-processing]').forEach((element) => {
      const original = element.getAttribute('data-weblang-original');
      if (original && !TextSelector.nodesAll.has(element)) {
        element.textContent = original;
      }
      element.removeAttribute('data-weblang-processed');
      element.removeAttribute('data-weblang-processing');
      element.removeAttribute('data-weblang-original');
      element.removeAttribute('data-weblang-tooltip');
      element.removeAttribute(PARAGRAPH_ID_ATTR);
    });

    Tooltip.disable();
    TextSelector.stopAllObservers();
    TextSelector.clearAll();

    translationData = {
      originalTexts: [],
      translatedTexts: [],
      sourceLang: 'auto',
      targetLang: 'id',
      mode: 'paragraph',
      progress: {
        current: 0,
        total: 0,
        message: '',
      },
    };

    resetTranslationState();
    return true;
  }

  async function getTooltipSetting() {
    return new Promise((resolve) => {
      try {
        chrome.storage.sync.get(['showOriginalOnHover'], (data) => {
          if (chrome.runtime.lastError) {
            resolve(true);
            return;
          }

          resolve(data.showOriginalOnHover !== false);
        });
      } catch {
        resolve(true);
      }
    });
  }

  function detectLanguage(text) {
    if (text.length < 5) {
      return 'en';
    }

    const patterns = {
      id: /\b(dan|yang|ini|itu|adalah|akan|untuk|dari|dengan|tidak|belum|sudah|juga|harus|karena|jika|saya|kita|mereka|pada|dalam|atau|sebagai|dapat|bisa|sangat|lebih|sama|lain|baru|baik|besar|kecil|hari|tahun|bulan|minggu)\b/gi,
      en: /\b(the|and|that|this|is|will|for|from|with|not|can|should|when|why|how|because|if|while|you|we|they|have|has|been|are|was|were|would|could|might|may|do|does|did)\b/gi,
      ja: /[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FAF]/g,
      zh: /[\u4E00-\u9FAF]/g,
      ko: /[\uAC00-\uD7AF]/g,
      ar: /[\u0600-\u06FF\u0750-\u077F]/g,
      ru: /[а-яё]/gi,
    };

    const scores = {};
    for (const [lang, pattern] of Object.entries(patterns)) {
      const matches = text.match(pattern);
      scores[lang] = matches ? matches.length : 0;
    }

    if (scores.ar > 2) return 'ar';
    if (scores.ja > 0) return 'ja';
    if (scores.ko > 0) return 'ko';
    if (scores.zh > 3) return 'zh';
    if (scores.ru >= 2) return 'ru';

    const maxScore = Math.max(...Object.values(scores));
    if (maxScore === 0) {
      return 'en';
    }

    return Object.keys(scores).find((lang) => scores[lang] === maxScore) || 'en';
  }

  return {
    translateParagraphMode,
    translateFullPageMode,
    restoreOriginalText,
    resetState: resetTranslationState,
    isTranslating: () => isTranslatingFlag,
    stopTranslation: () => {
      const wasPersistentFullPage =
        translationData.mode === 'fullpage' &&
        !fullPageStartPending &&
        !!fullPageSession;
      const wasPersistentParagraph =
        translationData.mode === 'paragraph' &&
        !!paragraphSession;

      shouldStop = true;
      isObserverTranslationActive = false;
      translationState = 'stopping';
      cleanupParagraphSession();
      clearFullPageSettleTimer(fullPageSession);
      if (fullPageSession?.mutationTimer) {
        clearTimeout(fullPageSession.mutationTimer);
      }
      TextSelector.stopAllObservers();
      if (fullPageSession) {
        fullPageSession.pendingNodes.length = 0;
        fullPageSession.backgroundNodes.length = 0;
        fullPageSession.pendingSet.clear();
      }
      updateProgress(
        translationData.progress.current,
        translationData.progress.total,
        'Stopping translation...'
      );
      if (wasPersistentFullPage || wasPersistentParagraph) {
        fullPageSession = null;
        resetTranslationState();
      }
      return {
        success: true,
        finalized: wasPersistentFullPage || wasPersistentParagraph,
        state: translationState,
      };
    },
    getTranslationData: () => translationData,
    getState: () => translationState,
  };
})();
