import { StorageUtils } from '../../common/storage.js';
import { normalizeHomeFeatureFlags } from '../../common/featureFlags.js';
import { RuntimeEvents } from '../../common/runtimeEvents.js';

function updateModeIndicator(prefs) {
  const modeText = document.getElementById('modeText');
  if (!modeText) return;

  if (prefs.translationEngine === 'ai') {
    modeText.textContent = `AI Mode (${prefs.aiProvider || 'gemini'})`;
    return;
  }

  const provider = prefs.provider || 'google';
  const useFreeMode = prefs.useFreeMode !== false;
  const hasGoogleKey = !!prefs.googleKey?.trim();
  const hasAzureKey = !!prefs.azureKey?.trim();

  if (useFreeMode) {
    modeText.textContent = 'Free Mode';
    return;
  }

  if (provider === 'google' && hasGoogleKey) {
    modeText.textContent = 'Google Paid';
    return;
  }

  if (provider === 'azure' && hasAzureKey) {
    modeText.textContent = 'Azure Paid';
    return;
  }

  modeText.textContent = 'Free Fallback';
}

function providerLanguageCode(provider, code) {
  if (provider !== 'azure') return code;
  return { tl: 'fil', zh: 'zh-Hans', 'zh-TW': 'zh-Hant' }[code] || code;
}

export function createSettingsController({ sendToContent, sendToBackground, ensureContentScript, setStatus, initializeOptionsPage }) {
  let optionsInitialized = false;

  function applyFeatureVisibility(flags) {
    const featureFlags = normalizeHomeFeatureFlags(flags);
    document.querySelectorAll('[data-feature-section]').forEach((section) => {
      const key = section.getAttribute('data-feature-section');
      if (!key) return;
      section.hidden = !featureFlags[key];
    });
  }

  async function updateLanguageAvailability(provider) {
    const selects = [document.getElementById('sourceLang'), document.getElementById('targetLang')].filter(Boolean);
    selects.forEach((select) => Array.from(select.options).forEach((option) => { option.disabled = false; }));
    if (!['azure', 'libre'].includes(provider)) return;
    const response = await sendToBackground({ type: 'GET_PROVIDER_LANGUAGES', provider });
    if (!response?.success) return;
    const supported = new Set(response.languages || []);
    selects.forEach((select) => {
      Array.from(select.options).forEach((option) => {
        if (option.value === 'auto') return;
        option.disabled = !supported.has(providerLanguageCode(provider, option.value));
      });
    });
  }

  async function loadPrefsIntoUI() {
    const prefs = await StorageUtils.get([
      'sourceLang',
      'targetLang',
      'translationMode',
      'translationEngine',
      'quickTranslateEnabled',
      'showOriginalOnHover',
      'paragraphBilingual',
      'translationColor',
      'provider',
      'useFreeMode',
      'aiProvider',
      'autoTranslateFromHistory',
      'googleKey',
      'azureKey',
      'homeFeatureFlags'
    ]);

    const source = document.getElementById('sourceLang');
    const target = document.getElementById('targetLang');
    const mode = document.getElementById('mode');
    const engine = document.getElementById('homeTranslationEngine');
    const qtSwitch = document.getElementById('qtSwitch');
    const autoHistorySwitch = document.getElementById('autoHistorySwitch');

    if (source) source.value = prefs.sourceLang || 'auto';
    if (target) target.value = prefs.targetLang || 'id';
    if (mode) mode.value = prefs.translationMode || 'paragraph';
    if (engine) engine.value = prefs.translationEngine || 'default';
    if (qtSwitch) qtSwitch.checked = prefs.quickTranslateEnabled !== false;
    if (autoHistorySwitch) autoHistorySwitch.checked = prefs.autoTranslateFromHistory !== false;

    const tooltipSwitch = document.getElementById('tooltipSwitch');
    if (tooltipSwitch) tooltipSwitch.checked = prefs.showOriginalOnHover !== false;
    const bilingualSwitch = document.getElementById('bilingualSwitch');
    if (bilingualSwitch) bilingualSwitch.checked = prefs.paragraphBilingual !== false;

    const color = prefs.translationColor || 'default';
    const colorRadio = document.querySelector(`input[name="translationColor"][value="${color}"]`);
    if (colorRadio) colorRadio.checked = true;

    updateModeIndicator(prefs);
    applyFeatureVisibility(prefs.homeFeatureFlags);
    await updateLanguageAvailability(prefs.provider || 'google');
  }

  async function saveCurrentPrefs() {
    const sourceLang = document.getElementById('sourceLang')?.value || 'auto';
    const targetLang = document.getElementById('targetLang')?.value || 'id';
    const translationMode = document.getElementById('mode')?.value || 'paragraph';
    const translationEngine = document.getElementById('homeTranslationEngine')?.value || 'default';
    await StorageUtils.set({ sourceLang, targetLang, translationMode, translationEngine });
  }

  async function refreshApiMonitor() {
    const response = await sendToBackground({ type: 'GET_API_LOGS' });
    if (!response?.success) {
      return;
    }

    const currentApi = document.getElementById('currentApi');
    const apiDetails = document.getElementById('apiDetails');

    if (currentApi) currentApi.textContent = response.currentApi || 'None';
    if (apiDetails) apiDetails.textContent = response.details || 'No API request yet';
  }

  async function showApiLogs() {
    const response = await sendToBackground({ type: 'GET_API_LOGS' });
    if (!response?.success || !response.logs?.length) {
      setStatus('No API logs yet');
      setTimeout(() => setStatus(''), 2000);
      return;
    }

    const list = document.getElementById('apiLogList');
    if (!list) return;
    list.replaceChildren();
    response.logs.forEach((entry) => {
      const item = document.createElement('li');
      const time = new Date(entry.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      item.textContent = `${time} · ${entry.provider} · ${entry.type} · ${entry.success ? 'OK' : 'Failed'}`;
      list.appendChild(item);
    });
    document.getElementById('apiMonitor')?.setAttribute('open', '');
  }

  async function bind() {
    await ensureContentScript();
    await loadPrefsIntoUI();
    await refreshApiMonitor();

    const mainView = document.getElementById('mainView');
    const settingsView = document.getElementById('settingsView');
    const openOptionsBtn = document.getElementById('openOptions');
    const backToMainBtn = document.getElementById('backToMain');

    if (openOptionsBtn && mainView && settingsView) {
      openOptionsBtn.addEventListener('click', async () => {
        if (!optionsInitialized) {
          await initializeOptionsPage();
          optionsInitialized = true;
        }
        mainView.style.display = 'none';
        settingsView.style.display = '';
      });
    }

    if (backToMainBtn && mainView && settingsView) {
      backToMainBtn.addEventListener('click', () => {
        settingsView.style.display = 'none';
        mainView.style.display = '';
      });
    }

    document.addEventListener('change', async (event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;

      if (target.getAttribute('name') === 'translationColor') {
        const color = target.value;
        await StorageUtils.set({ translationColor: color });
        const ready = await ensureContentScript();
        if (ready) {
          await sendToContent({ type: 'UPDATE_TRANSLATION_COLOR', color });
        }
      }
    });

    const qtSwitch = document.getElementById('qtSwitch');
    const autoHistorySwitch = document.getElementById('autoHistorySwitch');
    if (qtSwitch) {
      qtSwitch.addEventListener('change', async () => {
        const enabled = qtSwitch.checked;
        await StorageUtils.set({ quickTranslateEnabled: enabled });
        const ready = await ensureContentScript();
        if (ready) {
          await sendToContent({ type: 'SET_QUICK_TRANSLATE', enabled });
        }
      });
    }

    const tooltipSwitch = document.getElementById('tooltipSwitch');
    if (tooltipSwitch) {
      tooltipSwitch.addEventListener('change', async () => {
        const enabled = tooltipSwitch.checked;
        await StorageUtils.set({ showOriginalOnHover: enabled });
        const ready = await ensureContentScript();
        if (ready) {
          await sendToContent({ type: 'SET_TOOLTIP_MODE', enabled });
        }
      });
    }

    // Applies to the next translation of the page.
    const bilingualSwitch = document.getElementById('bilingualSwitch');
    bilingualSwitch?.addEventListener('change', () => {
      StorageUtils.set({ paragraphBilingual: bilingualSwitch.checked });
    });

    if (autoHistorySwitch) {
      autoHistorySwitch.addEventListener('change', async () => {
        await StorageUtils.set({ autoTranslateFromHistory: autoHistorySwitch.checked });
      });
    }

    document.getElementById('sourceLang')?.addEventListener('change', saveCurrentPrefs);
    document.getElementById('targetLang')?.addEventListener('change', saveCurrentPrefs);
    document.getElementById('mode')?.addEventListener('change', saveCurrentPrefs);
    document.getElementById('homeTranslationEngine')?.addEventListener('change', saveCurrentPrefs);
    document.getElementById('viewApiLogs')?.addEventListener('click', showApiLogs);

    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'sync') {
        return;
      }

      if (changes.homeFeatureFlags) {
        applyFeatureVisibility(changes.homeFeatureFlags.newValue);
      }

      if (changes.translationEngine) {
        const homeEngine = document.getElementById('homeTranslationEngine');
        if (homeEngine) {
          homeEngine.value = changes.translationEngine.newValue || 'default';
        }
      }

      if (
        changes.translationEngine ||
        changes.aiProvider ||
        changes.provider ||
        changes.useFreeMode ||
        changes.googleKey ||
        changes.azureKey
      ) {
        loadPrefsIntoUI();
      }
    });

    chrome.runtime.onMessage.addListener((message) => {
      if (message?.type === RuntimeEvents.API_LOG_UPDATED) {
        refreshApiMonitor();
      }
    });
  }

  return { bind, refreshApiMonitor, applyFeatureVisibility };
}
