const ALLOWED_EXPORT_TYPES = new Set(['txt', 'pdf']);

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

/** Remove duplicate original+translated pairs, preserving order. */
function deduplicatePairs(originals, translations) {
  const seen = new Set();
  const uniqueOrig = [];
  const uniqueTrans = [];
  for (let i = 0; i < originals.length; i++) {
    const key = `${originals[i]}\x00${translations[i]}`;
    if (!seen.has(key)) {
      seen.add(key);
      uniqueOrig.push(originals[i]);
      uniqueTrans.push(translations[i]);
    }
  }
  return { originals: uniqueOrig, translations: uniqueTrans };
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

// @page margin:0 removes the browser's default header/footer (URL + date).
// Visible margins are handled by body padding instead.
const PDF_BASE_CSS = `
  @page { margin: 0; size: A4; }
  * { box-sizing: border-box; }
  body {
    font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Helvetica, Arial, sans-serif;
    color: #1e293b; margin: 0; padding: 1.8cm 2cm; background: #fff;
    line-height: 1.65; font-size: 13px;
    -webkit-print-color-adjust: exact; print-color-adjust: exact;
  }
  .header { margin-bottom: 28px; padding-bottom: 16px; border-bottom: 3px solid #f59e3a; }
  .header h1 { margin: 0 0 4px; font-size: 22px; font-weight: 700; color: #1e293b; }
  .header .meta { color: #64748b; font-size: 11px; line-height: 1.6; }
  .header .meta span { display: inline-block; margin-right: 16px; }
  @media print { body { padding: 1.8cm 2cm; } .no-print { display: none !important; } }
`;

function buildTranslationPdfHtml({ originalTexts, translatedTexts, mode, sourceLang, targetLang, url, title }) {
  const sl = (sourceLang || 'auto').toUpperCase();
  const tl = (targetLang || 'id').toUpperCase();
  const isBilingual = mode !== 'translation-only';
  const displayTitle = title || (isBilingual ? 'Bilingual Translation Export' : 'Translation Export');
  const { originals, translations } = deduplicatePairs(originalTexts, translatedTexts);

  const meta = [
    `<span>Date: ${timestamp()}</span>`,
    `<span>Language: ${sl} &rarr; ${tl}</span>`,
    `<span>Segments: ${originals.length}</span>`,
  ];
  if (url) meta.push(`<span>Source: ${esc(url.length > 65 ? url.slice(0, 62) + '...' : url)}</span>`);

  let body = '';
  if (isBilingual) {
    body += `<table class="tbl"><thead><tr><th class="th-src">${sl} (Original)</th><th class="th-tgt">${tl} (Translation)</th></tr></thead><tbody>`;
    for (let i = 0; i < originals.length; i++) {
      const cls = i % 2 ? ' class="stripe"' : '';
      body += `<tr${cls}><td>${esc(originals[i])}</td><td>${esc(translations[i])}</td></tr>`;
    }
    body += '</tbody></table>';
  } else {
    body += '<div class="single-col">';
    for (const t of translations) body += `<p>${esc(t)}</p>`;
    body += '</div>';
  }

  const extraCss = `
    .tbl { width: 100%; border-collapse: collapse; margin-top: 8px; }
    .tbl th, .tbl td { padding: 10px 14px; text-align: left; vertical-align: top; border: 1px solid #cbd5e1; font-size: 12.5px; line-height: 1.7; }
    .th-src { background: #f1f5f9; color: #334155; width: 50%; font-weight: 600; }
    .th-tgt { background: #f8fafc; color: #0f172a; width: 50%; font-weight: 600; }
    .tbl .stripe td { background: #fafafa; }
    .single-col p { margin: 0 0 12px; padding: 10px 14px; background: #f8fafc; border-left: 3px solid #f59e3a; border-radius: 4px; font-size: 13px; line-height: 1.7; }
  `;
  return wrapPdfPage(displayTitle, meta.join(''), body, extraCss);
}

function buildAiPdfHtml({ content, title: aiTitle, url }) {
  const displayTitle = aiTitle || 'AI Analysis Result';
  const meta = [`<span>Date: ${timestamp()}</span>`, `<span>Type: ${esc(displayTitle)}</span>`];
  if (url) meta.push(`<span>Source: ${esc(url.length > 65 ? url.slice(0, 62) + '...' : url)}</span>`);

  const extraCss = `
    .ai-body { margin-top: 8px; }
    .ai-body h2 { font-size: 17px; color: #0f172a; margin: 20px 0 8px; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; }
    .ai-body h3 { font-size: 15px; color: #1e293b; margin: 16px 0 6px; }
    .ai-body h4 { font-size: 13.5px; color: #334155; margin: 14px 0 4px; }
    .ai-body p { margin: 0 0 10px; }
    .ai-body ul, .ai-body ol { margin: 6px 0 12px 20px; padding: 0; }
    .ai-body li { margin: 3px 0; line-height: 1.65; }
    .ai-body code { background: #f1f5f9; color: #334155; padding: 1px 5px; border-radius: 3px; font-size: 12px; font-family: 'Cascadia Code', Consolas, monospace; }
    .ai-body strong { color: #0f172a; }
  `;
  return wrapPdfPage(displayTitle, meta.join(''), `<div class="ai-body">${markdownToHtml(content)}</div>`, extraCss);
}


function wrapPdfPage(title, metaHtml, bodyHtml, extraCss = '') {
  return `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>${esc(title)}</title>
<style>${PDF_BASE_CSS}${extraCss}</style></head>
<body>
  <div class="header"><h1>${esc(title)}</h1><div class="meta">${metaHtml}</div></div>
  ${bodyHtml}
  <script>
    window.addEventListener('load', () => setTimeout(() => window.print(), 600));
    window.addEventListener('afterprint', () => setTimeout(() => window.close(), 800));
  </script>
</body></html>`;
}

function buildTranslationTxt({ originalTexts, translatedTexts, mode, sourceLang, targetLang, url, title }) {
  const sl = (sourceLang || 'auto').toUpperCase();
  const tl = (targetLang || 'id').toUpperCase();
  const isBilingual = mode !== 'translation-only';
  const displayTitle = title || (isBilingual ? 'Bilingual Translation Export' : 'Translation Export');
  const { originals, translations } = deduplicatePairs(originalTexts, translatedTexts);
  const div = '─'.repeat(70);

  const lines = [div, `  ${displayTitle}`, div];
  lines.push(`  Date      : ${timestamp()}`);
  lines.push(`  Languages : ${sl} -> ${tl}`);
  lines.push(`  Segments  : ${originals.length}`);
  if (url) lines.push(`  Source URL: ${url}`);
  lines.push(div, '');

  if (isBilingual) {
    for (let i = 0; i < originals.length; i++) {
      lines.push(`${i + 1}.`, `  [${sl}]  ${originals[i]}`, `  [${tl}]  ${translations[i]}`, '');
    }
  } else {
    for (let i = 0; i < translations.length; i++) {
      lines.push(`${i + 1}. ${translations[i]}`, '');
    }
  }
  lines.push(div);
  return lines.join('\n');
}

function buildAiTxt({ content, title: aiTitle, url }) {
  const div = '─'.repeat(70);
  const lines = [div, `  ${aiTitle || 'AI Analysis Result'}`, div];
  lines.push(`  Date   : ${timestamp()}`);
  if (url) lines.push(`  Source : ${url}`);
  lines.push(div, '', content, '', div);
  return lines.join('\n');
}

async function openPrintPage(html) {
  await chrome.tabs.create({
    url: 'data:text/html;charset=utf-8,' + encodeURIComponent(html),
    active: true,
  });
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
    if (fileType === 'pdf') await openPrintPage(buildTranslationPdfHtml(opts));
    else await downloadTextFile(buildTranslationTxt(opts), filename);
    return true;
  }

  async function doExport({ fileType, content, filename = 'weblang-export', title, url }) {
    if (!ALLOWED_EXPORT_TYPES.has(fileType)) throw new Error(`Unsupported: ${fileType}`);
    if (fileType === 'pdf') await openPrintPage(buildAiPdfHtml({ content, title, url }));
    else await downloadTextFile(buildAiTxt({ content, title, url }), filename);
    return true;
  }

  return { doExport, exportTranslation };
})();
