/**
 * Buttons in the side panel are `icon + <span>label</span>`. Assigning
 * `textContent` to swap a label wipes the inline SVG with it, so the icon never
 * comes back. These helpers only touch the label node.
 */

function findLabelNode(button) {
  const existing = button.querySelector('span[data-btn-label], span[data-i18n], span');
  if (existing) {
    return existing;
  }

  const created = document.createElement('span');
  created.setAttribute('data-btn-label', '');
  button.appendChild(created);
  return created;
}

/**
 * Replace a button's visible label while keeping its icon markup intact.
 * @param {HTMLElement|null} button
 * @param {string} label
 */
export function setButtonLabel(button, label) {
  if (!button) {
    return;
  }

  findLabelNode(button).textContent = label;
}
