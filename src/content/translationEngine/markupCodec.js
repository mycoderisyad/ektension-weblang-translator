// Inline-markup codec for paragraph units. Pure functions, no DOM access.
//
// A paragraph is sent to the provider as one string in which inline elements
// are replaced by numbered placeholders:
//   <gN>…</gN>   paired: an inline element whose text is translated (a, b, em…)
//   <xN></xN>    atomic: an element kept as-is (code, img, br, skipped nodes…)
// Text is sent unescaped: probing translate_a/t showed raw `<`, `>` and `&`
// survive while escaped entities change the translation. Units whose source
// already contains something that looks like a placeholder are routed to
// per-node translation instead (see `containsPlaceholderLikeText`).

const TAG_RE = /<\s*(\/?)\s*([gx])\s*(\d{1,3})\s*(\/?)\s*>/gi;

export function containsPlaceholderLikeText(text) {
  TAG_RE.lastIndex = 0;
  return TAG_RE.test(String(text || ''));
}

/** Removes every placeholder tag, keeping the text between them. */
export function stripPlaceholders(text) {
  return String(text || '').replace(TAG_RE, '');
}

export function openTag(kind, id) {
  return kind === 'x' ? `<x${id}></x${id}>` : `<g${id}>`;
}

export function closeTag(id) {
  return `</g${id}>`;
}

function pushText(items, text) {
  if (!text) return;
  const last = items[items.length - 1];
  if (typeof last === 'string') items[items.length - 1] = last + text;
  else items.push(text);
}

/**
 * Parses a translated string back into a tree.
 * Returns { ok: true, root } where root = { kind: 'root', id: 0, items: Array<string | MNode> }
 * and MNode = { kind: 'g', id, items } | { kind: 'x', id }.
 * Atomic tags are accepted as `<xN></xN>`, `<xN/>` or a bare `<xN>`; text
 * placed between `<xN>` and `</xN>` is kept in the parent.
 */
export function parseMarkup(input) {
  const str = String(input ?? '');
  const root = { kind: 'root', id: 0, items: [] };
  const stack = [root];
  const seenAtomic = new Set();
  let cursor = 0;
  let match;

  TAG_RE.lastIndex = 0;
  while ((match = TAG_RE.exec(str))) {
    const current = stack[stack.length - 1];
    pushText(current.items, str.slice(cursor, match.index));
    cursor = TAG_RE.lastIndex;

    const isClose = match[1] === '/';
    const kind = match[2].toLowerCase();
    const id = Number(match[3]);

    if (kind === 'x') {
      if (isClose) {
        if (!seenAtomic.has(id)) return { ok: false, reason: 'stray_close' };
        continue;
      }
      seenAtomic.add(id);
      current.items.push({ kind: 'x', id });
      continue;
    }

    if (!isClose) {
      if (match[4] === '/') {
        // `<gN/>` collapses the pair to nothing; treat it as an empty pair.
        current.items.push({ kind: 'g', id, items: [] });
        continue;
      }
      const node = { kind: 'g', id, items: [] };
      current.items.push(node);
      stack.push(node);
      continue;
    }

    if (current.kind === 'g' && current.id === id) {
      stack.pop();
      continue;
    }
    const openIndex = stack.findIndex((node) => node.kind === 'g' && node.id === id);
    return { ok: false, reason: openIndex > 0 ? 'misnested' : 'stray_close' };
  }

  pushText(stack[stack.length - 1].items, str.slice(cursor));
  if (stack.length > 1) return { ok: false, reason: 'unclosed' };
  return { ok: true, root };
}

export function plainTextOf(node) {
  if (typeof node === 'string') return node;
  if (!node?.items) return '';
  return node.items.map(plainTextOf).join('');
}

function collectTags(container, parentId, out) {
  for (const item of container.items || []) {
    if (typeof item === 'string') continue;
    out.push({ node: item, parentId });
    if (item.kind === 'g') collectTags(item, item.id, out);
  }
  return out;
}

function childTagIds(container) {
  return (container.items || [])
    .filter((item) => typeof item !== 'string')
    .map((item) => item.id);
}

/**
 * Shape = { kind: 'root', id: 0, tags: Array<{ kind: 'g', id, hasText, tags } | { kind: 'x', id }> }
 * Every expected tag must appear exactly once, with the same kind, parent and
 * sibling order. Paired tags that had text must not come back empty.
 */
export function validateAgainstShape(root, shape) {
  const expected = new Map();
  (function index(container, parentId) {
    for (const tag of container.tags || []) {
      expected.set(tag.id, { tag, parentId });
      if (tag.kind === 'g') index(tag, tag.id);
    }
  })(shape, 0);

  const found = new Map();
  for (const { node, parentId } of collectTags(root, 0, [])) {
    const spec = expected.get(node.id);
    if (!spec || spec.tag.kind !== node.kind) return { ok: false, reason: 'unknown' };
    if (found.has(node.id)) return { ok: false, reason: 'duplicate' };
    found.set(node.id, node);
    if (spec.parentId !== parentId) return { ok: false, reason: 'reparented' };
  }
  if (found.size !== expected.size) return { ok: false, reason: 'missing' };

  const containers = [[root, shape]];
  while (containers.length) {
    const [parsed, spec] = containers.pop();
    const parsedIds = childTagIds(parsed);
    const specIds = (spec.tags || []).map((tag) => tag.id);
    if (parsedIds.join(',') !== specIds.join(',')) return { ok: false, reason: 'reordered' };
    for (const tag of spec.tags || []) {
      if (tag.kind !== 'g') continue;
      const node = found.get(tag.id);
      if (tag.hasText && !plainTextOf(node).trim()) return { ok: false, reason: 'empty_pair' };
      containers.push([node, tag]);
    }
  }
  return { ok: true };
}

/**
 * Splits a container's items into the text runs between its child tags:
 * n child tags always give n + 1 text runs.
 */
export function splitRuns(container) {
  const texts = [''];
  const tags = [];
  for (const item of container.items || []) {
    if (typeof item === 'string') {
      texts[texts.length - 1] += item;
    } else {
      tags.push(item);
      texts.push('');
    }
  }
  return { texts, tags };
}
