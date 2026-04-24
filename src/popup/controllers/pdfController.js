import { loadPdf, renderPage, extractParagraphs } from '../../common/pdfParser.js';
import { createTranslatedPdf } from '../../common/pdfModifier.js';
import { StorageUtils } from '../../common/storage.js';

const MAX_FILE_SIZE = 10 * 1024 * 1024;
const VIEWER_WIDTH = 360;
const BATCH_SIZE = 10;

export function createPdfController({ sendToBackground, setStatus }) {
  let pdfBytes = null;
  let pdf = null;
  let translatedBytes = null;
  let pageData = [];
  let isTranslating = false;
  const els = {};

  function cache() {
    for (const id of [
      'pdfSourceLang', 'pdfTargetLang',
      'pdfDropZone', 'pdfFileInput', 'pdfSelectBtn',
      'pdfFileInfo', 'pdfFileName', 'pdfFileMeta',
      'pdfActions', 'pdfTranslateBtn', 'pdfClearBtn',
      'pdfProgress', 'pdfProgressFill', 'pdfProgressText',
      'pdfViewer', 'pdfResultActions', 'pdfExportTxtBtn', 'pdfExportPdfBtn',
    ]) els[id] = document.getElementById(id);
  }

  function show(el) { if (el) el.hidden = false; }
  function hide(el) { if (el) el.hidden = true; }
  function flash(msg, ms = 2000) { setStatus(msg); if (ms > 0) setTimeout(() => setStatus(''), ms); }
  function prog(pct, label) {
    if (els.pdfProgressFill) els.pdfProgressFill.style.width = `${pct}%`;
    if (els.pdfProgressText) els.pdfProgressText.textContent = label;
  }

  async function renderPages(doc) {
    if (!els.pdfViewer) return;
    els.pdfViewer.innerHTML = '';
    for (let i = 1; i <= doc.numPages; i++) {
      const pg = await doc.getPage(i);
      const sc = VIEWER_WIDTH / pg.getViewport({ scale: 1 }).width;
      const wrap = document.createElement('div');
      wrap.className = 'pdf-page';
      const cv = document.createElement('canvas');
      wrap.appendChild(cv);
      await renderPage(doc, i, cv, sc);
      wrap.style.width = `${cv.width}px`;
      wrap.style.height = `${cv.height}px`;
      els.pdfViewer.appendChild(wrap);
    }
  }

  async function handleFile(file) {
    if (!file || file.type !== 'application/pdf') return flash('Select a valid PDF');
    if (file.size > MAX_FILE_SIZE) return flash('File too large (max 10 MB)');
    setStatus('Loading PDF...');
    try {
      const raw = await file.arrayBuffer();
      pdfBytes = new Uint8Array(raw);
      pdf = await loadPdf(pdfBytes.slice().buffer);
      translatedBytes = null; pageData = [];
      if (els.pdfFileName) els.pdfFileName.textContent = file.name;
      if (els.pdfFileMeta) els.pdfFileMeta.textContent = `${pdf.numPages} page${pdf.numPages > 1 ? 's' : ''}`;
      show(els.pdfFileInfo); show(els.pdfActions); show(els.pdfViewer);
      hide(els.pdfDropZone); hide(els.pdfProgress); hide(els.pdfResultActions);
      await renderPages(pdf);
      flash('PDF loaded', 1500);
    } catch (e) { console.error('[PDF]', e); flash('Failed to load PDF', 2500); }
  }

  async function translatePdf() {
    if (!pdf || !pdfBytes || isTranslating) return;
    const from = els.pdfSourceLang?.value || document.getElementById('sourceLang')?.value || 'auto';
    const to = els.pdfTargetLang?.value || document.getElementById('targetLang')?.value || 'id';
    isTranslating = true;
    if (els.pdfTranslateBtn) els.pdfTranslateBtn.disabled = true;
    show(els.pdfProgress); hide(els.pdfResultActions);
    prog(0, 'Extracting text...');

    try {
      pageData = [];
      for (let i = 1; i <= pdf.numPages; i++) {
        const { paragraphs, pageWidth } = await extractParagraphs(pdf, i);
        pageData.push({ pageIndex: i - 1, paragraphs, pageWidth });
      }
      const allTexts = pageData.flatMap((p) => p.paragraphs.map((l) => l.text));
      if (!allTexts.length) {
        flash('No text found', 2500); hide(els.pdfProgress);
        isTranslating = false; if (els.pdfTranslateBtn) els.pdfTranslateBtn.disabled = false;
        return;
      }

      const results = [];
      for (let i = 0; i < allTexts.length; i += BATCH_SIZE) {
        prog(Math.round((i / allTexts.length) * 70), `Translating ${i + 1}/${allTexts.length}...`);
        const res = await sendToBackground({ type: 'TRANSLATE_PDF_BATCH', texts: allTexts.slice(i, i + BATCH_SIZE), from, to });
        results.push(...(res?.success && res.translations ? res.translations : allTexts.slice(i, i + BATCH_SIZE).map(() => null)));
      }

      let idx = 0;
      for (const p of pageData) for (const para of p.paragraphs) para.translated = results[idx++] || null;

      prog(80, 'Modifying PDF...');
      translatedBytes = await createTranslatedPdf(pdfBytes, pageData, (msg) => prog(80, msg));
      prog(90, 'Rendering...');
      await renderPages(await loadPdf(translatedBytes.slice().buffer));
      prog(100, 'Done');
      show(els.pdfResultActions);
      flash('PDF translated');
    } catch (e) { console.error('[PDF]', e); flash('Translation failed', 2500); hide(els.pdfProgress); }
    isTranslating = false;
    if (els.pdfTranslateBtn) els.pdfTranslateBtn.disabled = false;
  }

  function blobUrl(blob) {
    return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });
  }

  function syncPdfLanguageFromMain() {
    const mainSource = document.getElementById('sourceLang');
    const mainTarget = document.getElementById('targetLang');
    if (els.pdfSourceLang && mainSource?.value) {
      els.pdfSourceLang.value = mainSource.value;
    }
    if (els.pdfTargetLang && mainTarget?.value) {
      els.pdfTargetLang.value = mainTarget.value;
    }
  }

  async function syncMainLanguageFromPdf() {
    const mainSource = document.getElementById('sourceLang');
    const mainTarget = document.getElementById('targetLang');
    const nextSource = els.pdfSourceLang?.value || mainSource?.value || 'auto';
    const nextTarget = els.pdfTargetLang?.value || mainTarget?.value || 'id';

    if (mainSource) {
      mainSource.value = nextSource;
    }
    if (mainTarget) {
      mainTarget.value = nextTarget;
    }

    await StorageUtils.set({ sourceLang: nextSource, targetLang: nextTarget });
  }

  async function exportResult(fmt) {
    if (!pageData.length) return;
    const title = els.pdfFileName?.textContent || 'PDF Translation';
    if (fmt === 'pdf') {
      if (!translatedBytes) return flash('No translated PDF');
      const url = await blobUrl(new Blob([translatedBytes], { type: 'application/pdf' }));
      const name = title.replace(/[^a-zA-Z0-9 _-]/g, '').trim();
      const r = await sendToBackground({ type: 'DOWNLOAD_PDF_FILE', dataUrl: url, filename: `WebLang-PDF-${name}.pdf` });
      flash(r?.success ? 'PDF saved!' : (r?.error || 'Export failed'));
    } else {
      const txt = pageData.map((p) => `--- Page ${p.pageIndex + 1} ---\n\n${p.paragraphs.map((l) => l.translated || l.text).join('\n')}`).join('\n\n');
      const r = await sendToBackground({ type: 'EXPORT_CONTENT', fileType: 'txt', content: txt, title: `WebLang PDF - ${title}` });
      flash(r?.success ? 'Exported as TXT' : 'Export failed');
    }
  }

  function clear() {
    pdfBytes = null; pdf = null; translatedBytes = null; pageData = []; isTranslating = false;
    if (els.pdfFileInput) els.pdfFileInput.value = '';
    if (els.pdfViewer) els.pdfViewer.innerHTML = '';
    hide(els.pdfFileInfo); hide(els.pdfActions); hide(els.pdfProgress); hide(els.pdfViewer); hide(els.pdfResultActions);
    show(els.pdfDropZone);
    if (els.pdfTranslateBtn) els.pdfTranslateBtn.disabled = false;
  }

  function bind() {
    cache();
    syncPdfLanguageFromMain();

    document.getElementById('sourceLang')?.addEventListener('change', syncPdfLanguageFromMain);
    document.getElementById('targetLang')?.addEventListener('change', syncPdfLanguageFromMain);
    els.pdfSourceLang?.addEventListener('change', syncMainLanguageFromPdf);
    els.pdfTargetLang?.addEventListener('change', syncMainLanguageFromPdf);

    els.pdfSelectBtn?.addEventListener('click', () => els.pdfFileInput?.click());
    els.pdfFileInput?.addEventListener('change', (e) => { if (e.target.files?.[0]) handleFile(e.target.files[0]); });
    els.pdfDropZone?.addEventListener('dragover', (e) => { e.preventDefault(); els.pdfDropZone.classList.add('drag-over'); });
    els.pdfDropZone?.addEventListener('dragleave', () => els.pdfDropZone.classList.remove('drag-over'));
    els.pdfDropZone?.addEventListener('drop', (e) => {
      e.preventDefault(); els.pdfDropZone.classList.remove('drag-over');
      if (e.dataTransfer?.files?.[0]) handleFile(e.dataTransfer.files[0]);
    });
    els.pdfTranslateBtn?.addEventListener('click', translatePdf);
    els.pdfClearBtn?.addEventListener('click', clear);
    els.pdfExportTxtBtn?.addEventListener('click', () => exportResult('txt'));
    els.pdfExportPdfBtn?.addEventListener('click', () => exportResult('pdf'));
  }

  return { bind };
}
