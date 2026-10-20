import { StorageUtils } from '../../common/storage.js';
import { isFeatureEnabled } from '../../common/featureFlags.js';
import { AI_KEEPALIVE_PORT, RuntimeEvents } from '../../common/runtimeEvents.js';
import { t } from '../../common/i18n.js';
import { setButtonLabel } from '../utils/buttonLabel.js';

const BUTTON_CONFIG = {
  AI_SUMMARIZE: { id: 'summarizeBtn', label: t('summarize', 'Summarize'), busy: t('summarizing', 'Summarizing…') },
  AI_ANALYZE: { id: 'analyzeBtn', label: t('analyze', 'Analyze'), busy: t('analyzing', 'Analyzing…') },
  AI_KEYWORDS: { id: 'keywordsBtn', label: t('keywords', 'Keywords'), busy: t('extractingKeywords', 'Extracting…') },
};

// Slightly longer than the background job budget (200 s), so the background
// normally reports its own timeout first.
const AI_REQUEST_WAIT_MS = 240_000;
const KEEPALIVE_INTERVAL_MS = 20_000;
const AI_RESULT_KEYS = ['aiLastResult', 'aiLastStructuredResult', 'aiLastMeta', 'aiLastType', 'aiLastTargetLang', 'aiLastUpdatedAt'];

const labels = {
  sentiment: () => t('sentiment', 'Sentiment'),
  readability: () => t('readability', 'Readability'),
  themes: () => t('themes', 'Themes'),
  observations: () => t('observations', 'Observations'),
  notSpecified: () => t('notSpecified', 'Not specified'),
  summary: () => t('summaryTitle', 'Summary'),
};

function resultToText(result) {
  if (!result) return '';
  if (result.kind === 'summary') {
    return result.sections.map((section) => [section.heading, section.body].filter(Boolean).join('\n')).join('\n\n');
  }
  if (result.kind === 'analysis') {
    return [
      `${labels.sentiment()}: ${result.sentiment || labels.notSpecified()}`,
      `${labels.readability()}: ${result.readability || labels.notSpecified()}`,
      result.themes?.length ? `${labels.themes()}: ${result.themes.join(', ')}` : '',
      ...(result.observations || []),
    ].filter(Boolean).join('\n\n');
  }
  return (result.keywords || []).join(', ');
}

function appendList(container, items) {
  if (!items?.length) return;
  const list = document.createElement('ul');
  items.forEach((item) => {
    const li = document.createElement('li');
    li.textContent = item;
    list.appendChild(li);
  });
  container.appendChild(list);
}

/** Localized, actionable text for the error codes the background returns. */
function describeError(response) {
  const details = response?.details || {};
  const status = Number(details.status) || 0;
  const byCode = {
    timeout: t('aiErrorTimeout', 'The AI provider did not answer in time. Try again or use a shorter selection.'),
    blocked: t('aiErrorBlocked', 'The AI provider refused this content.'),
    truncated: t('aiErrorTruncated', 'The AI response was cut off. Try a shorter selection.'),
    invalid_response: t('aiErrorInvalid', 'The AI returned an incomplete response. Please try again.'),
    missing_key: t('aiErrorMissingKey', 'Add an API key for the selected AI provider in settings.'),
    network_error: t('aiErrorNetwork', 'Could not reach the AI provider. Check your connection.'),
  };
  if (status === 401 || status === 403) return t('aiErrorAuth', 'The API key was rejected. Check it in settings.');
  if (status === 429) return t('aiErrorRateLimit', 'The AI provider is rate limiting requests. Wait a moment and retry.');
  return byCode[details.code] || response?.error || t('unknownError', 'Unknown error');
}

function samePage(a, b) {
  const strip = (url) => String(url || '').split('#')[0];
  return !!a && strip(a) === strip(b);
}

export function createAiController({ sendToContent, sendToBackground, ensureContentScript, setStatus, getActiveTab }) {
  let activeRequestId = '';
  let lastRequestType = '';
  let refreshTimer = null;
  let refresh = { key: '', promise: null };
  let refreshSeq = 0;

  function setButtonsBusy(activeType, busy) {
    Object.entries(BUTTON_CONFIG).forEach(([type, config]) => {
      const button = document.getElementById(config.id);
      if (!button) return;
      button.disabled = busy;
      setButtonLabel(button, busy && type === activeType ? config.busy : config.label);
    });
  }

  function showProgress(visible, current = 0, total = 1, stage = '') {
    const wrapper = document.getElementById('aiProgress');
    if (!wrapper) return;
    wrapper.hidden = !visible;
    const bar = document.getElementById('aiProgressBar');
    if (bar) { bar.max = Math.max(total, 1); bar.value = current; }
    const text = document.getElementById('aiProgressText');
    if (text) {
      text.textContent = stage === 'synthesizing'
        ? t('combiningResults', 'Combining results…')
        : stage === 'analyzing'
          ? t('analyzingContent', 'Analyzing content…')
          : t('preparingAnalysis', 'Preparing analysis…');
    }
    const count = document.getElementById('aiProgressCount');
    if (count) count.textContent = total > 1 ? `${current}/${total}` : '';
  }

  function hideError() {
    const error = document.getElementById('aiError');
    if (error) error.hidden = true;
  }

  function showError(response) {
    const wrapper = document.getElementById('aiError');
    const text = document.getElementById('aiErrorText');
    if (!wrapper || !text) return;
    const details = response?.details || {};
    const provider = details.provider ? `${details.provider}${details.model ? ` / ${details.model}` : ''}: ` : '';
    text.textContent = `${provider}${describeError(response)}`;
    text.title = response?.error || '';
    wrapper.hidden = false;
  }

  function renderResult(result, meta = {}) {
    const wrapper = document.getElementById('aiResult');
    const body = document.getElementById('aiResultBody');
    const title = document.getElementById('aiResultTitle');
    const metadata = document.getElementById('aiResultMeta');
    if (!wrapper || !body || !result) return;
    body.replaceChildren();

    if (result.kind === 'summary') {
      if (title) title.textContent = labels.summary();
      result.sections.forEach((section) => {
        if (section.heading) {
          const heading = document.createElement('h4');
          heading.textContent = section.heading;
          body.appendChild(heading);
        }
        const paragraph = document.createElement('p');
        paragraph.textContent = section.body;
        body.appendChild(paragraph);
      });
    } else if (result.kind === 'analysis') {
      if (title) title.textContent = t('analysisTitle', 'Analysis');
      const facts = document.createElement('dl');
      [[labels.sentiment(), result.sentiment], [labels.readability(), result.readability]].forEach(([term, value]) => {
        const dt = document.createElement('dt');
        const dd = document.createElement('dd');
        dt.textContent = term;
        dd.textContent = value || labels.notSpecified();
        facts.append(dt, dd);
      });
      body.appendChild(facts);
      [[labels.themes(), result.themes], [labels.observations(), result.observations]].forEach(([heading, items]) => {
        if (!items?.length) return;
        const h4 = document.createElement('h4');
        h4.textContent = heading;
        body.appendChild(h4);
        appendList(body, items);
      });
    } else {
      if (title) title.textContent = t('keywords', 'Keywords');
      const list = document.createElement('div');
      list.className = 'keyword-list';
      (result.keywords || []).forEach((keyword) => {
        const item = document.createElement('span');
        item.textContent = keyword;
        list.appendChild(item);
      });
      body.appendChild(list);
    }

    if (metadata) {
      metadata.textContent = [
        meta.provider,
        meta.model,
        meta.wordCount ? t('wordsCount', `${meta.wordCount} words`, [String(meta.wordCount)]) : '',
        meta.truncated ? t('sourceShortened', 'source shortened') : '',
      ].filter(Boolean).join(' · ');
    }
    wrapper.hidden = false;
  }

  function hideResult() {
    const result = document.getElementById('aiResult');
    if (result) result.hidden = true;
  }

  // ── Page context ────────────────────────────────────────────────

  async function readContext(tabId, kind, seq) {
    const meta = document.getElementById('aiSourceMeta');
    const setMeta = (text) => {
      if (meta && seq === refreshSeq) meta.textContent = text;
    };

    const ready = await ensureContentScript(tabId);
    if (!ready) {
      setMeta(t('aiUnavailablePage', 'AI analysis is not available on this page.'));
      return { code: 'unsupported_page' };
    }
    const response = await sendToContent({ type: 'GET_ANALYSIS_CONTEXT', kind }, 12_000, tabId);
    if (!response?.success) {
      const code = response?.code || 'no_content';
      setMeta(code === 'no_selection'
        ? t('aiSelectFirst', 'Select text on the page first.')
        : t('aiNoContent', 'No readable page content found.'));
      return { code };
    }
    const { context } = response;
    const count = context.wordCount.toLocaleString();
    setMeta(context.kind === 'selection'
      ? t('wordsSelected', `${count} words selected`, [count])
      : t('wordsCount', `${count} words`, [count]));
    return { context };
  }

  /**
   * Reads the active tab's text for the chosen source. A refresh already in
   * flight is reused only when it is for the same tab and source.
   */
  async function refreshContext() {
    const tab = await getActiveTab?.();
    const kind = document.getElementById('aiSource')?.value || 'page';
    const key = `${tab?.id || 'none'}:${kind}`;
    if (refresh.promise && refresh.key === key) return refresh.promise;

    const seq = ++refreshSeq;
    const promise = readContext(tab?.id || null, kind, seq).then((result) => ({ ...result, tab }));
    refresh = { key, promise };
    promise.finally(() => {
      if (refresh.promise === promise) refresh = { key: '', promise: null };
    });
    return promise;
  }

  function scheduleContextRefresh() {
    if (activeRequestId) return;
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      refreshContext();
      showStoredResultForActivePage();
    }, 250);
  }

  /**
   * The side panel outlives the page it describes, so the source line and the
   * stored result follow tab switches and navigation.
   */
  function watchActivePage() {
    try {
      chrome.tabs.onActivated.addListener(scheduleContextRefresh);
      chrome.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
        if (!changeInfo.url && changeInfo.status !== 'complete') return;
        const activeTab = await getActiveTab?.();
        if (activeTab?.id && activeTab.id !== tabId) return;
        scheduleContextRefresh();
      });
    } catch {
      // tabs API unavailable — the initial read still applies.
    }

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) scheduleContextRefresh();
    });
  }

  // ── Requests ────────────────────────────────────────────────────

  function openKeepAlive() {
    try {
      const port = chrome.runtime.connect({ name: AI_KEEPALIVE_PORT });
      const timer = setInterval(() => {
        try { port.postMessage({ type: 'ping' }); } catch { clearInterval(timer); }
      }, KEEPALIVE_INTERVAL_MS);
      return () => {
        clearInterval(timer);
        try { port.disconnect(); } catch { /* already closed */ }
      };
    } catch {
      return () => {};
    }
  }

  function finishRequest(type) {
    activeRequestId = '';
    setButtonsBusy(type, false);
    showProgress(false);
  }

  async function handleAIRequest(aiType) {
    if (activeRequestId) return;
    lastRequestType = aiType;
    hideError();

    const prefs = await StorageUtils.get(['homeFeatureFlags']);
    if (!isFeatureEnabled(prefs.homeFeatureFlags, 'aiAnalysis')) {
      showError({ error: t('aiDisabled', 'AI Analysis is disabled in settings.') });
      return;
    }

    const requestId = crypto.randomUUID();
    activeRequestId = requestId;
    setButtonsBusy(aiType, true);
    showProgress(true, 0, 1);

    const { context, code } = await refreshContext();
    if (activeRequestId !== requestId) return;
    if (!context?.text) {
      finishRequest(aiType);
      showError({
        error: code === 'unsupported_page'
          ? t('aiUnavailablePage', 'AI analysis is not available on this page.')
          : code === 'no_selection'
            ? t('aiSelectFirst', 'Select text on the page first.')
            : t('aiNoContent', 'No readable page content found.'),
      });
      return;
    }

    setStatus(t('aiInProgress', 'AI analysis in progress…'));
    const closeKeepAlive = openKeepAlive();
    const targetLang = document.getElementById('targetLang')?.value || 'id';
    let response;
    try {
      response = await sendToBackground({ type: aiType, requestId, sourceContext: context, targetLang }, AI_REQUEST_WAIT_MS);
    } finally {
      closeKeepAlive();
    }

    // Cancelled, or superseded while waiting.
    if (activeRequestId !== requestId) return;
    finishRequest(aiType);

    if (!response?.success) {
      if (response?.details?.code === 'timeout') {
        // Make sure the background stops spending quota on this job.
        sendToBackground({ type: 'AI_CANCEL', requestId });
      }
      if (response?.details?.code !== 'cancelled') showError(response);
      setStatus('');
      return;
    }

    const meta = { ...response.meta, url: context.url, title: context.title };
    await StorageUtils.setLocal({
      aiLastResult: resultToText(response.result),
      aiLastStructuredResult: response.result,
      aiLastMeta: meta,
      aiLastType: aiType,
      aiLastTargetLang: targetLang,
      aiLastUpdatedAt: Date.now(),
    });
    renderResult(response.result, meta);
    setStatus(t('aiComplete', 'AI analysis complete.'));
  }

  function cancel() {
    const requestId = activeRequestId;
    if (!requestId) return;
    const type = lastRequestType;
    finishRequest(type);
    sendToBackground({ type: 'AI_CANCEL', requestId });
    setStatus(t('aiCancelled', 'AI request cancelled.'));
  }

  function clearResult() {
    hideResult();
    StorageUtils.removeLocal(AI_RESULT_KEYS);
  }

  async function copyResult() {
    const data = await StorageUtils.getLocal(['aiLastResult']);
    if (!data.aiLastResult) return;
    await navigator.clipboard.writeText(data.aiLastResult);
    setStatus(t('aiCopied', 'AI result copied.'));
  }

  /** Shows the stored result only while its source page is the active tab. */
  async function showStoredResultForActivePage() {
    if (activeRequestId) return;
    const [stored, tab] = await Promise.all([
      StorageUtils.getLocal(['aiLastStructuredResult', 'aiLastMeta']),
      getActiveTab?.(),
    ]);
    if (stored.aiLastStructuredResult && samePage(stored.aiLastMeta?.url, tab?.url)) {
      renderResult(stored.aiLastStructuredResult, stored.aiLastMeta);
    } else {
      hideResult();
    }
  }

  function bind() {
    Object.keys(BUTTON_CONFIG).forEach((type) => {
      document.getElementById(BUTTON_CONFIG[type].id)?.addEventListener('click', () => handleAIRequest(type));
    });
    document.getElementById('aiSource')?.addEventListener('change', () => refreshContext());
    document.getElementById('aiCancelBtn')?.addEventListener('click', cancel);
    document.getElementById('aiRetryBtn')?.addEventListener('click', () => lastRequestType && handleAIRequest(lastRequestType));
    document.getElementById('aiOpenSettingsBtn')?.addEventListener('click', () => document.getElementById('openOptions')?.click());
    document.getElementById('aiClearBtn')?.addEventListener('click', clearResult);
    document.getElementById('aiCopyBtn')?.addEventListener('click', copyResult);
    chrome.runtime.onMessage.addListener((message) => {
      if (message?.type !== RuntimeEvents.AI_PROGRESS || !activeRequestId || message.requestId !== activeRequestId) return;
      showProgress(true, message.current, message.total, message.stage);
    });
    refreshContext();
    watchActivePage();
    showStoredResultForActivePage();
  }

  return { bind, refreshContext };
}
