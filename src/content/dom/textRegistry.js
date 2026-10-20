// Records the original text of every text node we change, so translations can
// be restored and our own writes can be told apart from page updates.

const records = new WeakMap(); // Text -> { raw, applied, created }
const touched = new Set(); // strong refs, needed to iterate on restore
const hostOriginals = new WeakMap(); // Element -> original plain text (tooltip)

/** True while the node still shows text that we wrote. */
export function isTranslatedNode(node) {
  const record = records.get(node);
  return !!record && record.applied !== null && node.data === record.applied;
}

export function isCreatedNode(node) {
  return !!records.get(node)?.created;
}

/**
 * The text the page itself put in the node. When the page replaced our
 * translation with new content, the new content is the source.
 */
export function sourceOf(node) {
  const record = records.get(node);
  return record && node.data === record.applied ? record.raw : node.data;
}

/** Writes `value` into a text node, remembering what the page had before. */
export function writeText(node, value) {
  let record = records.get(node);
  if (!record || node.data !== record.applied) {
    record = { raw: node.data, applied: null, created: false };
    records.set(node, record);
    touched.add(node);
  }
  if (node.data !== value) node.data = value;
  record.applied = value;
}

export function trackCreatedNode(node) {
  records.set(node, { raw: '', applied: node.data, created: true });
  touched.add(node);
}

export function setHostOriginal(element, text) {
  hostOriginals.set(element, text);
}

/** Original text shown in the hover tooltip for a translated element. */
export function originalTextFor(element) {
  if (!element) return '';
  const stored = hostOriginals.get(element);
  if (stored) return stored;

  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const parts = [];
  let node = walker.nextNode();
  while (node) {
    if (!isCreatedNode(node)) parts.push(sourceOf(node));
    node = walker.nextNode();
  }
  return parts.join('').replace(/\s+/g, ' ').trim();
}

/**
 * Puts back the original text of every node we changed. Nodes the page has
 * modified since then keep the page's content.
 */
export function restoreAllText() {
  for (const node of touched) {
    const record = records.get(node);
    records.delete(node);
    if (!record || node.data !== record.applied) continue;
    if (record.created) node.remove();
    else node.data = record.raw;
  }
  touched.clear();
}

/**
 * Forgets nodes the page has removed (SPA route changes), so the registry does
 * not keep old subtrees alive for the whole session.
 */
export function pruneDetachedNodes() {
  for (const node of touched) {
    if (node.isConnected) continue;
    touched.delete(node);
    records.delete(node);
  }
}

export function touchedCount() {
  return touched.size;
}
