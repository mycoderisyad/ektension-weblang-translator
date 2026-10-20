import { getActiveTab, sendToBackground, sendToContent } from './utils/messaging.js';
import { createTranslateController } from './controllers/translateController.js';
import { createAiController } from './controllers/aiController.js';
import { initializeOptionsPage } from '../options/app.js';
import { createExportController } from './controllers/exportController.js';
import { createSettingsController } from './controllers/settingsController.js';
import { createHistoryController } from './controllers/historyController.js';
import { populateLanguageSelect } from '../common/languages.js';
import { initThemeController } from '../common/themeController.js';
import { renderHeader } from './views/headerView.js';
import { renderMainView } from './views/mainView.js';
import { renderSettingsView } from './views/settingsView.js';
import { localizeDocument } from '../common/i18n.js';
import { ensureContentScriptInTab } from '../common/contentScript.js';

function setStatus(text) {
  const element = document.getElementById('status');
  if (element) {
    element.textContent = text || '';
  }
}

/** Makes sure the content script answers in the given (or active) tab. */
async function ensureContentScript(tabId = null) {
  const targetId = tabId || (await getActiveTab())?.id;
  if (!targetId) return false;
  return ensureContentScriptInTab(targetId, async () => {
    const ping = await sendToContent({ type: 'PING' }, 2000, targetId);
    return !!ping?.success;
  });
}

async function initSidePanel() {
  // Render view shells
  renderHeader(document.getElementById('appHeader'));
  renderMainView(document.getElementById('mainView'));
  renderSettingsView(document.getElementById('settingsView'));
  localizeDocument();

  initThemeController();

  // Populate language dropdowns from the shared data module
  populateLanguageSelect('sourceLang', true);
  populateLanguageSelect('targetLang', false);

  const services = {
    getActiveTab,
    sendToContent,
    sendToBackground,
    ensureContentScript,
    setStatus,
    initializeOptionsPage
  };

  const translate = createTranslateController(services);
  const ai = createAiController(services);
  const exportController = createExportController(services);
  const settings = createSettingsController(services);
  const history = createHistoryController(services);

  await settings.bind();
  translate.bind();
  ai.bind();
  exportController.bind();
  history.bind();
}

window.addEventListener('DOMContentLoaded', initSidePanel);
