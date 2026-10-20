// Batch size limits per engine.

export const DEFAULT_BATCH_LIMITS = Object.freeze({ maxChars: 3500, maxItems: 40, concurrency: 3 });
export const AI_BATCH_LIMITS = Object.freeze({ maxChars: 6000, maxItems: 18, concurrency: 1 });

// Rough per-item cost of the request framing (JSON quoting, form fields).
export const PER_ITEM_OVERHEAD = 8;

/**
 * Splits `items` into batches under `maxChars` (counting per-item overhead)
 * and `maxItems`. An item larger than `maxChars` goes into its own batch.
 * @template T
 * @param {T[]} items
 * @param {{ maxChars?: number, maxItems?: number, perItemOverhead?: number, sizeOf?: (item: T) => number }} [options]
 * @returns {T[][]}
 */
export function packIntoBatches(items, {
  maxChars = DEFAULT_BATCH_LIMITS.maxChars,
  maxItems = DEFAULT_BATCH_LIMITS.maxItems,
  perItemOverhead = PER_ITEM_OVERHEAD,
  sizeOf = (item) => String(item).length,
} = {}) {
  const batches = [];
  let current = [];
  let currentSize = 0;

  for (const item of items) {
    const size = sizeOf(item) + perItemOverhead;
    if (current.length && (currentSize + size > maxChars || current.length >= maxItems)) {
      batches.push(current);
      current = [];
      currentSize = 0;
    }
    current.push(item);
    currentSize += size;
  }
  if (current.length) batches.push(current);
  return batches;
}
