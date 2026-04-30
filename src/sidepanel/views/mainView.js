/**
 * Builds the main view HTML for the side panel.
 * Each section is a pure function returning an HTML string.
 */

function translationSection() {
  return `
    <div class="section" id="translationSection">
      <div class="section-header">
        <svg class="section-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor">
          <path d="M5 8l6 6"></path>
          <path d="M4 14l6-6 2-3"></path>
          <path d="M2 5h12"></path>
          <path d="M7 2h1"></path>
          <path d="M22 22l-5-10-5 10"></path>
          <path d="M14 18h6"></path>
        </svg>
        <span>Translation</span>
      </div>

      <div class="form-grid">
        <div class="form-group">
          <label class="form-label">Mode</label>
          <select id="mode" class="form-select">
            <option value="paragraph">Paragraph</option>
            <option value="fullpage">Full Page</option>
          </select>
        </div>

        <div class="form-group">
          <label class="form-label">Engine</label>
          <select id="homeTranslationEngine" class="form-select">
            <option value="default">Default</option>
            <option value="ai">AI</option>
          </select>
        </div>

        <div class="form-group">
          <label class="form-label">Source Language</label>
          <select id="sourceLang" class="form-select"></select>
        </div>

        <div class="form-group">
          <label class="form-label">Target Language</label>
          <select id="targetLang" class="form-select"></select>
        </div>
      </div>

      <div class="button-row">
        <button id="translateBtn" class="btn-primary">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor">
            <polyline points="16 18 22 12 16 6"></polyline>
            <polyline points="8 6 2 12 8 18"></polyline>
          </svg>
          Translate
        </button>
        <button id="cleanupBtn" class="btn-secondary">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor">
            <path d="M3 6h18"></path>
            <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"></path>
            <path d="M8 6V4c0-1 1-2 2-2h4c0 1 1 2 2 2v2"></path>
          </svg>
          Clean
        </button>
        <button id="restoreBtn" class="btn-secondary">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor">
            <polyline points="1 4 1 10 7 10"></polyline>
            <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"></path>
          </svg>
          Restore
        </button>
      </div>

      <!-- Quick Translate Switch -->
      <label class="switch-control switch-inline">
        <input type="checkbox" id="qtSwitch" />
        <span class="switch-control__body">
          <strong>Quick translate</strong>
          <small>Show selection popup when text is highlighted.</small>
        </span>
        <span class="switch-control__ui" aria-hidden="true">
          <span class="switch-control__track"><span class="switch-control__thumb"></span></span>
        </span>
      </label>

      <label class="switch-control switch-inline" style="margin-top: 6px">
        <input type="checkbox" id="tooltipSwitch" />
        <span class="switch-control__body">
          <strong>Show original text on hover</strong>
          <small>Reveal source text when pointer is over translated content.</small>
        </span>
        <span class="switch-control__ui" aria-hidden="true">
          <span class="switch-control__track"><span class="switch-control__thumb"></span></span>
        </span>
      </label>

      <label class="switch-control switch-inline" style="margin-top: 6px">
        <input type="checkbox" id="autoHistorySwitch" />
        <span class="switch-control__body">
          <strong>Auto translate from history</strong>
          <small>Repeat translation automatically when URL has saved history.</small>
        </span>
        <span class="switch-control__ui" aria-hidden="true">
          <span class="switch-control__track"><span class="switch-control__thumb"></span></span>
        </span>
      </label>

      <!-- API Monitor -->
      <div id="apiMonitor" class="api-monitor">
        <div class="api-status">
          <span class="api-label">API Used:</span>
          <span id="currentApi" class="api-name">None</span>
        </div>
        <div class="api-details">
          <span id="apiDetails" class="api-details-text"></span>
        </div>
        <button id="viewApiLogs" class="btn-text" style="margin-top: 4px; font-size: 10px;">
          View Detailed Logs
        </button>
      </div>

      <!-- Translation Export -->
      <div class="export-group">
        <div class="export-label">Translation Export</div>
        <select id="exportMode" class="form-select small">
          <option value="bilingual">Original + Translation</option>
          <option value="translation-only">Translation Only</option>
        </select>
        <div class="export-buttons">
          <button id="exportTransTxtBtn" class="btn-export">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
              <polyline points="14,2 14,8 20,8"></polyline>
              <line x1="16" y1="13" x2="8" y2="13"></line>
              <line x1="16" y1="17" x2="8" y2="17"></line>
            </svg>
            TXT
          </button>
          <button id="exportTransPdfBtn" class="btn-export">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
              <polyline points="14,2 14,8 20,8"></polyline>
            </svg>
            PDF
          </button>
        </div>
      </div>
    </div>`;
}

function colorSection() {
  return `
    <div class="section">
      <div class="section-header">
        <svg class="section-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor">
          <circle cx="12" cy="12" r="10"></circle>
          <circle cx="12" cy="12" r="4"></circle>
          <path d="M4.93 4.93l4.24 4.24"></path>
          <path d="M14.83 9.17l4.24-4.24"></path>
          <path d="M14.83 14.83l4.24 4.24"></path>
          <path d="M9.17 14.83l-4.24 4.24"></path>
        </svg>
        <span>Translation Color</span>
      </div>

      <div class="form-group">
        <label class="form-label">Highlight Color</label>
        <div class="color-options">
          <label class="color-option" title="Default">
            <input type="radio" name="translationColor" value="default" checked>
            <span class="color-preview default-color"></span>
          </label>
          <label class="color-option" title="Red">
            <input type="radio" name="translationColor" value="red">
            <span class="color-preview red-color"></span>
          </label>
          <label class="color-option" title="Blue">
            <input type="radio" name="translationColor" value="blue">
            <span class="color-preview blue-color"></span>
          </label>
          <label class="color-option" title="Green">
            <input type="radio" name="translationColor" value="green">
            <span class="color-preview green-color"></span>
          </label>
          <label class="color-option" title="Yellow">
            <input type="radio" name="translationColor" value="yellow">
            <span class="color-preview yellow-color"></span>
          </label>
        </div>
      </div>
    </div>`;
}

function aiSection() {
  return `
    <div class="section" id="aiSection" data-feature-section="aiAnalysis">
      <div class="section-header">
        <svg class="section-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor">
          <path d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z"></path>
        </svg>
        <span>AI Analysis</span>
      </div>

      <div class="ai-buttons">
        <button id="summarizeBtn" class="btn-secondary">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
            <polyline points="14,2 14,8 20,8"></polyline>
            <line x1="16" y1="13" x2="8" y2="13"></line>
            <line x1="16" y1="17" x2="8" y2="17"></line>
            <polyline points="10,9 9,9 8,9"></polyline>
          </svg>
          Summarize
        </button>
        <button id="analyzeBtn" class="btn-secondary">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor">
            <polyline points="22,12 18,12 15,21 9,3 6,12 2,12"></polyline>
          </svg>
          Analyze
        </button>
        <button id="keywordsBtn" class="btn-secondary">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor">
            <circle cx="11" cy="11" r="8"></circle>
            <path d="M21 21l-4.35-4.35"></path>
          </svg>
          Keywords
        </button>
      </div>

      <!-- AI Results Export -->
      <div class="export-group">
        <div class="export-label">AI Results Export</div>
        <div class="export-buttons">
          <button id="exportTxtBtn" class="btn-export">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
              <polyline points="14,2 14,8 20,8"></polyline>
            </svg>
            TXT
          </button>
          <button id="exportPdfBtn" class="btn-export">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
              <polyline points="14,2 14,8 20,8"></polyline>
            </svg>
            PDF
          </button>
        </div>
      </div>
    </div>`;
}

function historySection() {
  return `
    <div class="section" id="historySection" data-feature-section="history">
      <div class="section-header">
        <svg class="section-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor">
          <path d="M12 8v5l3 3"></path>
          <circle cx="12" cy="12" r="10"></circle>
        </svg>
        <span>Translation History</span>
      </div>

      <div id="historyEmpty" class="history-empty">No translations recorded yet.</div>
      <div id="historyList" class="history-list"></div>
      <button id="clearHistoryBtn" class="btn-text history-clear-btn">Clear History</button>
    </div>`;
}

function footerSection() {
  return `
    <div class="app-footer">
      <div class="footer-left">
        <a href="https://github.com/mycoderisyad" target="_blank" class="btn-text" title="GitHub" style="padding-left: 2px;">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M9 19c-5 1.5-5-2.5-7-3m14 6v-3.87a3.37 3.37 0 0 0-.94-2.61c3.14-.35 6.44-1.54 6.44-7A5.44 5.44 0 0 0 20 4.77 5.07 5.07 0 0 0 19.91 1S18.73.65 16 2.48a13.38 13.38 0 0 0-7 0C6.27.65 5.09 1 5.09 1A5.07 5.07 0 0 0 5 4.77a5.44 5.44 0 0 0-1.5 3.78c0 5.42 3.3 6.61 6.44 7A3.37 3.37 0 0 0 9 18.13V22"></path>
          </svg>
          GitHub
        </a>
      </div>
      <div class="status-area">
        <div id="status" class="status-text"></div>
        <div id="serviceStatus" class="service-status"></div>
      </div>
      <div class="footer-right">
        <a href="https://saweria.co/RafGT1" target="_blank" class="btn-text donate-link">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor">
            <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path>
          </svg>
          Donate
        </a>
      </div>
    </div>`;
}

/**
 * Renders the complete main view into the given container.
 * @param {HTMLElement} container
 */
export function renderMainView(container) {
  container.innerHTML = `
    ${translationSection()}
    ${colorSection()}
    ${aiSection()}
    ${historySection()}
    ${footerSection()}
    <div id="result" class="result-area"></div>
  `;
}
