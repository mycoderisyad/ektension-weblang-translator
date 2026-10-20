import { getTooltipTint, detectSchemeFromElement } from '../common/colorSchemes.js';
import { originalTextFor } from './dom/textRegistry.js';

export const Tooltip = (() => {
  let tooltipEl = null;
  let isActive = false;
  let hideTimeout = null;
  let currentTarget = null;
  let lastPointer = { x: 0, y: 0 };

  function injectStyles() {
    if (document.getElementById('weblang-tooltip-styles')) return;

    const style = document.createElement('style');
    style.id = 'weblang-tooltip-styles';
    style.textContent = `
      .weblang-tooltip {
        position: fixed;
        z-index: 2147483646;
        min-width: 0;
        max-width: min(50vw, calc(100vw - 24px));
        max-height: min(70vh, 560px);
        overflow: auto;
        padding: 6px 10px;
        background: var(--weblang-tooltip-bg, rgba(250, 247, 239, 0.96));
        color: var(--weblang-tooltip-color, #1F2937);
        border: 1px solid var(--weblang-tooltip-border, rgba(148, 163, 184, 0.55));
        border-radius: 8px;
        font-size: 12.5px;
        line-height: 1.45;
        box-shadow: 0 8px 24px rgba(15, 23, 42, 0.18);
        pointer-events: none;
        opacity: 0;
        transform: translateY(4px);
        transition: opacity 0.16s ease, transform 0.16s ease;
        word-break: break-word;
        white-space: pre-wrap;
      }
      .weblang-tooltip.visible {
        opacity: 1;
        transform: translateY(0);
      }
      [data-weblang-tooltip] {
        cursor: help;
        text-decoration: underline dotted rgba(15, 23, 42, 0.18);
        text-underline-offset: 3px;
      }
      [data-weblang-tooltip]:hover {
        text-decoration-color: rgba(15, 23, 42, 0.42);
      }
    `;
    document.head.appendChild(style);
  }

  function createTooltipEl() {
    if (tooltipEl) return;

    tooltipEl = document.createElement('div');
    tooltipEl.className = 'weblang-tooltip';
    tooltipEl.innerHTML = '<div class="weblang-tooltip-text"></div>';
    document.body.appendChild(tooltipEl);
  }

  function applyTheme(targetEl) {
    const schemeKey = detectSchemeFromElement(targetEl);
    const tint = getTooltipTint(schemeKey);

    tooltipEl.style.setProperty('--weblang-tooltip-bg', tint.bg);
    tooltipEl.style.setProperty('--weblang-tooltip-border', tint.border);
  }

  function positionTooltip(targetEl) {
    if (!tooltipEl || !targetEl) return;

    const rect = targetEl.getBoundingClientRect();
    const tooltipRect = tooltipEl.getBoundingClientRect();
    const viewW = window.innerWidth;
    const viewH = window.innerHeight;
    const gap = 8;

    const inlineAnchorX = (lastPointer.x >= rect.left && lastPointer.x <= rect.right)
      ? lastPointer.x
      : rect.left + Math.min(Math.max(rect.width / 2, 24), 96);

    let left = inlineAnchorX - tooltipRect.width / 2;
    let top = rect.bottom + gap;

    if (top + tooltipRect.height > viewH - 10) top = rect.top - tooltipRect.height - gap;
    if (top < 10) top = Math.max(10, Math.min(viewH - tooltipRect.height - 10, rect.top + gap));
    if (left + tooltipRect.width > viewW - 10) left = viewW - tooltipRect.width - 10;
    if (left < 10) left = 10;

    tooltipEl.style.left = `${left}px`;
    tooltipEl.style.top = `${top}px`;
  }

  function showTooltip(targetEl) {
    if (!tooltipEl || !targetEl) return;

    // Resolved on hover from the text registry instead of being copied into
    // attributes for every translated node.
    const originalText = originalTextFor(targetEl);
    if (!originalText || originalText === targetEl.textContent.replace(/\s+/g, ' ').trim()) return;

    clearTimeout(hideTimeout);
    currentTarget = targetEl;

    tooltipEl.querySelector('.weblang-tooltip-text').textContent = originalText;
    applyTheme(targetEl);
    tooltipEl.classList.add('visible');

    requestAnimationFrame(() => {
      positionTooltip(targetEl);
      requestAnimationFrame(() => positionTooltip(targetEl));
    });
  }

  function hideTooltip() {
    if (!tooltipEl) return;
    hideTimeout = setTimeout(() => {
      tooltipEl?.classList.remove('visible');
      currentTarget = null;
    }, 80);
  }

  function getTextNodeUnderPointer(x, y) {
    try {
      if (typeof document.caretRangeFromPoint === 'function') {
        const range = document.caretRangeFromPoint(x, y);
        if (range?.startContainer?.nodeType === Node.TEXT_NODE) return range.startContainer;
      }
    } catch { /* caretRangeFromPoint can throw outside valid areas */ }

    try {
      if (typeof document.caretPositionFromPoint === 'function') {
        const pos = document.caretPositionFromPoint(x, y);
        if (pos?.offsetNode?.nodeType === Node.TEXT_NODE) return pos.offsetNode;
      }
    } catch { /* ignore */ }

    return null;
  }

  let pendingMove = null;

  // Hit-testing (caretRangeFromPoint) forces layout, so it runs at most once
  // per frame instead of on every mousemove event.
  function onMouseMove(event) {
    if (!isActive) return;
    const scheduled = pendingMove !== null;
    pendingMove = event;
    if (!scheduled) {
      requestAnimationFrame(() => {
        const latest = pendingMove;
        pendingMove = null;
        if (latest && isActive) handlePointer(latest);
      });
    }
  }

  function handlePointer(event) {
    lastPointer = { x: event.clientX, y: event.clientY };
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;

    const tooltipTarget = target.closest('[data-weblang-tooltip]');
    if (tooltipTarget) {
      const textNode = getTextNodeUnderPointer(event.clientX, event.clientY);
      if (!textNode || !tooltipTarget.contains(textNode)) {
        hideTooltip();
        return;
      }
      if (tooltipTarget !== currentTarget) {
        showTooltip(tooltipTarget);
      } else {
        positionTooltip(tooltipTarget);
      }
      return;
    }

    if (currentTarget) hideTooltip();
  }

  function enable() {
    if (isActive) return;
    injectStyles();
    createTooltipEl();
    isActive = true;
    document.addEventListener('mousemove', onMouseMove, { passive: true });
  }

  function disable() {
    isActive = false;
    document.removeEventListener('mousemove', onMouseMove);
    if (tooltipEl) { tooltipEl.remove(); tooltipEl = null; }
    currentTarget = null;
  }

  return { enable, disable };
})();
