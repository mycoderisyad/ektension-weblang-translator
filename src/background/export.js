import { LANGUAGES } from '../common/languages.js';

const ALLOWED_EXPORT_TYPES = new Set(['txt', 'pdf']);
const BRAND = 'WebLang Translator';
export const PRINT_PAGE = 'export/print.html';
const PRINT_JOB_PREFIX = 'printJob:';

function esc(str) {
  return String(str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function timestamp() {
  return new Date().toLocaleString('en-US', {
    year: 'numeric', month: 'long', day: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
}

function toBase64DataUrl(text, mime = 'text/plain') {
  return `data:${mime};base64,${btoa(unescape(encodeURIComponent(text)))}`;
}

function languageLabel(code, fallback) {
  const value = code || fallback;
  if (value === 'auto') return 'Auto-detect';
  return LANGUAGES.find((language) => language.code === value)?.name || String(value).toUpperCase();
}

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

const normalize = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();
const foldKey = (text) => normalize(text).toLocaleLowerCase();

/**
 * Study list for the export: one row per distinct original, in page order.
 * Repeated words or sentences are listed once, and entries the provider left
 * unchanged (names, text already in the target language) are dropped.
 */
export function toStudyPairs(originals = [], translations = []) {
  const seen = new Set();
  const pairs = [];
  for (let i = 0; i < originals.length; i++) {
    const original = normalize(originals[i]);
    const translation = normalize(translations[i]);
    if (!original || !translation) continue;
    const key = foldKey(original);
    if (key === foldKey(translation) || seen.has(key)) continue;
    seen.add(key);
    pairs.push({ original, translation });
  }
  return pairs;
}

/** Lightweight markdown → HTML for AI results. */
function markdownToHtml(raw) {
  let html = esc(raw);
  html = html.replace(/^### (.+)$/gm, '<h4>$1</h4>');
  html = html.replace(/^## (.+)$/gm, '<h3>$1</h3>');
  html = html.replace(/^# (.+)$/gm, '<h2>$1</h2>');
  html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/__(.+?)__/g, '<strong>$1</strong>');
  html = html.replace(/(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)/g, '<em>$1</em>');
  html = html.replace(/(?<!_)_(?!_)(.+?)(?<!_)_(?!_)/g, '<em>$1</em>');
  html = html.replace(/^(\s*)[*\-] (.+)$/gm, '$1<li>$2</li>');
  html = html.replace(/((?:<li>.*<\/li>\n?)+)/g, '<ul>$1</ul>');
  html = html.replace(/^\d+\.\s+(.+)$/gm, '<li>$1</li>');
  html = html.replace(/((?:<li>.*<\/li>\n?)+)/g, (m) => m.includes('<ul>') ? m : `<ol>${m}</ol>`);
  html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
  html = html.replace(/\n{2,}/g, '</p><p>');
  html = html.replace(/\n/g, '<br>');
  return `<p>${html}</p>`;
}

// `@page { margin: 0 }` removes the browser's own header and footer (URL and
// date). Page margins come from the repeating table header/footer spacers
// instead, so every page keeps them, not just the first and last. The
// watermark and footer are `position: fixed`, which print on every page.
const PDF_BASE_CSS = `
  @page { margin: 0; size: A4; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #fff; }
  body {
    font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, 'Noto Sans', Helvetica, Arial, sans-serif;
    color: #1f2937; line-height: 1.6; font-size: 12.5px;
    -webkit-print-color-adjust: exact; print-color-adjust: exact;
  }
  .sheet { position: relative; z-index: 1; width: 100%; border-collapse: collapse; }
  .sheet > thead > tr > td, .sheet > tfoot > tr > td, .sheet > tbody > tr > td { padding: 0; border: 0; }
  .space-top { height: 15mm; }
  .space-bottom { height: 18mm; }
  .content { padding: 0 16mm; }

  .watermark {
    position: fixed; top: 50%; left: 50%; z-index: 0; pointer-events: none;
    transform: translate(-50%, -50%) rotate(-32deg);
    font-size: 58px; font-weight: 800; letter-spacing: 2px; white-space: nowrap;
    color: rgba(245, 158, 58, 0.09);
  }
  .page-footer {
    position: fixed; left: 16mm; right: 16mm; bottom: 8mm; z-index: 2;
    display: flex; justify-content: space-between; gap: 12px;
    font-size: 9.5px; color: #94a3b8;
  }
  .page-footer .origin { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

  .doc-head { margin-bottom: 14px; padding-bottom: 12px; border-bottom: 2px solid #f59e3a; }
  .doc-brand { margin: 0 0 4px; font-size: 10px; font-weight: 700; letter-spacing: .6px; text-transform: uppercase; color: #b45309; }
  .doc-title { margin: 0 0 6px; font-size: 20px; line-height: 1.3; font-weight: 700; color: #0f172a; overflow-wrap: anywhere; }
  .doc-meta { margin: 0; font-size: 10.5px; line-height: 1.6; color: #64748b; overflow-wrap: anywhere; }
  .doc-meta span { margin-right: 14px; white-space: nowrap; }
  .doc-meta a { color: #0d9488; text-decoration: none; }
  @media screen {
    body { background: #e5e7eb; }
    .sheet { max-width: 210mm; margin: 0 auto; background: #fff; }
  }
`;

const TABLE_CSS = `
  .tbl { width: 100%; border-collapse: collapse; table-layout: fixed; }
  .tbl th, .tbl td { padding: 7px 10px; text-align: left; vertical-align: top; border: 1px solid #cbd5e1; font-size: 12px; line-height: 1.55; overflow-wrap: anywhere; }
  .tbl th { background: #f1f5f9; color: #334155; font-size: 11px; font-weight: 700; }
  .tbl .num { width: 34px; padding-left: 4px; padding-right: 6px; text-align: right; color: #94a3b8; font-size: 10.5px; font-variant-numeric: tabular-nums; }
  .tbl tbody tr { break-inside: avoid; page-break-inside: avoid; }
  .tbl tbody tr:nth-child(even) td { background: #fafafa; }
  .tbl td.tgt { color: #0f172a; }
  .empty { margin: 24px 0; color: #64748b; }
`;

const AI_CSS = `
  .ai-body h2 { font-size: 17px; color: #0f172a; margin: 20px 0 8px; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; break-after: avoid; }
  .ai-body h3 { font-size: 15px; color: #1e293b; margin: 16px 0 6px; break-after: avoid; }
  .ai-body h4 { font-size: 13.5px; color: #334155; margin: 14px 0 4px; break-after: avoid; }
  .ai-body p { margin: 0 0 10px; }
  .ai-body ul, .ai-body ol { margin: 6px 0 12px 20px; padding: 0; }
  .ai-body li { margin: 3px 0; line-height: 1.65; }
  .ai-body code { background: #f1f5f9; color: #334155; padding: 1px 5px; border-radius: 3px; font-size: 12px; font-family: 'Cascadia Code', Consolas, monospace; }
  .ai-body strong { color: #0f172a; }
`;

function sourceMeta(url) {
  if (!url) return '';
  const label = esc(url.length > 90 ? `${url.slice(0, 87)}...` : url);
  return /^https?:\/\//i.test(url) ? `<span>Source: <a href="${esc(url)}">${label}</a></span>` : `<span>Source: ${label}</span>`;
}

function pairsTable(pairs, { bilingual, sourceLabel, targetLabel }) {
  if (!pairs.length) return '<p class="empty">No translated text to export yet.</p>';
  const head = bilingual
    ? `<th class="num">#</th><th>${esc(sourceLabel)}</th><th>${esc(targetLabel)}</th>`
    : `<th class="num">#</th><th>${esc(targetLabel)}</th>`;
  const rows = pairs.map((pair, index) => (bilingual
    ? `<tr><td class="num">${index + 1}</td><td>${esc(pair.original)}</td><td class="tgt">${esc(pair.translation)}</td></tr>`
    : `<tr><td class="num">${index + 1}</td><td class="tgt">${esc(pair.translation)}</td></tr>`)).join('');
  return `<table class="tbl"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>`;
}

/** @returns {{ title: string, css: string, body: string }} parts of the print document */
export function buildTranslationPrintDoc({ originalTexts, translatedTexts, mode, sourceLang, targetLang, url, title }) {
  const bilingual = mode !== 'translation-only';
  const pairs = toStudyPairs(originalTexts, translatedTexts);
  const sourceLabel = languageLabel(sourceLang, 'auto');
  const targetLabel = languageLabel(targetLang, 'id');
  const meta = [
    `<span>${esc(sourceLabel)} &rarr; ${esc(targetLabel)}</span>`,
    `<span>${pairs.length} entries</span>`,
    `<span>${esc(timestamp())}</span>`,
    sourceMeta(url),
  ].join('');

  return printDoc({
    title: title || (bilingual ? 'Bilingual translation' : 'Translation'),
    metaHtml: meta,
    bodyHtml: pairsTable(pairs, { bilingual, sourceLabel: `${sourceLabel} (original)`, targetLabel: `${targetLabel} (translation)` }),
    extraCss: TABLE_CSS,
    origin: hostOf(url),
  });
}

function buildAiPrintDoc({ content, title: aiTitle, url }) {
  return printDoc({
    title: aiTitle || 'AI Analysis Result',
    metaHtml: `<span>${esc(timestamp())}</span>${sourceMeta(url)}`,
    bodyHtml: `<div class="ai-body">${markdownToHtml(content)}</div>`,
    extraCss: AI_CSS,
    origin: hostOf(url),
  });
}

function printDoc({ title, metaHtml, bodyHtml, extraCss = '', origin = '' }) {
  return {
    title,
    css: `${PDF_BASE_CSS}${extraCss}`,
    body: `
  <div class="watermark" aria-hidden="true">${BRAND}</div>
  <div class="page-footer"><span>Translated with ${BRAND}</span><span class="origin">${esc(origin)}</span></div>
  <table class="sheet">
    <thead><tr><td><div class="space-top"></div></td></tr></thead>
    <tfoot><tr><td><div class="space-bottom"></div></td></tr></tfoot>
    <tbody><tr><td><div class="content">
      <div class="doc-head">
        <p class="doc-brand">${BRAND}</p>
        <h1 class="doc-title">${esc(title)}</h1>
        <p class="doc-meta">${metaHtml}</p>
      </div>
      ${bodyHtml}
    </div></td></tr></tbody>
  </table>`,
  };
}

/** The print document as one standalone HTML file (previews and tests). */
export function toHtmlDocument({ title, css, body }) {
  return `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>${esc(title)}</title><style>${css}</style></head><body>${body}</body></html>`;
}

export function buildTranslationTxt({ originalTexts, translatedTexts, mode, sourceLang, targetLang, url, title }) {
  const sl = (sourceLang || 'auto').toUpperCase();
  const tl = (targetLang || 'id').toUpperCase();
  const isBilingual = mode !== 'translation-only';
  const displayTitle = title || (isBilingual ? 'Bilingual Translation Export' : 'Translation Export');
  const pairs = toStudyPairs(originalTexts, translatedTexts);
  const div = '─'.repeat(70);

  const lines = [div, `  ${displayTitle}`, div];
  lines.push(`  Date      : ${timestamp()}`);
  lines.push(`  Languages : ${sl} -> ${tl}`);
  lines.push(`  Entries   : ${pairs.length}`);
  if (url) lines.push(`  Source URL: ${url}`);
  lines.push(div, '');

  pairs.forEach((pair, index) => {
    if (isBilingual) {
      lines.push(`${index + 1}.`, `  [${sl}]  ${pair.original}`, `  [${tl}]  ${pair.translation}`, '');
    } else {
      lines.push(`${index + 1}. ${pair.translation}`, '');
    }
  });
  lines.push(div, `  Translated with ${BRAND}`, div);
  return lines.join('\n');
}

function buildAiTxt({ content, title: aiTitle, url }) {
  const div = '─'.repeat(70);
  const lines = [div, `  ${aiTitle || 'AI Analysis Result'}`, div];
  lines.push(`  Date   : ${timestamp()}`);
  if (url) lines.push(`  Source : ${url}`);
  lines.push(div, '', content, '', div, `  Generated with ${BRAND}`, div);
  return lines.join('\n');
}

/**
 * Opens the extension's print page for a document. The document is handed
 * over through session storage instead of a `data:` URL, whose length limit
 * long pages would exceed.
 */
async function openPrintPage(doc) {
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  await chrome.storage.session.set({ [`${PRINT_JOB_PREFIX}${id}`]: doc });
  await chrome.tabs.create({ url: chrome.runtime.getURL(`${PRINT_PAGE}?job=${id}`), active: true });
}

async function downloadTextFile(content, filename) {
  await chrome.downloads.download({
    url: toBase64DataUrl(content, 'text/plain'),
    filename: `${filename}.txt`,
    conflictAction: 'uniquify',
    saveAs: true,
  });
}

export const ExportUtils = (() => {
  async function exportTranslation(opts) {
    const { fileType = 'txt' } = opts;
    if (!ALLOWED_EXPORT_TYPES.has(fileType)) throw new Error(`Unsupported: ${fileType}`);
    const filename = `translation-${(opts.sourceLang || 'auto').toLowerCase()}-to-${(opts.targetLang || 'id').toLowerCase()}`;
    if (fileType === 'pdf') await openPrintPage(buildTranslationPrintDoc(opts));
    else await downloadTextFile(buildTranslationTxt(opts), filename);
    return true;
  }

  async function doExport({ fileType, content, filename = 'weblang-export', title, url }) {
    if (!ALLOWED_EXPORT_TYPES.has(fileType)) throw new Error(`Unsupported: ${fileType}`);
    if (fileType === 'pdf') await openPrintPage(buildAiPrintDoc({ content, title, url }));
    else await downloadTextFile(buildAiTxt({ content, title, url }), filename);
    return true;
  }

  return { doExport, exportTranslation };
})();
