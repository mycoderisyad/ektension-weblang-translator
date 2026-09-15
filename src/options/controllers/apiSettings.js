import { sendToBackground } from '../../sidepanel/utils/messaging.js';
import {
  DEFAULT_GEMINI_TTS_VOICE,
  GEMINI_TTS_VOICES,
  normalizeGeminiTtsVoice
} from '../../common/geminiTts.js';

const MODEL_PRESETS = {
  gemini: ['gemini-2.5-flash-lite', 'gemini-2.5-flash', 'gemini-3.5-flash-lite', 'gemini-3.6-flash'],
  openai: ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4.1-nano'],
  openrouter: [
    'openai/gpt-4o-mini',
    'google/gemini-2.5-flash',
    'anthropic/claude-3-5-haiku',
    'meta-llama/llama-3.1-8b-instruct:free',
  ],
};

function createModelSelectManager({ selectEl, inputEl, addBtn, presets }) {
  const presetSet = new Set((presets || []).map((value) => value.trim()).filter(Boolean));
  let customModels = [];

  function normalizeCustomModels(values = []) {
    const seen = new Set();
    const normalized = [];

    for (const value of values) {
      const model = String(value || '').trim();
      if (!model || presetSet.has(model) || seen.has(model)) {
        continue;
      }
      seen.add(model);
      normalized.push(model);
    }

    return normalized;
  }

  function renderOptions(selectedModel = '') {
    if (!selectEl) {
      return;
    }

    const target = String(selectedModel || '').trim();
    const allOptions = [...presetSet, ...customModels];
    if (target && !allOptions.includes(target)) {
      customModels = normalizeCustomModels([...customModels, target]);
    }

    selectEl.innerHTML = '';

    const autoOption = document.createElement('option');
    autoOption.value = '';
    autoOption.textContent = `Auto (${presets?.[0] || 'default'})`;
    selectEl.appendChild(autoOption);

    for (const model of presetSet) {
      const option = document.createElement('option');
      option.value = model;
      option.textContent = model;
      selectEl.appendChild(option);
    }

    for (const model of customModels) {
      const option = document.createElement('option');
      option.value = model;
      option.textContent = `${model} (Custom)`;
      selectEl.appendChild(option);
    }

    selectEl.value = target && (target === '' || [...presetSet, ...customModels].includes(target)) ? target : '';
  }

  function addCustomModel() {
    if (!inputEl) {
      return;
    }

    const candidate = inputEl.value.trim();
    if (!candidate) {
      return;
    }

    customModels = normalizeCustomModels([...customModels, candidate]);
    renderOptions(candidate);
    inputEl.value = '';
  }

  function hydrate(selectedModel, storedCustomModels) {
    customModels = normalizeCustomModels(storedCustomModels);
    renderOptions(selectedModel);
  }

  function collect() {
    return {
      model: selectEl?.value?.trim() || '',
      models: [...customModels],
    };
  }

  function setDisabled(disabled) {
    if (selectEl) selectEl.disabled = disabled;
    if (inputEl) inputEl.disabled = disabled;
    if (addBtn) addBtn.disabled = disabled;
  }

  function bindEvents() {
    addBtn?.addEventListener('click', addCustomModel);
    inputEl?.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') {
        return;
      }
      event.preventDefault();
      addCustomModel();
    });
  }

  return { hydrate, collect, setDisabled, bindEvents };
}

export function createApiSettingsController({ message }) {
  const googleKeyInput = document.getElementById('googleKey');
  const azureKeyInput = document.getElementById('azureKey');
  const azureRegionInput = document.getElementById('azureRegion');
  const libreEnabledInput = document.getElementById('libreEnabled');
  const libreEndpointInput = document.getElementById('libreEndpoint');
  const libreKeyInput = document.getElementById('libreKey');
  const geminiKeyInput = document.getElementById('geminiKey');
  const enableAiServiceInput = document.getElementById('enableAiService');
  const enableGeminiTtsInput = document.getElementById('enableGeminiTts');
  const geminiModelInput = document.getElementById('geminiModel');
  const geminiCustomModelInput = document.getElementById('geminiCustomModelInput');
  const geminiAddModelBtn = document.getElementById('geminiAddModelBtn');
  const geminiTtsVoiceInput = document.getElementById('geminiTtsVoice');
  const providerSelect = document.getElementById('provider');
  const useFreeMode = document.getElementById('useFreeMode');
  const translationEngineInput = document.getElementById('translationEngine');
  const quickTranslateEnabled = document.getElementById('quickTranslateEnabled');
  const openaiKeyInput = document.getElementById('openaiKey');
  const openaiModelInput = document.getElementById('openaiModel');
  const openaiCustomModelInput = document.getElementById('openaiCustomModelInput');
  const openaiAddModelBtn = document.getElementById('openaiAddModelBtn');
  const openrouterKeyInput = document.getElementById('openrouterKey');
  const openrouterModelInput = document.getElementById('openrouterModel');
  const openrouterCustomModelInput = document.getElementById('openrouterCustomModelInput');
  const openrouterAddModelBtn = document.getElementById('openrouterAddModelBtn');
  const aiProviderSelect = document.getElementById('aiProvider');

  const geminiModelManager = createModelSelectManager({
    selectEl: geminiModelInput,
    inputEl: geminiCustomModelInput,
    addBtn: geminiAddModelBtn,
    presets: MODEL_PRESETS.gemini,
  });

  const openaiModelManager = createModelSelectManager({
    selectEl: openaiModelInput,
    inputEl: openaiCustomModelInput,
    addBtn: openaiAddModelBtn,
    presets: MODEL_PRESETS.openai,
  });

  const openrouterModelManager = createModelSelectManager({
    selectEl: openrouterModelInput,
    inputEl: openrouterCustomModelInput,
    addBtn: openrouterAddModelBtn,
    presets: MODEL_PRESETS.openrouter,
  });

  function populateGeminiVoiceOptions() {
    if (!geminiTtsVoiceInput || geminiTtsVoiceInput.options.length > 0) {
      return;
    }

    for (const voice of GEMINI_TTS_VOICES) {
      const option = document.createElement('option');
      option.value = voice.value;
      option.textContent = voice.label;
      geminiTtsVoiceInput.appendChild(option);
    }
  }

  function toggleApiSection() {
    const disabled = useFreeMode?.checked;
    if (providerSelect) providerSelect.disabled = !!disabled;
    const testGoogleBtn = document.getElementById('testGoogleBtn');
    const testAzureBtn = document.getElementById('testAzureBtn');
    if (testGoogleBtn) testGoogleBtn.disabled = !!disabled;
    if (testAzureBtn) testAzureBtn.disabled = !!disabled;
  }

  function toggleGeminiFields() {
    const ttsEnabled = enableGeminiTtsInput?.checked !== false;

    geminiModelManager.setDisabled(false);
    openaiModelManager.setDisabled(false);
    openrouterModelManager.setDisabled(false);

    if (geminiTtsVoiceInput) {
      geminiTtsVoiceInput.disabled = !ttsEnabled;
      geminiTtsVoiceInput.style.opacity = ttsEnabled ? '1' : '0.6';
    }
  }

  async function requestLibrePermission(endpoint) {
    try {
      const url = new URL(endpoint);
      const localHttp = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
      if (url.protocol !== 'https:' && !localHttp) throw new Error('Use HTTPS, or HTTP only for localhost.');
      return await chrome.permissions.request({ origins: [`${url.protocol}//${url.hostname}/*`] });
    } catch (error) {
      message.show(error.message || 'Invalid LibreTranslate endpoint.', 'error');
      return false;
    }
  }

  async function testApi(apiType) {
    const isAzure = apiType === 'azure';
    const isLibre = apiType === 'libre';
    const serviceName = isAzure ? 'Azure Translator' : isLibre ? 'LibreTranslate' : 'Google Translate';
    const apiKey = (isAzure ? azureKeyInput?.value : isLibre ? libreKeyInput?.value : googleKeyInput?.value)?.trim();

    if (!apiKey && !isLibre) {
      message.show(`Please enter ${serviceName} API key first`, 'error');
      return;
    }

    message.show(`Testing ${serviceName}...`, 'info');
    if (isLibre && !await requestLibrePermission(libreEndpointInput?.value?.trim() || '')) return;
    const response = await sendToBackground({
      type: 'TEST_TRANSLATION_PROVIDER',
      provider: apiType,
      apiKey,
      settings: {
        azureRegion: azureRegionInput?.value?.trim() || 'southeastasia',
        libreEndpoint: libreEndpointInput?.value?.trim() || '',
        libreKey: libreKeyInput?.value?.trim() || '',
        libreEnabled: isLibre ? true : libreEnabledInput?.checked === true,
      },
    });

    if (response?.success) {
      message.show(`${serviceName} API works! Result: "${response.result}"`, 'success');
      return;
    }

    message.show(`${serviceName} API failed: ${response?.error || 'Unknown error'}`, 'error');
  }

  async function testAiProvider() {
    message.show('Testing AI connection…', 'info');
    const response = await sendToBackground({
      type: 'TEST_AI_PROVIDER',
      requestId: `settings-test-${Date.now()}`,
      settings: collect(),
      targetLang: 'en',
    }, 60_000);
    if (response?.success) {
      message.show(`${response.provider} / ${response.model} is ready.`, 'success');
    } else {
      message.show(`AI connection failed: ${response?.error || 'Unknown error'}`, 'error');
    }
  }

  function hydrate(settings) {
    populateGeminiVoiceOptions();
    if (googleKeyInput) googleKeyInput.value = settings.googleKey || '';
    if (azureKeyInput) azureKeyInput.value = settings.azureKey || '';
    if (azureRegionInput) azureRegionInput.value = settings.azureRegion || 'southeastasia';
    if (libreEnabledInput) libreEnabledInput.checked = settings.libreEnabled === true;
    if (libreEndpointInput) libreEndpointInput.value = settings.libreEndpoint || '';
    if (libreKeyInput) libreKeyInput.value = settings.libreKey || '';
    if (geminiKeyInput) geminiKeyInput.value = settings.geminiKey || '';
    if (enableAiServiceInput) enableAiServiceInput.checked = settings.enableAiService !== false;
    if (enableGeminiTtsInput) enableGeminiTtsInput.checked = settings.enableGeminiTts !== false;
    const migratedGeminiModel = /^gemini-2\.0-/i.test(settings.geminiModel || '') ? '' : (settings.geminiModel || '');
    geminiModelManager.hydrate(migratedGeminiModel, (settings.geminiModels || []).filter((model) => !/^gemini-2\.0-/i.test(model)));
    if (geminiTtsVoiceInput) geminiTtsVoiceInput.value = normalizeGeminiTtsVoice(settings.geminiTtsVoice || DEFAULT_GEMINI_TTS_VOICE);
    if (providerSelect) providerSelect.value = settings.provider || 'google';
    if (useFreeMode) useFreeMode.checked = !!settings.useFreeMode;
    if (translationEngineInput) translationEngineInput.value = settings.translationEngine || 'default';
    if (quickTranslateEnabled) quickTranslateEnabled.checked = settings.quickTranslateEnabled !== false;
    if (openaiKeyInput) openaiKeyInput.value = settings.openaiKey || '';
    openaiModelManager.hydrate(settings.openaiModel || '', settings.openaiModels || []);
    if (openrouterKeyInput) openrouterKeyInput.value = settings.openrouterKey || '';
    openrouterModelManager.hydrate(settings.openrouterModel || '', settings.openrouterModels || []);
    if (aiProviderSelect) aiProviderSelect.value = settings.aiProvider || 'gemini';
    toggleApiSection();
    toggleGeminiFields();
  }

  function collect() {
    const geminiModelState = geminiModelManager.collect();
    const openaiModelState = openaiModelManager.collect();
    const openrouterModelState = openrouterModelManager.collect();

    return {
      googleKey: googleKeyInput?.value.trim() || '',
      azureKey: azureKeyInput?.value.trim() || '',
      azureRegion: azureRegionInput?.value.trim() || 'southeastasia',
      libreEnabled: libreEnabledInput?.checked === true,
      libreEndpoint: libreEndpointInput?.value.trim() || '',
      libreKey: libreKeyInput?.value.trim() || '',
      geminiKey: geminiKeyInput?.value.trim() || '',
      enableAiService: enableAiServiceInput?.checked !== false,
      enableGeminiTts: enableGeminiTtsInput?.checked !== false,
      geminiModel: geminiModelState.model,
      geminiModels: geminiModelState.models,
      geminiTtsVoice: normalizeGeminiTtsVoice(geminiTtsVoiceInput?.value || DEFAULT_GEMINI_TTS_VOICE),
      provider: providerSelect?.value || 'google',
      useFreeMode: !!useFreeMode?.checked,
      translationEngine: translationEngineInput?.value || 'default',
      quickTranslateEnabled: quickTranslateEnabled?.checked !== false,
      openaiKey: openaiKeyInput?.value.trim() || '',
      openaiModel: openaiModelState.model,
      openaiModels: openaiModelState.models,
      openrouterKey: openrouterKeyInput?.value.trim() || '',
      openrouterModel: openrouterModelState.model,
      openrouterModels: openrouterModelState.models,
      aiProvider: aiProviderSelect?.value || 'gemini',
    };
  }

  function bindEvents() {
    useFreeMode?.addEventListener('change', toggleApiSection);
    enableAiServiceInput?.addEventListener('change', toggleGeminiFields);
    enableGeminiTtsInput?.addEventListener('change', toggleGeminiFields);
    geminiModelManager.bindEvents();
    openaiModelManager.bindEvents();
    openrouterModelManager.bindEvents();
    document.getElementById('testGoogleBtn')?.addEventListener('click', () => testApi('google'));
    document.getElementById('testAzureBtn')?.addEventListener('click', () => testApi('azure'));
    document.getElementById('testLibreBtn')?.addEventListener('click', () => testApi('libre'));
    document.getElementById('testAiBtn')?.addEventListener('click', testAiProvider);
  }

  return {
    hydrate,
    collect,
    bindEvents
  };
}
