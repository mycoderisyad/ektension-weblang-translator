/**
 * Builds the settings view HTML for the side panel.
 * This embeds the same options UI that was previously inlined in popup.html.
 */

function translationExperienceSection() {
  return `
    <div class="section section-clean">
      <div class="settings-block-head">
        <h3>Translation Experience</h3>
        <p>Keep core page translation behavior simple and predictable.</p>
      </div>
      <label class="switch-control switch-card switch-card--compact">
        <input type="checkbox" id="quickTranslateEnabled" />
        <span class="switch-control__body">
          <strong>Enable Quick Translate</strong>
          <small>Show a compact translation popup when text is selected.</small>
        </span>
        <span class="switch-control__ui" aria-hidden="true">
          <span class="switch-control__track"><span class="switch-control__thumb"></span></span>
        </span>
      </label>

      <label class="switch-control switch-card switch-card--compact">
        <input type="checkbox" id="autoTranslateFromHistory" />
        <span class="switch-control__body">
          <strong>Auto Translate from History</strong>
          <small>Automatically re-run translation when the current page matches a saved history URL.</small>
        </span>
        <span class="switch-control__ui" aria-hidden="true">
          <span class="switch-control__track"><span class="switch-control__thumb"></span></span>
        </span>
      </label>

      <label class="switch-control switch-card switch-card--compact">
        <input type="checkbox" id="useFreeMode" />
        <span class="switch-control__body">
          <strong>Use Free Mode</strong>
          <small>Prefer free providers and skip paid provider requests.</small>
        </span>
        <span class="switch-control__ui" aria-hidden="true">
          <span class="switch-control__track"><span class="switch-control__thumb"></span></span>
        </span>
      </label>
    </div>`;
}

function apiProviderInput(id, label, href, testBtnId, testBtnLabel) {
  return `
    <label><a class="field-label-link" href="${href}" target="_blank" rel="noreferrer">${label}</a>
      <div class="input-with-toggle">
        <input type="password" id="${id}" placeholder="API Key (optional)" />
        <button type="button" class="toggle-password" data-target="${id}" aria-label="Show/Hide API Key">
          <svg class="eye-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor">
            <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
            <circle cx="12" cy="12" r="3"></circle>
          </svg>
        </button>
      </div>
      <button type="button" class="test-btn" id="${testBtnId}">${testBtnLabel}</button>
    </label>`;
}

function apiKeysSection() {
  return `
    <div class="section section-clean" id="apiSection">
      <div class="settings-block-head">
        <h3>API Keys and AI</h3>
        <p>Add provider keys here. Select an AI provider for analysis features.</p>
      </div>

      <label>Translation Engine
        <select id="translationEngine">
          <option value="default">Default</option>
          <option value="ai">AI</option>
        </select>
        <small>Default uses translation providers (Google/Azure/free fallback). AI uses the selected AI provider and key.</small>
      </label>

      <details class="collapsible-group">
        <summary>Translation APIs</summary>
        <div class="collapsible-content">
          ${apiProviderInput('googleKey', 'Google Translate API Key', 'https://console.cloud.google.com/apis/credentials', 'testGoogleBtn', 'Test Google API')}
          ${apiProviderInput('azureKey', 'Azure Translator API Key', 'https://portal.azure.com/', 'testAzureBtn', 'Test Azure API')}
          <label for="azureRegion">Azure resource region</label>
          <input type="text" id="azureRegion" placeholder="southeastasia" autocomplete="off" />

          <label class="switch-control switch-card switch-card--compact">
            <input type="checkbox" id="libreEnabled" />
            <span class="switch-control__body"><strong>Enable LibreTranslate</strong><small>Opt in with an endpoint you trust. Host access is requested only when you test it.</small></span>
            <span class="switch-control__ui" aria-hidden="true"><span class="switch-control__track"><span class="switch-control__thumb"></span></span></span>
          </label>
          <label for="libreEndpoint">LibreTranslate endpoint</label>
          <input type="url" id="libreEndpoint" placeholder="https://libretranslate.example" />
          <label for="libreKey">LibreTranslate API key (optional)</label>
          <div class="input-with-toggle">
            <input type="password" id="libreKey" placeholder="API Key (optional)" />
            <button type="button" class="toggle-password" data-target="libreKey" aria-label="Show or hide LibreTranslate API key">Show</button>
          </div>
          <button type="button" class="test-btn" id="testLibreBtn">Test LibreTranslate</button>
          <label>Translation Provider Priority
            <select id="provider">
              <option value="google">Google Translate</option>
              <option value="azure">Azure Translator</option>
              <option value="libre">LibreTranslate</option>
            </select>
          </label>
        </div>
      </details>

      <label>AI Provider
        <select id="aiProvider">
          <option value="gemini">Gemini</option>
          <option value="openai">OpenAI</option>
          <option value="openrouter">OpenRouter</option>
        </select>
      </label>
      <button type="button" class="test-btn" id="testAiBtn">Test AI connection</button>

      <details class="collapsible-group">
        <summary>Gemini</summary>
        <div class="collapsible-content">
          <label><a class="field-label-link" href="https://aistudio.google.com/api-keys" target="_blank" rel="noreferrer">Gemini AI API Key</a>
            <div class="input-with-toggle">
              <input type="password" id="geminiKey" placeholder="API Key (for AI features and TTS)" />
              <button type="button" class="toggle-password" data-target="geminiKey" aria-label="Show/Hide API Key">
                <svg class="eye-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor">
                  <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
                  <circle cx="12" cy="12" r="3"></circle>
                </svg>
              </button>
            </div>
          </label>

          <label>Gemini AI Model
            <select id="geminiModel"></select>
            <small>Cost-efficient presets included. Add custom model once and reuse it from dropdown.</small>
          </label>

          <label>Add Custom Gemini Model
            <div class="model-custom-row">
              <input type="text" id="geminiCustomModelInput" placeholder="e.g. gemini-2.5-flash-preview" />
              <button type="button" class="test-btn" id="geminiAddModelBtn">Add</button>
            </div>
          </label>

          <label>Gemini TTS Voice
            <select id="geminiTtsVoice"></select>
            <small>Used when Gemini TTS is enabled. The TTS model stays fixed internally.</small>
          </label>

          <label class="switch-control switch-card switch-card--compact">
            <input type="checkbox" id="enableAiService" />
            <span class="switch-control__body">
              <strong>Enable AI Service</strong>
              <small>Use Gemini for summarize, analyze, and keyword extraction.</small>
            </span>
            <span class="switch-control__ui" aria-hidden="true">
              <span class="switch-control__track"><span class="switch-control__thumb"></span></span>
            </span>
          </label>

          <label class="switch-control switch-card switch-card--compact">
            <input type="checkbox" id="enableGeminiTts" />
            <span class="switch-control__body">
              <strong>Enable Gemini TTS</strong>
              <small>If disabled, TTS automatically falls back to browser speech synthesis.</small>
            </span>
            <span class="switch-control__ui" aria-hidden="true">
              <span class="switch-control__track"><span class="switch-control__thumb"></span></span>
            </span>
          </label>
        </div>
      </details>

      <details class="collapsible-group">
        <summary>OpenAI</summary>
        <div class="collapsible-content">
          <label><a class="field-label-link" href="https://platform.openai.com/api-keys" target="_blank" rel="noreferrer">OpenAI API Key</a>
            <div class="input-with-toggle">
              <input type="password" id="openaiKey" placeholder="API Key (optional)" />
              <button type="button" class="toggle-password" data-target="openaiKey" aria-label="Show/Hide API Key">
                <svg class="eye-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor">
                  <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
                  <circle cx="12" cy="12" r="3"></circle>
                </svg>
              </button>
            </div>
          </label>

          <label>OpenAI Model
            <select id="openaiModel"></select>
            <small>Cost-efficient presets included. Add custom model once and reuse it from dropdown.</small>
          </label>

          <label>Add Custom OpenAI Model
            <div class="model-custom-row">
              <input type="text" id="openaiCustomModelInput" placeholder="e.g. gpt-4.1-mini" />
              <button type="button" class="test-btn" id="openaiAddModelBtn">Add</button>
            </div>
          </label>
        </div>
      </details>

      <details class="collapsible-group">
        <summary>OpenRouter</summary>
        <div class="collapsible-content">
          <label><a class="field-label-link" href="https://openrouter.ai/keys" target="_blank" rel="noreferrer">OpenRouter API Key</a>
            <div class="input-with-toggle">
              <input type="password" id="openrouterKey" placeholder="API Key (optional)" />
              <button type="button" class="toggle-password" data-target="openrouterKey" aria-label="Show/Hide API Key">
                <svg class="eye-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor">
                  <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
                  <circle cx="12" cy="12" r="3"></circle>
                </svg>
              </button>
            </div>
          </label>

          <label>OpenRouter Model
            <select id="openrouterModel"></select>
            <small>Cost-efficient presets included. Add custom model once and reuse it from dropdown.</small>
          </label>

          <label>Add Custom OpenRouter Model
            <div class="model-custom-row">
              <input type="text" id="openrouterCustomModelInput" placeholder="e.g. mistralai/mistral-small-3.1" />
              <button type="button" class="test-btn" id="openrouterAddModelBtn">Add</button>
            </div>
          </label>
        </div>
      </details>
    </div>`;
}

function defaultLanguagesSection() {
  return `
    <div class="section section-clean">
      <div class="settings-block-head">
        <h3>Default Languages</h3>
        <p>Pick the default language pair used by new translation runs.</p>
      </div>
      <div class="language-grid">
        <label>Default Source Language
          <select id="defaultSourceLang"></select>
        </label>
        <label>Default Target Language
          <select id="defaultTargetLang"></select>
        </label>
      </div>
    </div>`;
}

function homePanelSection() {
  return `
    <div class="section section-clean">
      <div class="settings-block-head">
        <h3>Home Panel</h3>
        <p>Control which optional tools appear on the home panel.</p>
      </div>
      <label class="switch-control switch-card switch-card--compact">
        <input type="checkbox" id="featureAiAnalysis" />
        <span class="switch-control__body">
          <strong>Show AI Analysis on Home</strong>
          <small>Hide the AI Analysis section and block its actions when disabled.</small>
        </span>
        <span class="switch-control__ui" aria-hidden="true">
          <span class="switch-control__track"><span class="switch-control__thumb"></span></span>
        </span>
      </label>

      <label class="switch-control switch-card switch-card--compact">
        <input type="checkbox" id="featureHistory" />
        <span class="switch-control__body">
          <strong>Show History on Home</strong>
          <small>Hide translation history and stop its controls when disabled.</small>
        </span>
        <span class="switch-control__ui" aria-hidden="true">
          <span class="switch-control__track"><span class="switch-control__thumb"></span></span>
        </span>
      </label>

      <label class="switch-control switch-card switch-card--compact">
        <input type="checkbox" id="featureExport" />
        <span class="switch-control__body">
          <strong>Show Export on Home</strong>
          <small>Hide export actions and block export requests when disabled.</small>
        </span>
        <span class="switch-control__ui" aria-hidden="true">
          <span class="switch-control__track"><span class="switch-control__thumb"></span></span>
        </span>
      </label>
    </div>`;
}

function tipsSection() {
  return `
    <div class="tips">
      <b>Quick Notes:</b><br />
      <div class="tip-item"><strong>Free Mode:</strong> Good for lightweight page translation without paid provider keys.</div>
      <div class="tip-item"><strong>Gemini:</strong> Required only for AI Analysis and Gemini TTS.</div>
      <div class="tip-item"><strong>History Re-Apply:</strong> Re-runs translation from saved URL settings instead of restoring old DOM output.</div>
      <div class="tip-item"><strong>Fallback:</strong> If a paid provider fails, the translator can still fall back to free providers.</div>
    </div>`;
}

/**
 * Renders the settings view into the given container.
 * @param {HTMLElement} container
 */
export function renderSettingsView(container) {
  container.innerHTML = `
    <div class="settings-header">
      <button id="backToMain" class="btn-text" style="margin-bottom: 15px; display: flex; align-items: center; gap: 4px;">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor">
          <polyline points="15 18 9 12 15 6"></polyline>
        </svg>
        Back
      </button>
    </div>
    <div class="options-wrap">
      <form id="apiForm" autocomplete="off">
        ${translationExperienceSection()}
        ${apiKeysSection()}
        ${defaultLanguagesSection()}
        ${homePanelSection()}
        <button type="submit" class="btn-primary" style="width:100%; margin-top:10px;">Save Settings</button>
        <div id="savedMsg" role="status" aria-live="polite"></div>
      </form>
      <hr />
      ${tipsSection()}
    </div>
  `;
}
