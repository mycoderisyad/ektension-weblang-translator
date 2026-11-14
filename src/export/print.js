// Print page for PDF exports. The background stores the document in session
// storage and opens this page with the job id; the page renders it and opens
// the print dialog.

const PRINT_JOB_PREFIX = 'printJob:';

async function render() {
  const id = new URLSearchParams(window.location.search).get('job') || '';
  const key = `${PRINT_JOB_PREFIX}${id}`;
  const stored = await chrome.storage.session.get(key);
  const doc = stored?.[key];
  if (!doc) {
    document.body.textContent = 'This export is no longer available. Export again from the side panel.';
    return;
  }
  await chrome.storage.session.remove(key);

  document.title = doc.title || 'WebLang Translator';
  const style = document.createElement('style');
  style.textContent = doc.css || '';
  document.head.appendChild(style);
  // Built by the background from escaped text (see background/export.js).
  document.body.innerHTML = doc.body || '';

  window.addEventListener('afterprint', () => setTimeout(() => window.close(), 800));
  setTimeout(() => window.print(), 400);
}

render().catch((error) => {
  document.body.textContent = `Export failed: ${error?.message || error}`;
});
