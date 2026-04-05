import { TextSelector } from './textSelector.js';
import { UI } from './ui.js';
import { Tooltip } from './tooltip.js';

export const TranslationEngine = (() => {
  const CACHE_PREFIX = 'wl_';
  const BATCH_CHAR_LIMIT = 4500;
  const FULLPAGE_BUFFER_TOP_PX = 120;
  const FULLPAGE_BUFFER_BOTTOM_RATIO = 0.85;
  const FULLPAGE_BATCH_NODE_LIMIT = 80;
  const FULLPAGE_MUTATION_DEBOUNCE_MS = 180;

  let isTranslatingFlag = false;
  let isObserverTranslationActive = false;
  let shouldStop = false;
  let applyingTranslation = false;
  let fullPageSession = null;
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

  function getCacheKey(text, from, to) {
    const str = `${from}_${to}_${text}`;
    let h1 = 0xdeadbeef;
    let h2 = 0x41c6ce57;

    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }

    h1 =
      Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^
      Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 =
      Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^
      Math.imul(h1 ^ (h1 >>> 13), 3266489909);

    const lo = h1 >>> 0;
    const hi = (h2 >>> 0) & 0x1fffff;
    return `${CACHE_PREFIX}${(hi * 4294967296 + lo).toString(36)}`;
  }

  function getCached(text, from, to) {
    try {
      return sessionStorage.getItem(getCacheKey(text, from, to));
    } catch {
      return null;
    }
  }

  function setCache(text, from, to, translation) {
    try {
      sessionStorage.setItem(getCacheKey(text, from, to), translation);
    } catch {
      // Ignore storage quota issues.
    }
  }

  function setCacheBatch(texts, translations, from, to) {
    queueMicrotask(() => {
      texts.forEach((text, index) => {
        if (text && translations[index]) {
          setCache(text, from, to, translations[index]);
        }
      });
    });
  }

  function applySharedTranslation(entries, translation, applyFn) {
    if (!translation || !entries?.length) {
      return 0;
    }

    let applied = 0;
    for (const entry of entries) {
      if (entry.translation) {
        continue;
      }

      entry.translation = translation;
      if (applyFn(entry, translation)) {
        applied++;
      }
    }

    return applied;
  }

  function splitTextSmart(text, maxLen = BATCH_CHAR_LIMIT) {
    if (!text || text.length <= maxLen) {
      return [text];
    }

    if (typeof Intl !== 'undefined' && Intl.Segmenter) {
      try {
        const segmenter = new Intl.Segmenter(undefined, { granularity: 'sentence' });
        const segments = Array.from(segmenter.segment(text), ({ segment }) => segment).filter(Boolean);

        if (segments.length > 1) {
          const chunks = [];
          let buffer = '';

          for (const segment of segments) {
            if (segment.length > maxLen) {
              if (buffer) {
                chunks.push(buffer);
                buffer = '';
              }
              chunks.push(...splitByWords(segment, maxLen));
              continue;
            }

            if ((buffer + segment).length > maxLen) {
              if (buffer) {
                chunks.push(buffer);
              }
              buffer = '';
            }

            buffer += segment;
          }

          if (buffer) {
            chunks.push(buffer);
          }

          return chunks.filter((chunk) => chunk.trim().length > 0);
        }
      } catch {
        // Fallback to regex splitting.
      }
    }

    const sentences = text.split(/([.!?]+\s+)/);
    const chunks = [];
    let current = '';

    for (const sentence of sentences) {
      if ((current + sentence).length <= maxLen) {
        current += sentence;
        continue;
      }

      if (current) {
        chunks.push(current.trim());
      }

      if (sentence.length > maxLen) {
        chunks.push(...splitByWords(sentence, maxLen));
        current = '';
      } else {
        current = sentence;
      }
    }

    if (current) {
      chunks.push(current.trim());
    }

    return chunks.filter((chunk) => chunk.length > 0);
  }

  function splitByWords(text, maxLen) {
    const words = text.split(' ');
    const chunks = [];
    let current = '';

    for (const word of words) {
      if ((current + ' ' + word).length <= maxLen) {
        current += (current ? ' ' : '') + word;
        continue;
      }

      if (current) {
        chunks.push(current);
      }
      current = word;
    }

    if (current) {
      chunks.push(current);
    }

    return chunks;
  }

  function packIntoBatches(texts, maxChars = BATCH_CHAR_LIMIT) {
    const batches = [];
    let currentBatch = [];
    let currentLen = 0;

    for (const text of texts) {
      if (text.length > maxChars) {
        if (currentBatch.length) {
          batches.push(currentBatch);
          currentBatch = [];
          currentLen = 0;
        }
        batches.push([text]);
        continue;
      }

      if (currentLen + text.length > maxChars) {
        if (currentBatch.length) {
          batches.push(currentBatch);
        }
        currentBatch = [];
        currentLen = 0;
      }

      currentBatch.push(text);
      currentLen += text.length;
    }

    if (currentBatch.length) {
      batches.push(currentBatch);
    }

    return batches;
  }

  async function translateBatch(texts, fromLang, toLang) {
    if (!texts?.length) {
      return [];
    }

    const separator = '\n\u200B\n';
    const joinedText = texts.join(separator);

    try {
      const response = await new Promise((resolve) => {
        chrome.runtime.sendMessage(
          {
            type: 'TRANSLATE_BATCH',
            text: joinedText,
            from: fromLang,
            to: toLang,
            count: texts.length,
          },
          (resp) => {
            if (chrome.runtime.lastError) {
              resolve({ success: false, error: chrome.runtime.lastError.message });
              return;
            }

            resolve(resp || { success: false, error: 'No response' });
          }
        );
      });

      if (response.success && response.translations) {
        const translated = response.translations;
        const parts = translated.split(separator);

        if (parts.length === texts.length) {
          return parts;
        }

        if (parts.length === 1) {
          const lines = translated.split('\n').filter((line) => line.trim());
          if (lines.length === texts.length) {
            return lines;
          }

          return [translated, ...Array(texts.length - 1).fill(null)];
        }

        return parts;
      }
    } catch (error) {
      console.error('[TranslationEngine] Batch translation failed:', error);
    }

    return Array(texts.length).fill(null);
  }

  async function translateSingle(text, fromLang, toLang) {
    if (!text || text.trim().length < 2) {
      return null;
    }

    try {
      const response = await new Promise((resolve) => {
        chrome.runtime.sendMessage(
          { type: 'TRANSLATE_TEXT', text: text.trim(), from: fromLang, to: toLang },
          (resp) => {
            if (chrome.runtime.lastError) {
              resolve({ success: false });
              return;
            }

            resolve(resp || { success: false });
          }
        );
      });

      if (
        response.success &&
        response.translation &&
        response.translation !== text &&
        response.translation.length > 0
      ) {
        return response.translation;
      }
    } catch (error) {
      console.error('[TranslationEngine] Single translation failed:', error);
    }

    return null;
  }

  function createFullPageSession(sourceLang, targetLang, onProgress) {
    return {
      sourceLang,
      targetLang,
      onProgress,
      knownNodes: new Set(),
      pendingNodes: [],
      pendingSet: new Set(),
      translatingNodes: new Set(),
      translatedNodes: new WeakSet(),
      failedNodes: new WeakSet(),
      drainPromise: null,
      mutationBuffer: [],
      mutationTimer: null,
    };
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

  function enqueueNodes(session, nodes, message = 'Queued visible content for translation...') {
    let added = 0;

    for (const node of nodes) {
      if (!isQueueEligible(session, node)) {
        continue;
      }

      session.pendingSet.add(node);
      session.pendingNodes.push(node);
      added++;
    }

    if (added > 0) {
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
        session.pendingNodes.length > 0 &&
        isObserverTranslationActive &&
        !shouldStop
      ) {
        const batchNodes = [];

        while (
          batchNodes.length < FULLPAGE_BATCH_NODE_LIMIT &&
          session.pendingNodes.length > 0
        ) {
          const node = session.pendingNodes.shift();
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

    const batches = packIntoBatches(textsToTranslate);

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

      const translations = await translateBatch(batch, sourceLang, targetLang);
      let results = translations;

      if (!translations || translations.every((translation) => !translation)) {
        results = [];
        for (const text of batch) {
          if (shouldStop) {
            break;
          }
          results.push(await translateSingle(text, sourceLang, targetLang));
        }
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
      parent.setAttribute('data-weblang-tooltip', '');
      parent.setAttribute('data-weblang-original', originalText);
      parent.setAttribute('data-weblang-processed', 'true');
    }

    translationData.originalTexts.push(originalText);
    translationData.translatedTexts.push(translation);
    applyingTranslation = false;
    return true;
  }

  async function translateFullPageMode(sourceLang, targetLang, onProgress) {
    TextSelector.stopAllObservers();
    TextSelector.nodesInViewport.clear();
    fullPageSession = createFullPageSession(sourceLang, targetLang, onProgress);
    fullPageStartPending = true;

    const allNodes = TextSelector.collectAndImport();
    if (!allNodes.length) {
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
    updateFullPageProgress(fullPageSession, 'Scanning visible content...');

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

    if (fullPageSession.drainPromise) {
      await fullPageSession.drainPromise;
    }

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

    fullPageStartPending = false;
    updateProgress(
      translationData.progress.current,
      translationData.progress.total,
      'Translation active. Scroll to continue or press Stop.'
    );

    return {
      success: true,
      keepAlive: true,
      message: `Translation active for ${translationData.translatedTexts.length} text nodes`,
    };
  }

  async function translateParagraphMode(sourceLang, targetLang, onProgress) {
    const paragraphs = TextSelector.getVisibleParagraphs();
    if (!paragraphs.length) {
      return { success: true, message: 'No content to translate' };
    }

    isTranslatingFlag = true;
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
        total: paragraphs.length,
        message: 'Preparing paragraph translation...',
      },
    };
    updateProgress(0, paragraphs.length, 'Preparing paragraph translation...');

    let translated = 0;
    const total = paragraphs.length;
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

      await UI.injectTranslation(paragraphs[i], cachedResults[i], 'after');
      TextSelector.markAsProcessed(paragraphs[i], paraTexts[i]);
      translationData.originalTexts.push(paraTexts[i]);
      translationData.translatedTexts.push(cachedResults[i]);
      translated++;
    }

    if (translated > 0) {
      onProgress?.(translated, total, `Applied ${translated} cached translations`);
      updateProgress(translated, total, `Applied ${translated} cached translations`);
    }

    if (uncachedTexts.length > 0) {
      const batches = packIntoBatches(uncachedTexts);
      let textIndex = 0;

      for (const batch of batches) {
        if (shouldStop) {
          break;
        }

        await yieldToMainThread();
        onProgress?.(translated, total, 'Translating paragraphs...');
        updateProgress(
          translated,
          total,
          `Translating batch ${Math.ceil((textIndex + 1) / Math.max(1, batch.length))}/${batches.length}...`
        );

        const translations = await translateBatch(batch, sourceLang, targetLang);
        let results = translations;

        if (!translations || translations.every((translation) => !translation)) {
          results = [];
          for (const text of batch) {
            if (shouldStop) {
              break;
            }
            results.push(await translateSingle(text, sourceLang, targetLang));
          }
        }

        setCacheBatch(batch, results, sourceLang, targetLang);

        for (let i = 0; i < batch.length; i++) {
          const translation = results[i];
          if (!translation || translation === batch[i]) {
            continue;
          }

          const indices = uncachedGroups.get(batch[i]) || [];
          for (const globalIndex of indices) {
            await UI.injectTranslation(paragraphs[globalIndex], translation, 'after');
            TextSelector.markAsProcessed(paragraphs[globalIndex], batch[i]);
            translationData.originalTexts.push(batch[i]);
            translationData.translatedTexts.push(translation);
            translated++;
          }
        }

        textIndex += batch.length;
        onProgress?.(translated, total, `Translated ${translated}/${total} paragraphs`);
        updateProgress(translated, total, `Translated ${translated}/${total} paragraphs`);
      }
    }

    if (shouldStop) {
      resetTranslationState();
      return createStoppedResult(
        `Translation stopped after ${translated} of ${total} paragraphs`
      );
    }

    resetTranslationState();

    return {
      success: true,
      message: `Translated ${translated} of ${total} paragraphs`,
    };
  }

  function restoreOriginalText() {
    isObserverTranslationActive = false;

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

    document
      .querySelectorAll('.weblang-translation')
      .forEach((element) => element.remove());

    document.querySelectorAll('[data-weblang-processed]').forEach((element) => {
      const original = element.getAttribute('data-weblang-original');
      if (original && !TextSelector.nodesAll.has(element)) {
        element.textContent = original;
      }
      element.removeAttribute('data-weblang-processed');
      element.removeAttribute('data-weblang-original');
      element.removeAttribute('data-weblang-tooltip');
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

      shouldStop = true;
      isObserverTranslationActive = false;
      translationState = 'stopping';
      if (fullPageSession?.mutationTimer) {
        clearTimeout(fullPageSession.mutationTimer);
      }
      TextSelector.stopAllObservers();
      if (fullPageSession) {
        fullPageSession.pendingNodes.length = 0;
        fullPageSession.pendingSet.clear();
      }
      updateProgress(
        translationData.progress.current,
        translationData.progress.total,
        'Stopping translation...'
      );
      if (wasPersistentFullPage) {
        fullPageSession = null;
        resetTranslationState();
      }
      return {
        success: true,
        finalized: wasPersistentFullPage,
        state: translationState,
      };
    },
    getTranslationData: () => translationData,
    getState: () => translationState,
    detectLanguage,
    splitTextSmart,
  };
})();
