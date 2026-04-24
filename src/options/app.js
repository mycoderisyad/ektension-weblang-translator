import { StorageUtils } from '../common/storage.js';
import { createMessage, bindPasswordToggles } from './utils/formHelpers.js';
import { createApiSettingsController } from './controllers/apiSettings.js';
import { createLanguageSettingsController } from './controllers/languageSettings.js';
import { createDisplaySettingsController } from './controllers/displaySettings.js';
import { populateLanguageSelect } from '../common/languages.js';
import { initThemeController } from '../common/themeController.js';
import { DEFAULT_GEMINI_TTS_VOICE } from '../common/geminiTts.js';
import { DEFAULT_HOME_FEATURE_FLAGS, normalizeHomeFeatureFlags } from '../common/featureFlags.js';

const DEFAULT_SETTINGS = {
  googleKey: '',
  azureKey: '',
  geminiKey: '',
  enableAiService: true,
  enableGeminiTts: true,
  geminiModel: '',
  geminiModels: [],
  geminiTtsVoice: DEFAULT_GEMINI_TTS_VOICE,
  provider: 'google',
  useFreeMode: false,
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

    const ok = await saveSettings(nextSettings);
    if (!ok) {
      message.show('Error saving settings.', 'error');
      return;
    }

    message.show('Settings saved successfully!', 'success');
    try {
      chrome.runtime.sendMessage({ action: 'settingsUpdated', settings: nextSettings });
    } catch {
      // ignore runtime messaging errors for non-extension pages
    }
  });
}
