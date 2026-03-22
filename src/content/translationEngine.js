// Translation Engine â€” Upgraded with Batch API + sessionStorage Cache
// Inspired by XTranslate's page-translator.ts architecture
import { TextSelector } from './textSelector.js';
import { UI } from './ui.js';
import { Tooltip } from './tooltip.js';

export const TranslationEngine = (() => {
  let isTranslatingFlag = false;
  let isObserverTranslationActive = false;
  let shouldStop = false;
  let _applyingTranslation = false;
  let translationData = {
    originalTexts: [],
    translatedTexts: [],
    sourceLang: 'auto',
    targetLang: 'id',
    mode: 'paragraph',
    progress: {
      current: 0,
      total: 0,
      message: ''
    }
  };
  
  // Cache constants
  const CACHE_PREFIX = 'wl_';
  const BATCH_CHAR_LIMIT = 4500; // Stay under 5000 for safety

  function updateProgress(current, total, message = 'Translating') {
    translationData.progress = {
      current: Number(current) || 0,
      total: Number(total) || 0,
      message: message || 'Translating'
    };
    if (total > 0 && current < total) {
      UI.showProgress(current, total, message);
      return;
    }
    UI.showProgress(total || 0, total || 0, message);
  }

  function resetTranslationState() {
    isTranslatingFlag = false;
    shouldStop = false;
    updateProgress(0, 0, '');
  }
  
  // --- Cache Functions (sessionStorage, like XTranslate's MD5 approach) ---
  
  function getCacheKey(text, from, to) {
    // 53-bit hash using two independent 32-bit Murmur-style accumulators,
    // greatly reducing the collision probability compared to a single 32-bit hash.
    const str = `${from}_${to}_${text}`;
    let h1 = 0xdeadbeef;
    let h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    const lo = h1 >>> 0;
    const hi = (h2 >>> 0) & 0x1fffff;
    return `${CACHE_PREFIX}${(hi * 4294967296 + lo).toString(36)}`;
  }
  
  function getCached(text, from, to) {
    try {
      const key = getCacheKey(text, from, to);
      return sessionStorage.getItem(key);
    } catch { return null; }
  }
  
  function setCache(text, from, to, translation) {
    try {
      const key = getCacheKey(text, from, to);
      sessionStorage.setItem(key, translation);
    } catch { /* sessionStorage full, ignore */ }
  }
  
  function setCacheBatch(texts, translations, from, to) {
    queueMicrotask(() => {
      texts.forEach((text, i) => {
        if (text && translations[i]) {
          setCache(text, from, to, translations[i]);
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
      applyFn(entry, translation);
      applied++;
    }
    return applied;
  }
  
  // --- Smart Text Splitting (using Intl.Segmenter where available) ---
  
  function splitTextSmart(text, maxLen = BATCH_CHAR_LIMIT) {
    if (!text || text.length <= maxLen) return [text];
    
    // Try Intl.Segmenter for sentence-level splitting (like XTranslate)
    if (typeof Intl !== 'undefined' && Intl.Segmenter) {
      try {
        const segmenter = new Intl.Segmenter(undefined, { granularity: 'sentence' });
        const segments = Array.from(segmenter.segment(text), ({ segment }) => segment).filter(Boolean);
        
        if (segments.length > 1) {
          const chunks = [];
          let buffer = '';
          
          for (const segment of segments) {
            if (segment.length > maxLen) {
              if (buffer) { chunks.push(buffer); buffer = ''; }
              // Split oversized segment by words
              chunks.push(...splitByWords(segment, maxLen));
              continue;
            }
            if ((buffer + segment).length > maxLen) {
              if (buffer) chunks.push(buffer);
              buffer = '';
            }
            buffer += segment;
          }
          if (buffer) chunks.push(buffer);
          
          return chunks.filter(c => c.trim().length > 0);
        }
      } catch { /* Intl.Segmenter not supported, fallback */ }
    }
    
    // Fallback: split by sentence regex
    const sentences = text.split(/([.!?]+\s+)/);
    const chunks = [];
    let current = '';
    
    for (const sentence of sentences) {
      if ((current + sentence).length <= maxLen) {
        current += sentence;
      } else {
        if (current) chunks.push(current.trim());
        if (sentence.length > maxLen) {
          chunks.push(...splitByWords(sentence, maxLen));
          current = '';
        } else {
          current = sentence;
        }
      }
    }
    if (current) chunks.push(current.trim());
    return chunks.filter(c => c.length > 0);
  }
  
  function splitByWords(text, maxLen) {
    const words = text.split(' ');
    const chunks = [];
    let current = '';
    for (const word of words) {
      if ((current + ' ' + word).length <= maxLen) {
        current += (current ? ' ' : '') + word;
      } else {
        if (current) chunks.push(current);
        current = word;
      }
    }
    if (current) chunks.push(current);
    return chunks;
  }
  
  // --- Batch Translation ---
  
  // Pack multiple texts into batches respecting char limit
  function packIntoBatches(texts, maxChars = BATCH_CHAR_LIMIT) {
    const batches = [];
    let currentBatch = [];
    let currentLen = 0;
    
    for (const text of texts) {
      if (text.length > maxChars) {
        // Text too long â€” split it first, then add pieces
        if (currentBatch.length) {
          batches.push(currentBatch);
          currentBatch = [];
          currentLen = 0;
        }
        batches.push([text]); // Let the API handle it
        continue;
      }
      
      if (currentLen + text.length > maxChars) {
        if (currentBatch.length) batches.push(currentBatch);
        currentBatch = [];
        currentLen = 0;
      }
      
      currentBatch.push(text);
      currentLen += text.length;
    }
    
    if (currentBatch.length) batches.push(currentBatch);
    return batches;
  }
  
  // Send batch translation request to background
  async function translateBatch(texts, fromLang, toLang) {
    if (!texts || texts.length === 0) return [];
    
    // Separator for joining/splitting texts in batch
    const SEPARATOR = '\n\u200B\n'; // Use zero-width space as unique separator
    const joinedText = texts.join(SEPARATOR);
    
    try {
      const response = await new Promise((resolve) => {
        chrome.runtime.sendMessage(
          {
            type: 'TRANSLATE_BATCH',
            text: joinedText,
            from: fromLang,
            to: toLang,
            count: texts.length
          },
          (resp) => {
            if (chrome.runtime.lastError) {
              resolve({ success: false, error: chrome.runtime.lastError.message });
            } else {
              resolve(resp || { success: false, error: 'No response' });
            }
          }
        );
      });
      
      if (response.success && response.translations) {
        const translated = response.translations;
        // Split the joined translation back
        const parts = translated.split(SEPARATOR);
        
        // If split gives us the same count, we're good
        if (parts.length === texts.length) {
          return parts;
        }
        
        // Fallback: try to match by rough proportion
        if (parts.length === 1) {
          // Single translation returned, try splitting by line
          const lines = translated.split('\n').filter(l => l.trim());
          if (lines.length === texts.length) return lines;
          // Give up, return single translation for first text
          return [translated, ...Array(texts.length - 1).fill(null)];
        }
        
        return parts;
      }
    } catch (err) {
      console.error('[TranslationEngine] Batch translation failed:', err);
    }
    
    return Array(texts.length).fill(null);
  }
  
  // Single text translation (fallback)
  async function translateSingle(text, fromLang, toLang) {
    if (!text || text.trim().length < 2) return null;
    
    try {
      const response = await new Promise((resolve) => {
        chrome.runtime.sendMessage(
          { type: 'TRANSLATE_TEXT', text: text.trim(), from: fromLang, to: toLang },
          (resp) => {
            if (chrome.runtime.lastError) {
              resolve({ success: false });
            } else {
              resolve(resp || { success: false });
            }
          }
        );
      });
      
      if (response.success && response.translation &&
          response.translation !== text && response.translation.length > 0) {
        return response.translation;
      }
    } catch (err) {
      console.error('[TranslationEngine] Single translation failed:', err);
    }
    return null;
  }
  
  // --- Full Page Translation (Upgraded) ---
  
  async function translateFullPageMode(sourceLang, targetLang, onProgress) {
    
    // Collect all text nodes
    const allNodes = TextSelector.collectAndImport();
    if (allNodes.length === 0) {
      return { success: true, message: 'No content to translate' };
    }
    
    isTranslatingFlag = true;
    isObserverTranslationActive = true;
    shouldStop = false;
    translationData = {
      originalTexts: [],
      translatedTexts: [],
      sourceLang,
      targetLang,
      mode: 'fullpage',
      progress: {
        current: 0,
        total: allNodes.length,
        message: 'Preparing page translation...'
      }
    };
    updateProgress(0, allNodes.length, 'Preparing page translation...');
    
    // Start viewport observer for progressive translation
    TextSelector.startViewportObserver(allNodes);
    
    // Translate ALL existing nodes first, BEFORE starting MutationObserver.
    // This prevents an infinite loop where our own DOM writes re-trigger the
    // observer, which collects the replacement text node (childList mutation),
    // which gets re-translated, ad infinitum.
    await translateNodeBatch(allNodes, sourceLang, targetLang, onProgress);
    
    // Only NOW start monitoring for genuinely new dynamic content.
    // We also debounce and guard against self-triggered mutations.
    let mutationQueue = [];
    let mutationTimer = null;
    TextSelector.startMutationObserver();
    TextSelector.setOnNewNodes((newNodes) => {
      if (_applyingTranslation || !isObserverTranslationActive || shouldStop) return;
      mutationQueue.push(...newNodes);
      if (mutationTimer) clearTimeout(mutationTimer);
      mutationTimer = setTimeout(async () => {
        const batch = mutationQueue.splice(0);
        if (batch.length > 0 && isObserverTranslationActive && !shouldStop) {
          await translateNodeBatch(batch, sourceLang, targetLang);
        }
      }, 300);
    });
    
    // Enable mouseover tooltip
    const tooltipEnabled = await getTooltipSetting();
    if (tooltipEnabled) {
      Tooltip.enable();
    }
    
    resetTranslationState();
    
    return {
      success: true,
      message: `Translated ${translationData.translatedTexts.length} text nodes`
    };
  }
  
  // Core batch translation logic for nodes
  async function translateNodeBatch(nodes, sourceLang, targetLang, onProgress) {
    // Separate cached vs uncached
    const pendingEntriesByText = new Map();
    const textsToTranslate = [];
    const nodeTextMap = []; // { node, text, cached }
    
    for (const node of nodes) {
      if (shouldStop) break;
      
      const origData = TextSelector.originalTexts.get(node);
      const text = origData ? origData.trimmed : (node.textContent || '').trim();
      if (!text || text.length < 2) continue;
      
      // Check cache first
      const cached = getCached(text, sourceLang, targetLang);
      if (cached) {
        nodeTextMap.push({ node, text, translation: cached, cached: true });
      } else {
        const entry = { node, text, translation: null, cached: false };
        nodeTextMap.push(entry);
        if (!pendingEntriesByText.has(text)) {
          pendingEntriesByText.set(text, []);
          textsToTranslate.push(text);
        }
        pendingEntriesByText.get(text).push(entry);
      }
    }
    
    // Apply cached translations immediately
    let translated = 0;
    const total = nodeTextMap.length;
    
    for (const item of nodeTextMap) {
      if (item.cached && item.translation) {
        applyTranslation(item.node, item.translation, item.text);
        translated++;
      }
    }
    
    if (onProgress && translated > 0) {
      onProgress(translated, total, `Applied ${translated} cached translations`);
    }
    updateProgress(translated, total, translated > 0 ? `Applied ${translated} cached translations` : 'Preparing translation...');
    
    // Batch translate uncached texts
    if (textsToTranslate.length > 0) {
      const batches = packIntoBatches(textsToTranslate);
      let batchIdx = 0;
      
      for (const batch of batches) {
        if (shouldStop) break;
        
        // Yield to main thread between batches to keep UI responsive
        await new Promise(r => setTimeout(r, 0));
        
        batchIdx++;
        if (onProgress) {
          onProgress(translated, total, `Translating batch ${batchIdx}/${batches.length}`);
        }
        updateProgress(translated, total, `Translating batch ${batchIdx}/${batches.length}...`);
        
        const translations = await translateBatch(batch, sourceLang, targetLang);
        
        // If batch failed, try individual translations
        let results;
        if (!translations || translations.every(t => !t)) {
          results = [];
          for (const text of batch) {
            if (shouldStop) break;
            const result = await translateSingle(text, sourceLang, targetLang);
            results.push(result);
          }
        } else {
          results = translations;
        }
        
        // Cache the results
        setCacheBatch(batch, results, sourceLang, targetLang);
        
        // Apply translations
        for (let i = 0; i < batch.length; i++) {
          const translation = results[i];
          if (!translation || !translation.trim()) continue;

          translated += applySharedTranslation(
            pendingEntriesByText.get(batch[i]) || [],
            translation,
            (entry, nextTranslation) => applyTranslation(entry.node, nextTranslation, entry.text)
          );
        }
        
        if (onProgress) {
          onProgress(translated, total, `Translated ${translated}/${total}`);
        }
        updateProgress(translated, total, `Translated ${translated}/${total}`);
      }
    }
  }
  
  // Apply translation to a DOM node
  // Sets _applyingTranslation guard so MutationObserver ignores our writes.
  function applyTranslation(node, translation, originalText) {
    if (!node || !translation) return;
    
    if (node instanceof Text) {
      // Preserve leading/trailing whitespace
      const raw = TextSelector.originalTexts.get(node)?.raw || node.textContent || '';
      const trimmed = raw.trim();
      const leadingSpaces = raw.slice(0, raw.indexOf(trimmed));
      const trailingSpaces = raw.slice(leadingSpaces.length + trimmed.length);
      
      // Guard: tell MutationObserver to ignore our DOM writes
      _applyingTranslation = true;
      node.textContent = `${leadingSpaces}${translation}${trailingSpaces}`;
      
      // Set tooltip attributes on parent
      const parent = node.parentElement;
      if (parent) {
        parent.setAttribute('data-weblang-tooltip', '');
        parent.setAttribute('data-weblang-original', originalText);
        parent.setAttribute('data-weblang-processed', 'true');
        
        translationData.originalTexts.push(originalText);
        translationData.translatedTexts.push(translation);
      }
      _applyingTranslation = false;
    }
  }
  
  // --- Paragraph Mode Translation ---
  
  async function translateParagraphMode(sourceLang, targetLang, onProgress) {
    
    const paragraphs = TextSelector.getVisibleParagraphs();
    if (paragraphs.length === 0) {
      return { success: true, message: 'No content to translate' };
    }
    
    isTranslatingFlag = true;
    shouldStop = false;
    translationData = {
      originalTexts: [],
      translatedTexts: [],
      sourceLang,
      targetLang,
      mode: 'paragraph',
      progress: {
        current: 0,
        total: paragraphs.length,
        message: 'Preparing paragraph translation...'
      }
    };
    updateProgress(0, paragraphs.length, 'Preparing paragraph translation...');
    
    let translated = 0;
    const total = paragraphs.length;
    
    // Collect all paragraph texts and check cache
    const paraTexts = paragraphs.map(p => p.textContent?.trim() || '');
    const uncachedTexts = [];
    const uncachedGroups = new Map();
    const cachedResults = new Array(paraTexts.length).fill(null);
    
    for (let i = 0; i < paraTexts.length; i++) {
      const text = paraTexts[i];
      if (!text) continue;
      
      const cached = getCached(text, sourceLang, targetLang);
      if (cached) {
        cachedResults[i] = cached;
      } else {
        if (!uncachedGroups.has(text)) {
          uncachedGroups.set(text, []);
          uncachedTexts.push(text);
        }
        uncachedGroups.get(text).push(i);
      }
    }
    
    // Apply cached paragraphs immediately
    for (let i = 0; i < paraTexts.length; i++) {
      if (shouldStop) break;
      if (cachedResults[i]) {
        await UI.injectTranslation(paragraphs[i], cachedResults[i], 'after');
        TextSelector.markAsProcessed(paragraphs[i], paraTexts[i]);
        translationData.originalTexts.push(paraTexts[i]);
        translationData.translatedTexts.push(cachedResults[i]);
        translated++;
      }
    }
    
    if (onProgress && translated > 0) {
      onProgress(translated, total, `Applied ${translated} cached translations`);
    }
    updateProgress(translated, total, translated > 0 ? `Applied ${translated} cached translations` : 'Preparing translation...');
    
    // Translate uncached paragraphs in batches
    if (uncachedTexts.length > 0) {
      const batches = packIntoBatches(uncachedTexts);
      let textIdx = 0;
      
      for (const batch of batches) {
        if (shouldStop) break;
        
        // Yield to main thread between batches to keep UI responsive
        await new Promise(r => setTimeout(r, 0));
        
        if (onProgress) {
          onProgress(translated, total, `Translating paragraphs...`);
        }
        updateProgress(translated, total, `Translating batch ${Math.ceil((textIdx + 1) / Math.max(1, batch.length))}/${batches.length}...`);
        
        const translations = await translateBatch(batch, sourceLang, targetLang);
        
        let results;
        if (!translations || translations.every(t => !t)) {
          results = [];
          for (const text of batch) {
            if (shouldStop) break;
            const result = await translateSingle(text, sourceLang, targetLang);
            results.push(result);
          }
        } else {
          results = translations;
        }
        
        // Cache and apply
        setCacheBatch(batch, results, sourceLang, targetLang);
        
        for (let i = 0; i < batch.length; i++) {
          const translation = results[i];

          if (translation && translation !== batch[i]) {
            const indices = uncachedGroups.get(batch[i]) || [];
            for (const globalIdx of indices) {
              await UI.injectTranslation(paragraphs[globalIdx], translation, 'after');
              TextSelector.markAsProcessed(paragraphs[globalIdx], batch[i]);
              translationData.originalTexts.push(batch[i]);
              translationData.translatedTexts.push(translation);
              translated++;
            }
          }
        }
        
        textIdx += batch.length;
        
        if (onProgress) {
          onProgress(translated, total, `Translated ${translated}/${total} paragraphs`);
        }
        updateProgress(translated, total, `Translated ${translated}/${total} paragraphs`);
      }
    }
    
    resetTranslationState();
    
    return {
      success: true,
      message: `Translated ${translated} of ${total} paragraphs`
    };
  }
  
  // --- Restore Original Text ---
  
  function restoreOriginalText() {
    isObserverTranslationActive = false;

    // Restore text nodes using stored original texts
    TextSelector.nodesAll.forEach(node => {
      const origData = TextSelector.originalTexts.get(node);
      if (origData && node instanceof Text) {
        node.textContent = origData.raw;
      }
    });
    
    // Remove translation highlights (paragraph mode)
    const translationElements = document.querySelectorAll('.weblang-translation');
    translationElements.forEach(el => el.remove());
    
    // Remove processed attributes
    const processedElements = document.querySelectorAll('[data-weblang-processed]');
    processedElements.forEach(el => {
      const original = el.getAttribute('data-weblang-original');
      if (original && !TextSelector.nodesAll.has(el)) {
        // Only restore if we haven't handled it via nodesAll
        el.textContent = original;
      }
      el.removeAttribute('data-weblang-processed');
      el.removeAttribute('data-weblang-original');
      el.removeAttribute('data-weblang-tooltip');
    });
    
    // Disable tooltip
    Tooltip.disable();
    
    // Stop observers
    TextSelector.stopAllObservers();
    TextSelector.clearAll();
    
    // Clear translation data
    translationData = {
      originalTexts: [],
      translatedTexts: [],
      sourceLang: 'auto',
      targetLang: 'id',
      mode: 'paragraph',
      progress: {
        current: 0,
        total: 0,
        message: ''
      }
    };
    resetTranslationState();
    return true;
  }
  
  // --- Tooltip Setting ---
  
  async function getTooltipSetting() {
    return new Promise((resolve) => {
      try {
        chrome.storage.sync.get(['showOriginalOnHover'], (data) => {
          if (chrome.runtime.lastError) {
            resolve(true); // Default to enabled
          } else {
            resolve(data.showOriginalOnHover !== false); // Default to enabled
          }
        });
      } catch {
        resolve(true);
      }
    });
  }
  
  // --- Language Detection (kept for compatibility) ---
  
  function detectLanguage(text) {
    if (text.length < 5) return 'en';
    const patterns = {
      id: /\b(dan|yang|ini|itu|adalah|akan|untuk|dari|dengan|tidak|belum|sudah|juga|harus|karena|jika|saya|kita|mereka|pada|dalam|atau|sebagai|dapat|bisa|sangat|lebih|sama|lain|baru|baik|besar|kecil|hari|tahun|bulan|minggu)\b/gi,
      en: /\b(the|and|that|this|is|will|for|from|with|not|can|should|when|why|how|because|if|while|you|we|they|have|has|been|are|was|were|would|could|might|may|do|does|did)\b/gi,
      ja: /[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FAF]/g,
      zh: /[\u4E00-\u9FAF]/g,
      ko: /[\uAC00-\uD7AF]/g,
      ar: /[\u0600-\u06FF\u0750-\u077F]/g,
      ru: /[Ð°-ÑÑ‘]/gi,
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
    if (maxScore === 0) return 'en';
    return Object.keys(scores).find(lang => scores[lang] === maxScore) || 'en';
  }
  
  // Public API
  return {
    translateParagraphMode,
    translateFullPageMode,
    restoreOriginalText,
    resetState: resetTranslationState,
    
    isTranslating: () => isTranslatingFlag,
    stopTranslation: () => {
      shouldStop = true;
      isObserverTranslationActive = false;
      updateProgress(
        translationData.progress.current,
        translationData.progress.total,
        'Stopping translation...'
      );
    },
    getTranslationData: () => translationData,
    
    detectLanguage,
    splitTextSmart
  };
})();

