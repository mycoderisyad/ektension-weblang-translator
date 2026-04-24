import * as pdfjsLib from 'pdfjs-dist/build/pdf.mjs';
import { WorkerMessageHandler } from 'pdfjs-dist/build/pdf.worker.mjs';
globalThis.pdfjsWorker = { WorkerMessageHandler };

export function loadPdf(buf) {
  return pdfjsLib.getDocument({ data: buf }).promise;
}

export async function renderPage(pdf, pageNum, canvas, scale) {
  const page = await pdf.getPage(pageNum);
  const vp = page.getViewport({ scale });
  canvas.width = vp.width;
  canvas.height = vp.height;
  await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
  return vp;
}

// Superscript/subscript items are converted to these Unicode chars so they
// survive the translation round-trip without being lost.
const SUPER_MAP = {
  '0': '\u2070', '1': '\u00B9', '2': '\u00B2', '3': '\u00B3', '4': '\u2074',
  '5': '\u2075', '6': '\u2076', '7': '\u2077', '8': '\u2078', '9': '\u2079',
  '+': '\u207A', '-': '\u207B', '=': '\u207C', '(': '\u207D', ')': '\u207E',
  'a': '\u1D43', 'b': '\u1D47', 'c': '\u1D9C', 'd': '\u1D48', 'e': '\u1D49',
  'f': '\u1DA0', 'g': '\u1D4D', 'h': '\u02B0', 'i': '\u2071', 'j': '\u02B2',
  'k': '\u1D4F', 'l': '\u02E1', 'm': '\u1D50', 'n': '\u207F', 'o': '\u1D52',
  'p': '\u1D56', 'r': '\u02B3', 's': '\u02E2', 't': '\u1D57', 'u': '\u1D58',
  'v': '\u1D5B', 'w': '\u02B7', 'x': '\u02E3', 'y': '\u02B8', 'z': '\u1DBB',
};
const SUB_MAP = {
  '0': '\u2080', '1': '\u2081', '2': '\u2082', '3': '\u2083', '4': '\u2084',
  '5': '\u2085', '6': '\u2086', '7': '\u2087', '8': '\u2088', '9': '\u2089',
  '+': '\u208A', '-': '\u208B', '=': '\u208C', '(': '\u208D', ')': '\u208E',
};
function toSuperscript(s) { let r = ''; for (const c of s) r += (SUPER_MAP[c] || c); return r; }
function toSubscript(s) { let r = ''; for (const c of s) r += (SUB_MAP[c] || c); return r; }

// Detects the beginning of a numbered/bracketed list entry (e.g. "1.", "1)", "[1]")
const REF_PREFIX = /^\s*(\d{1,3}[.)]|\[\d{1,3}\])\s+/;

export async function extractParagraphs(pdf, pageNum) {
  const page = await pdf.getPage(pageNum);
  const vp = page.getViewport({ scale: 1 });
  const pageWidth = vp.width;
  const content = await page.getTextContent();
  const styles = content.styles || {};

  const items = [];
  for (const item of content.items) {
    if (!item.str?.trim()) continue;
    const fs = Math.hypot(item.transform[0], item.transform[1]);
    if (fs < 1) continue;

    const styleObj = styles[item.fontName] || {};
    const fontInfo = `${styleObj.fontFamily || ''} ${styleObj.name || ''} ${item.fontName || ''}`;
    const isBold =
      /\b(?:bold|black|heavy|demi|semibold|semi|extrabold|ultrabold|boldmt|bd|medi)\b/i.test(fontInfo)
      || /[-_,+]B(?:old|d|lack|MT)?(?:[-_,+]|$)/i.test(fontInfo);
    const isItalic = /italic|oblique|[-_,+]I(?:talic|t)?(?:[-_,+]|$)/i.test(fontInfo);

    items.push({
      text: item.str,
      x: item.transform[4],
      baseline: item.transform[5],
      width: item.width,
      fontSize: fs,
      bold: isBold,
      italic: isItalic,
    });
  }

  // Sort by fontSize desc first so main-text lines form before superscripts
  // arrive, letting small items attach to the existing line via tolerance.
  items.sort((a, b) => b.fontSize - a.fontSize || b.baseline - a.baseline || a.x - b.x);

  const rawLines = [];
  for (const item of items) {
    let added = false;
    for (const line of rawLines) {
      // Dominant item = largest fontSize in the line so far
      let dom = line[0];
      for (const li of line) if (li.fontSize > dom.fontSize) dom = li;

      // Smaller items get a wider baseline tolerance so superscripts that sit
      // farther above the main baseline still attach to their line.
      const isSmall = item.fontSize < dom.fontSize * 0.8;
      const above = dom.baseline + dom.fontSize * (isSmall ? 1.3 : 0.8);
      const below = dom.baseline - dom.fontSize * (isSmall ? 0.7 : 0.4);
      if (item.baseline <= above && item.baseline >= below) {
        if (item.fontSize <= dom.fontSize * 1.6) {
          line.push(item);
          added = true;
          break;
        }
      }
    }
    if (!added) rawLines.push([item]);
  }

  // Classify super/sub roles within each line, then split into column segments.
  const segments = [];
  for (const line of rawLines) {
    line.sort((a, b) => a.x - b.x);
    let dom = line[0];
    for (const li of line) if (li.fontSize > dom.fontSize) dom = li;

    for (const it of line) {
      if (it === dom) { it.role = 'normal'; continue; }
      const dy = it.baseline - dom.baseline;
      const small = it.fontSize < dom.fontSize * 0.85;
      if (small && dy > dom.fontSize * 0.15) it.role = 'sup';
      else if (small && dy < -dom.fontSize * 0.1) it.role = 'sub';
      else it.role = 'normal';
    }

    let curSeg = [];
    let prev = null;
    for (const it of line) {
      const maxFs = prev ? Math.max(it.fontSize, prev.fontSize) : it.fontSize;
      if (prev && (it.x - (prev.x + prev.width)) > maxFs * 2.0) {
        if (curSeg.length) segments.push({ items: curSeg, dom });
        curSeg = [];
      }
      curSeg.push(it);
      prev = it;
    }
    if (curSeg.length) segments.push({ items: curSeg, dom });
  }

  const lines = segments.map(({ items: segItems, dom }) => {
    const x = Math.min(...segItems.map((i) => i.x));
    const right = Math.max(...segItems.map((i) => i.x + i.width));

    let text = '';
    let prevIt = null;
    for (const it of segItems) {
      if (prevIt) {
        const gap = it.x - (prevIt.x + prevIt.width);
        const needSpace = gap > dom.fontSize * 0.25;
        if (needSpace && !/\s$/.test(text) && !/^\s/.test(it.text)) text += ' ';
      }
      if (it.role === 'sup') text += toSuperscript(it.text);
      else if (it.role === 'sub') text += toSubscript(it.text);
      else text += it.text;
      prevIt = it;
    }
    text = text.replace(/\s+/g, ' ').trim();

    return {
      text,
      x, right,
      baseline: dom.baseline,
      fontSize: dom.fontSize,
      bold: !!dom.bold,
      italic: !!dom.italic,
    };
  }).filter((l) => l.text.length > 0);

  lines.sort((a, b) => b.baseline - a.baseline || a.x - b.x);

  // Paragraph grouping: break on list markers, format changes, or large vertical gaps.
  const blocks = [];
  for (const ln of lines) {
    const isNewListItem = REF_PREFIX.test(ln.text);
    let added = false;

    if (!isNewListItem) {
      for (let i = blocks.length - 1; i >= 0; i--) {
        const block = blocks[i];
        const prev = block.lines[block.lines.length - 1];
        const vGap = prev.baseline - ln.baseline;

        const overlap = Math.min(ln.right, block.right) - Math.max(ln.x, block.x);
        const minW = Math.min(ln.right - ln.x, block.right - block.x);
        const sameCol = overlap > Math.min(minW * 0.2, ln.fontSize);

        const validGap = vGap >= -ln.fontSize * 0.2 && vGap < prev.fontSize * 1.8;
        const sameSize = Math.abs(ln.fontSize - prev.fontSize) < 1.0;
        const sameBold = ln.bold === prev.bold;
        const sameItalic = ln.italic === prev.italic;

        if (sameCol && validGap && sameSize && sameBold && sameItalic) {
          block.lines.push(ln);
          block.x = Math.min(block.x, ln.x);
          block.right = Math.max(block.right, ln.right);
          added = true;
          break;
        }
      }
    }

    if (!added) blocks.push({ lines: [ln], x: ln.x, right: ln.right });
  }

  const result = blocks.map((block) => {
    const topBL = Math.max(...block.lines.map((l) => l.baseline));
    const botBL = Math.min(...block.lines.map((l) => l.baseline));
    const fs = block.lines[0].fontSize;
    const bold = block.lines[0].bold;
    const italic = block.lines[0].italic;

    const blockCenter = (block.x + block.right) / 2;
    const blockW = block.right - block.x;

    // Justified first: a multi-line block whose non-final lines reach near the
    // right edge is justified, regardless of whether the block sits in the
    // page center. This takes priority over centered detection.
    let justified = false;
    if (block.lines.length >= 2 && blockW > pageWidth * 0.25) {
      const rightEdge = block.right;
      const leftEdge = block.x;
      let nearRight = 0;
      let nearLeft = 0;
      const checkCount = block.lines.length - 1;
      for (let k = 0; k < checkCount; k++) {
        const l = block.lines[k];
        if (rightEdge - l.right < Math.max(blockW * 0.04, fs * 0.5)) nearRight++;
        if (l.x - leftEdge < Math.max(blockW * 0.04, fs * 0.5)) nearLeft++;
      }
      const rightRatio = nearRight / Math.max(1, checkCount);
      const leftRatio = nearLeft / Math.max(1, checkCount);
      justified = rightRatio >= 0.6 && leftRatio >= 0.6;
    }

    // Centered: only when not justified, block is narrow, and horizontally
    // centered on the page.
    const centered = !justified
      && blockW < pageWidth * 0.85
      && Math.abs(blockCenter - pageWidth / 2) < pageWidth * 0.06;

    const height = (topBL - botBL) + fs * 1.4;
    const y = botBL - fs * 0.3;

    return {
      text: block.lines.map((l) => l.text).join(' ').replace(/\s+/g, ' ').trim(),
      x: block.x, y, width: blockW, height,
      fontSize: fs, bold, italic, centered, justified,
      lineCount: block.lines.length,
    };
  });

  result.sort((a, b) => (b.y + b.height) - (a.y + a.height) || a.x - b.x);
  return { paragraphs: result, pageWidth };
}
