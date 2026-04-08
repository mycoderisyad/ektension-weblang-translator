// Text batching and splitting utilities

export const BATCH_CHAR_LIMIT = 3500;

/**
 * Pack multiple texts into batches respecting char limit
 * @param {string[]} texts - Array of texts to pack
 * @param {number} maxChars - Maximum chars per batch
 * @returns {string[][]} Array of batches
 */
export function packIntoBatches(texts, maxChars = BATCH_CHAR_LIMIT) {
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
