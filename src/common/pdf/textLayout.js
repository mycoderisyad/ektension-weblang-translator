import { detectScript, BREAKABLE_SCRIPTS, COMMON_RE } from './scripts.js';
import { fontOf } from './fonts.js';

export function sanitize(text) {
  return text.replace(/[\u00AD\u200B\u200C\u200D\uFEFF]/g, '');
}

export function measureWidth(font, text, size) {
  if (!text || !font) return 0;
  try { return font.widthOfTextAtSize(text, size); } catch { return text.length * size * 0.55; }
}

// Tokenizer yields word tokens with a `spaceBefore` flag. CJK / Thai / Hangul
// characters tokenize one-per-char so they can break mid-run. Only tokens with
// spaceBefore=true contribute a visible gap when rendered.
function tokenize(text) {
  const tokens = [];
  let buf = '';
  let bufScript = null;
  let spaceBefore = false;

  const flush = () => {
    if (!buf) return;
    tokens.push({ kind: 'word', text: buf, script: bufScript || 'latin', spaceBefore });
    buf = '';
    bufScript = null;
    spaceBefore = false;
  };

  for (const ch of text) {
    const sc = detectScript(ch);

    if (BREAKABLE_SCRIPTS.has(sc)) {
      flush();
      tokens.push({ kind: 'word', text: ch, script: sc, spaceBefore });
      spaceBefore = false;
      continue;
    }
    if (ch === ' ' || ch === '\t') { flush(); spaceBefore = true; continue; }
    if (ch === '\n')               { flush(); tokens.push({ kind: 'newline' }); spaceBefore = false; continue; }

    if (bufScript && bufScript !== sc && !COMMON_RE.test(ch)) flush();
    buf += ch;
    bufScript = bufScript || sc;
  }
  flush();
  return tokens;
}

export function wrapLines(text, fonts, size, bold, maxWidth) {
  const tokens = tokenize(text);
  const getFont = (sc) => fontOf(fonts, sc, bold);
  const spaceWidth = measureWidth(getFont('latin'), ' ', size);

  const lines = [];
  let line = [];
  let lineW = 0;

  const pushLine = () => {
    if (line.length) lines.push(line);
    line = [];
    lineW = 0;
  };

  for (const tk of tokens) {
    if (tk.kind === 'newline') { pushLine(); continue; }

    const font = getFont(tk.script);
    const w = measureWidth(font, tk.text, size);
    const gap = (line.length && tk.spaceBefore) ? spaceWidth : 0;

    if (lineW + gap + w > maxWidth && line.length) {
      pushLine();
      line.push({ ...tk, w, spaceBefore: false });
      lineW = w;
    } else {
      line.push({ ...tk, w });
      lineW += gap + w;
    }
  }
  pushLine();

  return { lines, spaceWidth };
}

export function measureLine(tokens, spaceWidth) {
  let contentW = 0;
  let spacedGaps = 0;
  for (let i = 0; i < tokens.length; i++) {
    contentW += tokens[i].w;
    if (i > 0 && tokens[i].spaceBefore) spacedGaps++;
  }
  return { contentW, spacedGaps, naturalWidth: contentW + spacedGaps * spaceWidth };
}

// Returns the horizontal gap to add *before* token `index` (0 means first token).
// Only tokens with spaceBefore=true get extra width; CJK-adjacent tokens stay tight.
export function gapBefore(token, index, ctx) {
  if (index === 0 || !token.spaceBefore) return 0;
  return ctx.gapWidth;
}

export function resolveAlignment({ justified, centered, lastLine, spaceWidth, contentW, spacedGaps, maxWidth }) {
  if (justified && !lastLine && spacedGaps > 0) {
    const want = maxWidth - contentW;
    const extraTotal = Math.max(0, want - spaceWidth * spacedGaps);
    const capped = Math.min(extraTotal, spaceWidth * spacedGaps * 1.5);
    return { gapWidth: spaceWidth + capped / spacedGaps, align: 'left' };
  }
  if (centered) return { gapWidth: spaceWidth, align: 'center' };
  return { gapWidth: spaceWidth, align: 'left' };
}
