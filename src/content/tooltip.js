export const Tooltip = (() => {
  let tooltipEl = null;
  let isActive = false;
  let hideTimeout = null;
  let currentTarget = null;
  let lastPointer = { x: 0, y: 0 };

  function injectStyles() {
    if (document.getElementById('weblang-tooltip-styles')) {
      return;
    }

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
        color: var(--weblang-tooltip-color, #1f2937);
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
      .weblang-tooltip-text {
        color: inherit;
      }
      [data-weblang-tooltip] {
        cursor: help;
        border-bottom: 1px dotted rgba(15, 23, 42, 0.18);
        transition: border-color 0.16s ease;
      }
      [data-weblang-tooltip]:hover {
        border-bottom-color: rgba(15, 23, 42, 0.42);
      }
    `;
    document.head.appendChild(style);
  }

  function createTooltipEl() {
    if (tooltipEl) {
      return;
    }

    tooltipEl = document.createElement('div');
    tooltipEl.className = 'weblang-tooltip';
    tooltipEl.innerHTML = '<div class="weblang-tooltip-text"></div>';
    document.body.appendChild(tooltipEl);
  }

  function applyTheme(targetEl) {
    const colorContainer = targetEl.closest('.weblang-translation') || targetEl;
    const computedBg = window.getComputedStyle(colorContainer).backgroundColor;

    let themeBg = 'rgba(250, 247, 239, 0.96)';
    let themeBorder = 'rgba(148, 163, 184, 0.55)';

    if (computedBg.includes('191, 146, 100') || colorContainer.style.background.includes('#BF9264')) {
      themeBg = 'rgba(245, 228, 211, 0.98)';
      themeBorder = 'rgba(166, 125, 85, 0.6)';
    } else if (computedBg.includes('174, 198, 207') || colorContainer.style.background.includes('#AEC6CF')) {
      themeBg = 'rgba(231, 243, 247, 0.98)';
      themeBorder = 'rgba(146, 168, 176, 0.6)';
    } else if (computedBg.includes('168, 187, 163') || colorContainer.style.background.includes('#A8BBA3')) {
      themeBg = 'rgba(236, 243, 233, 0.98)';
      themeBorder = 'rgba(138, 154, 134, 0.6)';
    } else if (computedBg.includes('246, 239, 189') || colorContainer.style.background.includes('#F6EFBD')) {
      themeBg = 'rgba(253, 250, 229, 0.98)';
      themeBorder = 'rgba(208, 202, 159, 0.72)';
    }

    tooltipEl.style.setProperty('--weblang-tooltip-bg', themeBg);
    tooltipEl.style.setProperty('--weblang-tooltip-border', themeBorder);
  }

  function positionTooltip(targetEl) {
    if (!tooltipEl || !targetEl) {
      return;
    }

    const rect = targetEl.getBoundingClientRect();
    const tooltipRect = tooltipEl.getBoundingClientRect();
    const viewW = window.innerWidth;
    const viewH = window.innerHeight;
    const gap = 8;

    const inlineAnchorX = lastPointer.x >= rect.left && lastPointer.x <= rect.right
      ? lastPointer.x
      : rect.left + Math.min(Math.max(rect.width / 2, 24), 96);

    let left = inlineAnchorX - tooltipRect.width / 2;
    let top = rect.bottom + gap;

    if (top + tooltipRect.height > viewH - 10) {
      top = rect.top - tooltipRect.height - gap;
    }

    if (top < 10) {
      top = Math.max(10, Math.min(viewH - tooltipRect.height - 10, rect.top + gap));
    }

    if (left + tooltipRect.width > viewW - 10) {
      left = viewW - tooltipRect.width - 10;
    }
    if (left < 10) {
      left = 10;
    }

    tooltipEl.style.left = `${left}px`;
    tooltipEl.style.top = `${top}px`;
  }

  function showTooltip(targetEl) {
    if (!tooltipEl || !targetEl) {
      return;
    }

    const originalText =
      targetEl.getAttribute('data-weblang-tooltip-source') ||
      targetEl.getAttribute('data-weblang-original');
    if (!originalText) {
      return;
    }

    clearTimeout(hideTimeout);
    currentTarget = targetEl;

    const textEl = tooltipEl.querySelector('.weblang-tooltip-text');
    textEl.textContent = originalText;
    applyTheme(targetEl);

    tooltipEl.classList.add('visible');
    requestAnimationFrame(() => {
      positionTooltip(targetEl);
      requestAnimationFrame(() => positionTooltip(targetEl));
    });
  }

  function hideTooltip() {
    if (!tooltipEl) {
      return;
    }

    hideTimeout = setTimeout(() => {
      tooltipEl?.classList.remove('visible');
      currentTarget = null;
    }, 80);
  }

  function getTextNodeUnderPointer(x, y) {
    try {
      if (typeof document.caretRangeFromPoint === 'function') {
        const range = document.caretRangeFromPoint(x, y);
        if (range?.startContainer?.nodeType === Node.TEXT_NODE) {
          return range.startContainer;
        }
      }
    } catch {
      // caretRangeFromPoint can throw outside valid document areas.
    }
    try {
      if (typeof document.caretPositionFromPoint === 'function') {
        const pos = document.caretPositionFromPoint(x, y);
        if (pos?.offsetNode?.nodeType === Node.TEXT_NODE) {
          return pos.offsetNode;
        }
      }
    } catch {
      // ignore
    }
    return null;
  }

  function onMouseMove(event) {
    if (!isActive) {
      return;
    }

    lastPointer = { x: event.clientX, y: event.clientY };
    const target = event.target;
    if (!(target instanceof HTMLElement)) {
      return;
    }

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

    if (currentTarget) {
      hideTooltip();
    }
  }

  function enable() {
    if (isActive) {
      return;
    }

    injectStyles();
    createTooltipEl();
    isActive = true;
    document.addEventListener('mousemove', onMouseMove, { passive: true });
  }

  function disable() {
    isActive = false;
    document.removeEventListener('mousemove', onMouseMove);

    if (tooltipEl) {
      tooltipEl.remove();
      tooltipEl = null;
    }

    currentTarget = null;
  }

  function isEnabled() {
    return isActive;
  }

  return {
    enable,
    disable,
    isEnabled,
  };
})();
