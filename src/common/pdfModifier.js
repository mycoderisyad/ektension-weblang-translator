import { PDFDocument, rgb } from 'pdf-lib';
import { collectScripts } from './pdf/scripts.js';
import { embedFonts, fontOf } from './pdf/fonts.js';
import { sanitize, wrapLines, measureLine, resolveAlignment } from './pdf/textLayout.js';

const LINE_HEIGHT = 1.25;
const MIN_FONT_SIZE = 4.5;
const PAGE_BOTTOM_MARGIN = 20;

function analyzeNeeds(pageData) {
  const scripts = new Set(['latin']);
  let needsBold = false;
  for (const { paragraphs } of pageData) {
    for (const p of paragraphs) {
      if (!p?.translated) continue;
      if (p.bold) needsBold = true;
      for (const sc of collectScripts(p.translated)) scripts.add(sc);
    }
  }
  return { scripts, needsBold };
}

function computeMaxWidth(para, pageWidth) {
  let maxW = para.width;
  if (para.lineCount === 1) {
    maxW = para.centered
      ? pageWidth - 60
      : Math.max(para.width, pageWidth - para.x - 36);
  }
  return Math.max(maxW, para.fontSize * 4);
}

function computeVerticalRoom(target, neighbours) {
  let floorY = PAGE_BOTTOM_MARGIN;
  const topY = target.y + target.height;
  for (const other of neighbours) {
    if (other === target) continue;
    const overlap = Math.min(target.x + target.width, other.x + other.width)
                  - Math.max(target.x, other.x);
    if (overlap <= 0) continue;
    const otherTop = other.y + other.height;
    if (otherTop < topY && otherTop > floorY) floorY = otherTop;
  }
  return Math.max(target.fontSize * 2, topY - floorY);
}

function eraseParagraph(page, para) {
  page.drawRectangle({
    x: para.x - 1.5,
    y: para.y - 1.5,
    width: para.width + 3,
    height: para.height + 3,
    color: rgb(1, 1, 1),
  });
}

function fitText(text, fonts, para, maxWidth, availHeight) {
  let size = para.fontSize;
  let wrap = wrapLines(text, fonts, size, !!para.bold, maxWidth);
  while (wrap.lines.length * size * LINE_HEIGHT > availHeight && size > MIN_FONT_SIZE) {
    size -= 0.5;
    wrap = wrapLines(text, fonts, size, !!para.bold, maxWidth);
  }
  return { size, ...wrap };
}

function drawLine({ page, tokens, fonts, bold, x, y, size, gapWidth }) {
  let cursorX = x;
  for (let i = 0; i < tokens.length; i++) {
    const tk = tokens[i];
    const leadGap = (i > 0 && tk.spaceBefore) ? gapWidth : 0;
    cursorX += leadGap;
    const font = fontOf(fonts, tk.script, bold);
    try {
      page.drawText(tk.text, { x: cursorX, y, size, font, color: rgb(0, 0, 0) });
    } catch { /* skip un-encodable glyph */ }
    cursorX += tk.w;
  }
}

function renderParagraph(page, para, fonts, pageWidth, neighbours) {
  const text = sanitize(para.translated);
  const maxWidth = computeMaxWidth(para, pageWidth);
  const availHeight = computeVerticalRoom(para, neighbours);
  const { size, lines, spaceWidth } = fitText(text, fonts, para, maxWidth, availHeight);
  if (!lines.length) return;

  const startY = para.y + para.height - size;

  for (let i = 0; i < lines.length; i++) {
    const tokens = lines[i];
    const { contentW, spacedGaps, naturalWidth } = measureLine(tokens, spaceWidth);
    const isLast = i === lines.length - 1;

    const { gapWidth, align } = resolveAlignment({
      justified: !!para.justified,
      centered: !!para.centered,
      lastLine: isLast,
      spaceWidth, contentW, spacedGaps,
      maxWidth,
    });

    const lineX = align === 'center'
      ? (pageWidth / 2) - (naturalWidth / 2)
      : para.x;
    const lineY = startY - i * size * LINE_HEIGHT;

    drawLine({
      page,
      tokens,
      fonts,
      bold: !!para.bold,
      x: lineX,
      y: lineY,
      size,
      gapWidth,
    });
  }
}

export async function createTranslatedPdf(originalBytes, pageData, onProgress) {
  const doc = await PDFDocument.load(originalBytes);
  const { scripts, needsBold } = analyzeNeeds(pageData);
  if (!scripts.size) return await doc.save();

  onProgress?.('Loading fonts...');
  const fonts = await embedFonts(doc, scripts, needsBold, onProgress);

  for (const { pageIndex, paragraphs, pageWidth } of pageData) {
    const page = doc.getPage(pageIndex);
    const active = paragraphs
      .filter((p) => p?.translated?.trim())
      .sort((a, b) => (b.y + b.height) - (a.y + a.height));

    for (const para of active) eraseParagraph(page, para);
    for (const para of active) renderParagraph(page, para, fonts, pageWidth, active);
  }

  return await doc.save();
}
