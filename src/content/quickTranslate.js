import { UI } from './ui.js';
import { TTS } from './tts.js';
import { getColorScheme } from '../common/colorSchemes.js';
import { isExtensionContextValid } from '../common/extensionContext.js';
import { DEFAULT_SOURCE_LANG, DEFAULT_TARGET_LANG } from '../common/storage.js';

let isQuickTranslateEnabled = false;
const RETRY_DELAYS = [350, 900];

// ── Injected styles ───────────────────────────────────────────────
function ensureStyles() {
  if (document.getElementById('weblang-quick-animations')) return;

  const style = document.createElement('style');
  style.id = 'weblang-quick-animations';
  style.textContent = `
    @keyframes wl-fadeInUp {
      from { opacity: 0; transform: translateY(10px) scale(0.95); }
      to   { opacity: 1; transform: translateY(0) scale(1); }
    }
    @keyframes wl-trigger-pop {
      0%   { transform: scale(0); opacity: 0; }
      70%  { transform: scale(1.15); }
      100% { transform: scale(1); opacity: 1; }
    }
    @keyframes wl-spin {
      from { transform: rotate(0deg); }
      to   { transform: rotate(360deg); }
    }
    .weblang-quick-spinner {
      width: 16px; height: 16px;
      border: 2px solid rgba(31,41,55,0.15);
      border-top-color: currentColor;
      border-radius: 50%;
      animation: wl-spin 0.8s linear infinite;
      flex: 0 0 auto;
    }
    .weblang-qt-trigger {
      position: fixed;
      z-index: 2147483647;
      width: 28px; height: 28px;
      border-radius: 50%;
      border: none;
      cursor: pointer;
      display: flex; align-items: center; justify-content: center;
      background: #F59E3A;
      color: #111827;
      animation: wl-trigger-pop 0.25s ease-out;
      transition: background 0.15s, transform 0.15s;
      padding: 0;
    }
    .weblang-qt-trigger:hover {
      background: #e18926;
      transform: scale(1.12);
    }
    .weblang-qt-trigger:active { transform: scale(0.95); }
    .weblang-quick-popup button:hover { transform: translateY(-1px); }
    .weblang-quick-popup button[data-action="close"]:hover {
      background: rgba(0,0,0,0.08) !important;
    }
    .weblang-quick-content::-webkit-scrollbar { width: 8px; }
    .weblang-quick-content::-webkit-scrollbar-thumb {
      background: rgba(31,41,55,0.18); border-radius: 999px;
    }
    .weblang-quick-content::-webkit-scrollbar-track {
      background: rgba(255,255,255,0.08);
    }
  `;
  document.head.appendChild(style);
}

function getLoadingMarkup(color) {
  return `<div class="weblang-quick-loading" style="display:flex;align-items:center;gap:10px;color:${color}"><span class="weblang-quick-spinner"></span><span>Translating...</span></div>`;
}

// ── Positioning helpers ───────────────────────────────────────────
function getSelectionAnchor(mouseEvent) {
  try {
    const sel = window.getSelection();
    if (sel?.rangeCount) {
      const range = sel.getRangeAt(0);
      const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0 || r.height > 0);
      const target = rects[rects.length - 1] || range.getBoundingClientRect();
      if (target && (target.width > 0 || target.height > 0)) {
        return { left: target.left, right: target.right, top: target.top, bottom: target.bottom, midX: target.left + target.width / 2 };
      }
    }
  } catch { /* fallback to pointer */ }

  const cx = mouseEvent?.clientX ?? window.innerWidth / 2;
  const cy = mouseEvent?.clientY ?? window.innerHeight / 2;
  return { left: cx, right: cx, top: cy, bottom: cy, midX: cx };
}

function positionNear(element, anchor) {
  if (!element || !anchor) return;

  const rect = element.getBoundingClientRect();
  const gap = 10;
  const maxLeft = Math.max(10, window.innerWidth - rect.width - 10);
  const maxTop = Math.max(10, window.innerHeight - rect.height - 10);

  let left = (anchor.midX ?? anchor.left) - rect.width / 2;
  let top = anchor.bottom + gap;

  if (top + rect.height > window.innerHeight - 10) top = anchor.top - rect.height - gap;
  if (top < 10) top = Math.min(maxTop, Math.max(10, anchor.bottom + gap));
  left = Math.max(10, Math.min(left, maxLeft));

  element.style.left = `${left}px`;
  element.style.top = `${Math.min(maxTop, Math.max(10, top))}px`;
  element.style.visibility = 'visible';
  element.style.opacity = '1';
}

// ── Language helpers ──────────────────────────────────────────────
function detectSourceLang(text) {
  if (/[\u0600-\u06FF]/.test(text)) return 'ar';
  if (/[\u4e00-\u9fff]/.test(text)) return 'zh';
  if (/[\u3040-\u309f\u30a0-\u30ff]/.test(text)) return 'ja';
  if (/[а-я]/i.test(text)) return 'ru';
  if (/[à-ÿ]/i.test(text)) return 'fr';
  return 'en';
}

function resolveLanguages(sourceLang, targetLang, text) {
  let from = sourceLang === 'auto' ? detectSourceLang(text) : sourceLang;
  let to = targetLang === 'auto' ? DEFAULT_TARGET_LANG : targetLang;
  if (from === to) to = from === 'en' ? DEFAULT_TARGET_LANG : 'en';
  return { from, to };
}

// ── Translation API ───────────────────────────────────────────────
async function requestTranslation(text, from, to, attempt = 0) {
  const response = await new Promise((resolve) => {
    try {
      if (!isExtensionContextValid()) { resolve(null); return; }
      chrome.runtime.sendMessage({ type: 'TRANSLATE_TEXT', text, from, to }, (resp) => {
        if (chrome.runtime.lastError) { resolve(null); return; }
        resolve(resp || null);
      });
    } catch { resolve(null); }
  });

  // An identical result (names, text already in the target language) is a
  // valid answer, not a failure to retry.
  if (response?.success && response.translation) return response.translation;
  if (attempt >= RETRY_DELAYS.length) return null;

  await new Promise((r) => setTimeout(r, RETRY_DELAYS[attempt]));
  return requestTranslation(text, from, to, attempt + 1);
}

// ── Main entry ────────────────────────────────────────────────────
export function initQuickTranslate() {
  if (window.__WEBLANG_QT_INIT) return;

  isQuickTranslateEnabled = true;
  window.__WEBLANG_QT_INIT = true;
  ensureStyles();

  let triggerBtn = null;
  let popupEl = null;
  let suppressMouseUpUntil = 0;
  let popupPinnedToAnchor = true;

  // ── UI management ─────────────────────────────────────────────
  function removeUI() {
    document.querySelectorAll('.weblang-quick-popup').forEach((el) => el.remove());
    triggerBtn?.remove();
    triggerBtn = null;
    popupEl?.remove();
    popupEl = null;
  }

  function removeTrigger() {
    triggerBtn?.remove();
    triggerBtn = null;
  }

  // ── Trigger icon ──────────────────────────────────────────────
  function showTrigger(anchor) {
    removeTrigger();

    const btn = document.createElement('button');
    btn.className = 'weblang-qt-trigger';
    btn.setAttribute('data-weblang-trigger', 'true');
    btn.title = 'Translate selection';
    btn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 8l6 6"/><path d="M4 14l6-6 2-3"/><path d="M2 5h12"/><path d="M7 2h1"/><path d="M22 22l-5-10-5 10"/><path d="M14 18h6"/></svg>';

    const gap = 6;
    let left = anchor.right + gap;
    let top = anchor.bottom - 28;
    if (left + 32 > window.innerWidth) left = anchor.left - 34;
    if (top < 4) top = 4;
    if (top + 32 > window.innerHeight) top = window.innerHeight - 36;

    btn.style.left = `${left}px`;
    btn.style.top = `${top}px`;
    document.body.appendChild(btn);
    triggerBtn = btn;

    btn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      suppressMouseUpUntil = Date.now() + 600;
    });

    btn.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      suppressMouseUpUntil = Date.now() + 600;

      const selected = window.getSelection()?.toString().trim();
      if (!selected) { removeTrigger(); return; }

      removeTrigger();
      await showTranslationPopup(selected, anchor);
    });
  }

  // ── Translation popup ─────────────────────────────────────────
  function createPopup(html, theme = 'default') {
    const { color, bg, border } = getColorScheme(theme);

    const wrapper = document.createElement('div');
    wrapper.className = 'weblang-quick-popup';
    wrapper.setAttribute('data-weblang-quick', 'true');
    wrapper.style.cssText = `position:fixed !important;top:12px !important;left:12px !important;z-index:2147483647 !important;background:${bg} !important;color:${color} !important;padding:0 !important;border-radius:12px !important;box-shadow:0 20px 40px rgba(0,0,0,0.6) !important;width:min(50vw,calc(100vw - 20px)) !important;min-width:240px !important;max-width:min(50vw,calc(100vw - 20px)) !important;max-height:min(85vh,calc(100vh - 24px)) !important;font-size:14px !important;line-height:1.6 !important;border:2px dashed ${border} !important;backdrop-filter:blur(8px) !important;animation:wl-fadeInUp 0.3s ease-out !important;resize:both !important;overflow:hidden !important;display:flex !important;flex-direction:column !important;visibility:hidden !important;opacity:0 !important;`;

    wrapper.innerHTML = `
      <div class="weblang-quick-header" style="background:rgba(255,255,255,0.2);padding:10px 14px;display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid ${border};cursor:move;user-select:none">
        <strong style="font-weight:600;color:${color};font-size:13px">Translation</strong>
        <button data-action="close" style="background:none;border:none;color:${color};opacity:0.6;cursor:pointer;padding:2px;border-radius:4px;display:flex;align-items:center;justify-content:center" title="Close">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6L6 18M6 6l12 12"></path></svg>
        </button>
      </div>
      <div style="padding:14px;display:flex;flex:1 1 auto;flex-direction:column;min-height:0">
        <div class="weblang-quick-content" style="white-space:pre-wrap;word-break:break-word;margin-bottom:12px;color:${color};font-size:14px;line-height:1.5;flex:1 1 auto;min-height:0;overflow:auto;padding-right:4px;max-height:min(70vh,calc(100vh - 140px))">${html}</div>
        <div style="display:flex;gap:8px;justify-content:flex-end;align-items:center;flex:0 0 auto">
          <button data-action="speak" title="Text-to-Speech" style="background:none;color:${color};border:none;padding:4px;border-radius:4px;cursor:pointer;display:flex;align-items:center;opacity:0.8" aria-pressed="false" aria-label="Play Text-to-Speech">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 5L6 9H2v6h4l5 4V5z"></path><path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07"></path></svg>
          </button>
          <button data-action="copy" title="Copy Text" style="background:none;color:${color};border:none;padding:4px;border-radius:4px;cursor:pointer;display:flex;align-items:center;opacity:0.8">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>
          </button>
        </div>
      </div>
    `;

    wrapper.addEventListener('mousedown', (evt) => {
      if (evt.target instanceof Element && evt.target.closest('[data-action]')) {
        suppressMouseUpUntil = Date.now() + 600;
      }
    }, true);

    return wrapper;
  }

  function makeDraggable(popup) {
    const header = popup.querySelector('.weblang-quick-header');
    let drag = false, sx = 0, sy = 0, ox = 0, oy = 0;

    const onMove = (ev) => {
      if (!drag) return;
      const r = popup.getBoundingClientRect();
      const mX = Math.max(10, window.innerWidth - r.width - 10);
      const mY = Math.max(10, window.innerHeight - r.height - 10);
      popup.style.left = `${Math.max(10, Math.min(ox + (ev.clientX - sx), mX))}px`;
      popup.style.top  = `${Math.max(10, Math.min(oy + (ev.clientY - sy), mY))}px`;
    };

    header.addEventListener('mousedown', (ev) => {
      popupPinnedToAnchor = false;
      drag = true;
      sx = ev.clientX; sy = ev.clientY;
      const r = popup.getBoundingClientRect();
      ox = r.left; oy = r.top;
      document.addEventListener('mousemove', onMove);
      const up = () => { drag = false; document.removeEventListener('mousemove', onMove); document.removeEventListener('mouseup', up); };
      document.addEventListener('mouseup', up);
    });
  }

  function bindPopupActions(popup, contentNode, targetLang) {
    popup.addEventListener('click', async (e) => {
      const target = e.target;
      if (!(target instanceof Element)) return;
      const btn = target.closest('[data-action]');
      if (!(btn instanceof HTMLButtonElement)) return;

      const action = btn.getAttribute('data-action');

      if (action === 'close') {
        TTS.stop();
        removeUI();
        return;
      }

      if (action === 'speak') {
        const setState = (playing) => {
          btn.setAttribute('aria-pressed', String(playing));
          btn.setAttribute('aria-label', playing ? 'Stop Text-to-Speech' : 'Play Text-to-Speech');
          btn.innerHTML = playing
            ? '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="6" y="6" width="12" height="12" rx="2"></rect></svg>'
            : '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 5L6 9H2v6h4l5 4V5z"></path><path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07"></path></svg>';
        };
        try {
          if (TTS.isSpeaking()) { TTS.stop(); setState(false); }
          else { setState(true); await TTS.speak(contentNode.textContent || '', targetLang); setState(false); }
        } catch { setState(false); }
        return;
      }

      if (action === 'copy') {
        try {
          await navigator.clipboard.writeText(contentNode.textContent || '');
          if (isExtensionContextValid()) UI.showNotification('Copied to clipboard', 'success');
        } catch {
          if (isExtensionContextValid()) UI.showNotification('Copy failed', 'error');
        }
      }
    });
  }

  // ── Show translation popup ────────────────────────────────────
  async function showTranslationPopup(selected, anchor) {
    if (!isQuickTranslateEnabled || !isExtensionContextValid()) return;

    const prefs = await UI.getUserPreferences().catch(() => ({}));
    const { from, to } = resolveLanguages(prefs.sourceLang || DEFAULT_SOURCE_LANG, prefs.targetLang || DEFAULT_TARGET_LANG, selected);

    const theme = prefs?.translationColor || 'default';
    const scheme = getColorScheme(theme);
    popupPinnedToAnchor = true;

    popupEl = createPopup(getLoadingMarkup(scheme.color), theme);
    document.body.appendChild(popupEl);
    positionNear(popupEl, anchor);
    makeDraggable(popupEl);

    const contentNode = popupEl.querySelector('.weblang-quick-content');
    const translation = await requestTranslation(selected, from, to);

    if (!isQuickTranslateEnabled) { removeUI(); return; }

    contentNode.textContent = (translation && translation !== selected)
      ? translation
      : 'Translation failed. Please try again.';

    if (popupPinnedToAnchor) positionNear(popupEl, anchor);

    bindPopupActions(popupEl, contentNode, to);
  }

  // ── Global event listeners ────────────────────────────────────
  const onMouseDown = (e) => {
    if (popupEl && !popupEl.contains(e.target) &&
        !e.target.closest('.weblang-popup, .weblang-translate-btn, .weblang-ui, .weblang-quick-popup[data-weblang-quick]')) {
      removeUI();
      return;
    }
    if (triggerBtn && !triggerBtn.contains(e.target) && !e.target.closest('.weblang-qt-trigger')) {
      removeTrigger();
    }
  };
  document.addEventListener('mousedown', onMouseDown);

  const onMouseUp = async (e) => {
    try {
      if (Date.now() < suppressMouseUpUntil) return;
      if (!isQuickTranslateEnabled || !isExtensionContextValid()) return;
      if (popupEl) return;

      const isEnabled = await new Promise((resolve) => {
        try {
          chrome.storage.sync.get(['quickTranslateEnabled'], (data) => {
            resolve(!chrome.runtime.lastError && data.quickTranslateEnabled !== false);
          });
        } catch { resolve(false); }
      });

      if (!isEnabled || !isQuickTranslateEnabled) return;
      if (triggerBtn?.contains(e.target)) return;
      if (e.target.closest('.weblang-popup, .weblang-translate-btn, .weblang-ui, .weblang-quick-popup[data-weblang-quick], .weblang-qt-trigger')) return;

      const selected = window.getSelection()?.toString().trim();
      if (selected && selected.length > 0) {
        showTrigger(getSelectionAnchor(e));
      } else {
        removeTrigger();
      }
    } catch { /* extension context invalidated */ }
  };

  document.addEventListener('mouseup', onMouseUp);
  window.__WL_QT_DOWN = onMouseDown;
  window.__WL_QT_UP = onMouseUp;
}

export function disableQuickTranslate() {
  isQuickTranslateEnabled = false;

  try {
    document.querySelectorAll('.weblang-quick-popup, .weblang-translate-btn, .weblang-qt-trigger').forEach((el) => el.remove());
  } catch { /* ignore */ }

  try { if (window.__WL_QT_DOWN) document.removeEventListener('mousedown', window.__WL_QT_DOWN); } catch { /* ignore */ }
  try { if (window.__WL_QT_UP) document.removeEventListener('mouseup', window.__WL_QT_UP); } catch { /* ignore */ }

  window.__WL_QT_DOWN = null;
  window.__WL_QT_UP = null;
  window.__WEBLANG_QT_INIT = false;
}
