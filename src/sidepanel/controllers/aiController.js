import { StorageUtils } from '../../common/storage.js';
import { isFeatureEnabled } from '../../common/featureFlags.js';
import { RuntimeEvents } from '../../common/runtimeEvents.js';
import { t } from '../../common/i18n.js';
import { setButtonLabel } from '../utils/buttonLabel.js';

const BUTTON_CONFIG = {
  AI_SUMMARIZE: { id: 'summarizeBtn', label: t('summarize', 'Summarize'), busy: t('summarizing', 'Summarizing…') },
  AI_ANALYZE: { id: 'analyzeBtn', label: t('analyze', 'Analyze'), busy: t('analyzing', 'Analyzing…') },
  AI_KEYWORDS: { id: 'keywordsBtn', label: t('keywords', 'Keywords'), busy: t('extractingKeywords', 'Extracting…') },
};

function resultToText(result) {
  if (!result) return '';
  if (result.kind === 'summary') return result.sections.map((section) => `${section.heading}\n${section.body}`).join('\n\n');
  if (result.kind === 'analysis') {
    return [
      `Sentiment: ${result.sentiment}`,
      `Readability: ${result.readability}`,
      result.themes?.length ? `Themes: ${result.themes.join(', ')}` : '',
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

export function createAiController({ sendToContent, sendToBackground, ensureContentScript, setStatus, getActiveTab }) {
  let activeRequestId = '';
  let isProcessing = false;
  let lastRequestType = '';
  let currentContext = null;
  let wasCancelled = false;
  let refreshTimer = null;
  let refreshInFlight = null;

  function setButtonsBusy(activeType, busy) {
    Object.entries(BUTTON_CONFIG).forEach(([type, config]) => {
      const button = document.getElementById(config.id);
      if (!button) return;
      button.disabled = busy;
      setButtonLabel(button, busy && type === activeType ? config.busy : config.label);
    });
  }

  function showProgress(visible, current = 0, total = 1, stage = 'Preparing analysis…') {
    const wrapper = document.getElementById('aiProgress');
    if (!wrapper) return;
    wrapper.hidden = !visible;
    const bar = document.getElementById('aiProgressBar');
    if (bar) { bar.max = Math.max(total, 1); bar.value = current; }
    const text = document.getElementById('aiProgressText');
    if (text) text.textContent = stage === 'synthesizing' ? 'Combining results…' : stage === 'analyzing' ? 'Analyzing content…' : stage;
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
    text.textContent = `${provider}${response?.error || 'Unknown error'}`;
    wrapper.hidden = false;
  }

  function renderResult(result, meta = {}) {
    const wrapper = document.getElementById('aiResult');
    const body = document.getElementById('aiResultBody');
    const title = document.getElementById('aiResultTitle');
    const metadata = document.getElementById('aiResultMeta');
    if (!wrapper || !body) return;
    body.replaceChildren();

    if (result.kind === 'summary') {
      if (title) title.textContent = 'Summary';
      result.sections.forEach((section) => {
        const heading = document.createElement('h4');
        heading.textContent = section.heading;
        const paragraph = document.createElement('p');
        paragraph.textContent = section.body;
        body.append(heading, paragraph);
      });
    } else if (result.kind === 'analysis') {
      if (title) title.textContent = 'Analysis';
      const facts = document.createElement('dl');
      [['Sentiment', result.sentiment], ['Readability', result.readability]].forEach(([term, value]) => {
        const dt = document.createElement('dt');
        const dd = document.createElement('dd');
        dt.textContent = term;
        dd.textContent = value;
        facts.append(dt, dd);
      });
      body.appendChild(facts);
      if (result.themes?.length) {
        const heading = document.createElement('h4');
        heading.textContent = 'Themes';
        body.appendChild(heading);
        appendList(body, result.themes);
      }
      if (result.observations?.length) {
        const heading = document.createElement('h4');
        heading.textContent = 'Observations';
        body.appendChild(heading);
        appendList(body, result.observations);
      }
    } else {
      if (title) title.textContent = 'Keywords';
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
      const truncation = meta.truncated ? ' · source shortened' : '';
      metadata.textContent = `${meta.provider || ''}${meta.model ? ` · ${meta.model}` : ''}${meta.wordCount ? ` · ${meta.wordCount} words` : ''}${truncation}`;
    }
    wrapper.hidden = false;
  }

  async function readContext() {
    const ready = await ensureContentScript();
    const source = document.getElementById('aiSource')?.value || 'page';
    const meta = document.getElementById('aiSourceMeta');
    if (!ready) {
      currentContext = null;
      if (meta) meta.textContent = 'Unavailable on this page';
      return null;
    }
    const response = await sendToContent({ type: 'GET_ANALYSIS_CONTEXT', kind: source }, 12_000);
    currentContext = response?.success ? response.context : null;
    if (meta) {
      meta.textContent = currentContext
        ? `${currentContext.wordCount.toLocaleString()} words${currentContext.kind === 'selection' ? ' selected' : ''}`
        : (response?.error || 'No readable content');
    }
    return currentContext;
  }

  /** Serialized so overlapping triggers cannot interleave their meta updates. */
  function refreshContext() {
    if (refreshInFlight) {
      return refreshInFlight;
    }

    refreshInFlight = readContext().finally(() => {
      refreshInFlight = null;
    });
    return refreshInFlight;
  }

  function scheduleContextRefresh() {
    if (isProcessing) return;
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => refreshContext(), 250);
  }

  /**
   * The side panel outlives the page it describes. Without these listeners the
   * source line kept whatever it resolved on first paint — typically a stale
   * "Unavailable on this page" after switching tabs or navigating.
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

  async function handleAIRequest(aiType) {
    if (isProcessing) return;
    const prefs = await StorageUtils.get(['homeFeatureFlags']);
    if (!isFeatureEnabled(prefs.homeFeatureFlags, 'aiAnalysis')) {
      showError({ error: 'AI Analysis is disabled in settings.' });
      return;
    }

    hideError();
    const sourceContext = await refreshContext();
    if (!sourceContext?.text) {
      showError({ error: sourceContext?.kind === 'selection' ? 'Select text on the page first.' : 'No readable page content found.' });
      return;
    }

    isProcessing = true;
    lastRequestType = aiType;
    activeRequestId = crypto.randomUUID();
    wasCancelled = false;
    setButtonsBusy(aiType, true);
    showProgress(true, 0, 1);
    setStatus('AI analysis in progress…');

    try {
      const targetLang = document.getElementById('targetLang')?.value || 'id';
      const response = await sendToBackground({
        type: aiType,
        requestId: activeRequestId,
        sourceContext,
        targetLang,
      }, 240_000);

      if (wasCancelled) return;

      if (!response?.success) {
        showError(response);
        setStatus('');
        return;
      }

      const plainText = resultToText(response.result);
      await StorageUtils.setLocal({
        aiLastResult: plainText,
        aiLastStructuredResult: response.result,
        aiLastMeta: response.meta,
        aiLastType: aiType,
        aiLastTargetLang: targetLang,
        aiLastUpdatedAt: Date.now(),
      });
      renderResult(response.result, response.meta);
      setStatus('AI analysis complete.');
    } finally {
      isProcessing = false;
      activeRequestId = '';
      setButtonsBusy(aiType, false);
      showProgress(false);
    }
  }

  async function cancel() {
    if (!activeRequestId) return;
    wasCancelled = true;
    await sendToBackground({ type: 'AI_CANCEL', requestId: activeRequestId });
    setStatus('AI request cancelled.');
  }

  function clearResult() {
    const result = document.getElementById('aiResult');
    if (result) result.hidden = true;
    StorageUtils.removeLocal(['aiLastResult', 'aiLastStructuredResult', 'aiLastMeta']);
  }

  async function copyResult() {
    const data = await StorageUtils.getLocal(['aiLastResult']);
    if (!data.aiLastResult) return;
    await navigator.clipboard.writeText(data.aiLastResult);
    setStatus('AI result copied.');
  }

  function bind() {
    Object.keys(BUTTON_CONFIG).forEach((type) => {
      document.getElementById(BUTTON_CONFIG[type].id)?.addEventListener('click', () => handleAIRequest(type));
    });
    document.getElementById('aiSource')?.addEventListener('change', refreshContext);
    document.getElementById('aiCancelBtn')?.addEventListener('click', cancel);
    document.getElementById('aiRetryBtn')?.addEventListener('click', () => lastRequestType && handleAIRequest(lastRequestType));
    document.getElementById('aiOpenSettingsBtn')?.addEventListener('click', () => document.getElementById('openOptions')?.click());
    document.getElementById('aiClearBtn')?.addEventListener('click', clearResult);
    document.getElementById('aiCopyBtn')?.addEventListener('click', copyResult);
    chrome.runtime.onMessage.addListener((message) => {
      if (message?.type !== RuntimeEvents.AI_PROGRESS || message.requestId !== activeRequestId) return;
      showProgress(true, message.current, message.total, message.stage);
    });
    refreshContext();
    watchActivePage();
    StorageUtils.getLocal(['aiLastStructuredResult', 'aiLastMeta']).then((stored) => {
      if (stored.aiLastStructuredResult) renderResult(stored.aiLastStructuredResult, stored.aiLastMeta);
    });
  }

  return { bind, refreshContext };
}
