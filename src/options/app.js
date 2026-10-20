import { StorageUtils } from '../common/storage.js';
import { createMessage, bindPasswordToggles } from './utils/formHelpers.js';
import { createApiSettingsController } from './controllers/apiSettings.js';
import { createLanguageSettingsController } from './controllers/languageSettings.js';
import { createDisplaySettingsController } from './controllers/displaySettings.js';
import { populateLanguageSelect } from '../common/languages.js';
import { initThemeController } from '../common/themeController.js';
import { DEFAULT_GEMINI_TTS_VOICE } from '../common/geminiTts.js';
import { DEFAULT_HOME_FEATURE_FLAGS, normalizeHomeFeatureFlags } from '../common/featureFlags.js';
import { localizeDocument } from '../common/i18n.js';
import { isRetiredModel, resolveModel } from '../common/aiModels.js';

const DEFAULT_SETTINGS = {
  googleKey: '',
  azureKey: '',
  azureRegion: 'southeastasia',
  libreEnabled: false,
  libreEndpoint: '',
  libreKey: '',
  geminiKey: '',
  enableAiService: true,
  enableGeminiTts: true,
  geminiModel: '',
  geminiModels: [],
  geminiTtsVoice: DEFAULT_GEMINI_TTS_VOICE,
  provider: 'google',
  // Matches the background, which treats a missing value as free mode.
  useFreeMode: true,
  translationEngine: 'default',
  quickTranslateEnabled: true,
  autoTranslateFromHistory: true,
  translationColor: 'default',
  defaultSourceLang: 'auto',
  defaultTargetLang: 'id',
  homeFeatureFlags: DEFAULT_HOME_FEATURE_FLAGS,
  openaiKey: '',
  openaiModel: '',
  openaiModels: [],
  openrouterKey: '',
  openrouterModel: '',
  openrouterModels: [],
  aiProvider: 'gemini',
};

async function loadSettings() {
  return StorageUtils.get([
    'googleKey',
    'azureKey',
    'azureRegion',
    'libreEnabled',
    'libreEndpoint',
    'libreKey',
    'geminiKey',
    'enableAiService',
    'enableGeminiTts',
    'geminiModel',
    'geminiModels',
    'geminiTtsVoice',
    'provider',
    'useFreeMode',
    'translationEngine',
    'quickTranslateEnabled',
    'autoTranslateFromHistory',
    'translationColor',
    'defaultSourceLang',
    'defaultTargetLang',
    'homeFeatureFlags',
    'openaiKey',
    'openaiModel',
    'openaiModels',
    'openrouterKey',
    'openrouterModel',
    'openrouterModels',
    'aiProvider',
  ]);
}

async function saveSettings(settings) {
  const payload = {
    ...settings,
    sourceLang: settings.defaultSourceLang,
    targetLang: settings.defaultTargetLang
  };
  return StorageUtils.set(payload);
}

export async function initializeOptionsPage() {
  initThemeController();
  localizeDocument();
  const message = createMessage(document.getElementById('savedMsg'));
  const form = document.getElementById('apiForm');

  if (!form) {
    return;
  }

  // Populate language dropdowns from the shared data module
  populateLanguageSelect('defaultSourceLang', true);
  populateLanguageSelect('defaultTargetLang', false);

  bindPasswordToggles();

  const loaded = await loadSettings();
  // Models the provider has shut down are replaced with its recommended successor.
  const migrated = {};
  for (const provider of ['gemini', 'openai', 'openrouter']) {
    const modelKey = `${provider}Model`;
    const listKey = `${provider}Models`;
    if (isRetiredModel(provider, loaded[modelKey])) {
      migrated[modelKey] = resolveModel(provider, loaded[modelKey]);
    }
    const models = loaded[listKey] || [];
    if (models.some((model) => isRetiredModel(provider, model))) {
      migrated[listKey] = models.filter((model) => !isRetiredModel(provider, model));
    }
  }
  if (Object.keys(migrated).length) {
    Object.assign(loaded, migrated);
    await StorageUtils.set(migrated);
    message.show('A model that is no longer available was replaced with its current successor.', 'info');
  }
  const settings = {
    ...DEFAULT_SETTINGS,
    ...loaded,
    homeFeatureFlags: normalizeHomeFeatureFlags(loaded.homeFeatureFlags)
  };

  const apiController = createApiSettingsController({ message });
  const languageController = createLanguageSettingsController();
  const displayController = createDisplaySettingsController();

  apiController.hydrate(settings);
  languageController.hydrate(settings);
  displayController.hydrate(settings);

  apiController.bindEvents();

  form.addEventListener('submit', async (event) => {
    event.preventDefault();

    const nextSettings = {
      ...apiController.collect(),
      ...languageController.collect(),
      ...displayController.collect()
    };

    if (nextSettings.libreEnabled) {
      try {
        const endpoint = new URL(nextSettings.libreEndpoint);
        const localHttp = endpoint.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(endpoint.hostname);
        if (endpoint.protocol !== 'https:' && !localHttp) throw new Error('LibreTranslate requires HTTPS, except on localhost.');
        const granted = await chrome.permissions.request({ origins: [`${endpoint.protocol}//${endpoint.hostname}/*`] });
        if (!granted) {
          message.show('LibreTranslate host access was not granted. Settings were not saved.', 'error');
          return;
        }
      } catch (error) {
        message.show(error.message || 'Enter a valid LibreTranslate endpoint.', 'error');
        return;
      }
    }

    const ok = await saveSettings(nextSettings);
    if (!ok) {
      message.show('Error saving settings.', 'error');
      return;
    }

    // Open pages pick up the change through chrome.storage.onChanged.
    message.show('Settings saved successfully!', 'success');
  });
}
