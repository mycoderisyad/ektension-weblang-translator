# AGENTS.md

## AI-Agent Instructions

### Overview

WebLang Translator is a Chrome Extension (Manifest V3) for web page translation with multi-provider support (Google, Microsoft, MyMemory, opt-in LibreTranslate) and AI analysis through Gemini REST, OpenAI, or OpenRouter. It is a single-package repo with no production dependencies. The current version is maintained in `manifest.json`.

### Architecture

```
src/
├── background/              # Service worker & backend logic
│   ├── main.js              # Service worker entry: context menus, commands, message routing
│   ├── translator.js        # Translation orchestration (batch, cache, rate-limit)
│   ├── providers.js         # Translation provider implementations (Google, Microsoft, etc.)
│   ├── aiService.js         # Bounded/chunked analysis, structured results, Gemini TTS
│   ├── aiProviders.js       # AI REST clients, timeout/retry/cancellation, normalized errors
│   └── export.js            # Export translations (TXT, PDF via print)
├── content/                 # Content scripts injected into web pages
│   ├── main.js              # Content script entry: message handling, orchestration
│   ├── translationEngine.js # Full-page & partial translation engine with batching
│   ├── translationEngine/   # Modular translation components
│   │   ├── cache.js         # Bounded in-memory LRU translation cache
│   │   ├── batching.js      # Text batching & splitting
│   │   ├── api.js           # Backend communication with timeout/retry
│   │   └── session.js       # Session management
│   ├── textSelector.js      # Text selection detection and handling
│   ├── siteAdapters/        # Site-specific DOM handling
│   │   ├── index.js         # Auto-detect & load adapter
│   │   ├── wikipedia.js     # Wikipedia/MediaWiki adapter
│   │   └── default.js       # Generic fallback
│   ├── contentExtractor.js  # Readable page and selection extraction for AI
│   ├── quickTranslate.js    # Quick-translate floating widget
│   ├── tooltip.js           # Mouse-over tooltip for showing original text
│   ├── tts.js               # Text-to-Speech playback
│   ├── ui.js                # Content script UI helpers (progress bar, banners)
│   └── translationLifecycle.js # Translation lifecycle events
├── common/                  # Shared modules used by both background & content
│   ├── colorSchemes.js      # Translation highlight color schemes (single source of truth)
│   ├── extensionContext.js  # Chrome extension context validity check
│   ├── languages.js         # Supported language list
│   ├── storage.js           # Chrome storage wrappers
│   ├── history.js           # Translation history management
│   ├── themeController.js   # Dark/light theme toggling
│   ├── featureFlags.js      # Feature flag constants
│   ├── rateLimiter.js       # API rate limiter
│   ├── runtimeEvents.js     # Chrome runtime event helpers
│   ├── i18n.js              # Chrome locale helpers
│   └── geminiTts.js         # Gemini TTS integration
├── sidepanel/               # Side panel UI (HTML + JS, modular architecture)
│   ├── sidepanel.html       # Lean HTML shell (views rendered by JS)
│   ├── main.js              # Side panel entry: view rendering, controller init
│   ├── views/               # View modules (HTML generators)
│   │   ├── headerView.js    # App header with theme/settings buttons
│   │   ├── mainView.js      # Main view sections (translation, color, AI, history)
│   │   └── settingsView.js  # Embedded settings form
│   ├── controllers/         # Controller modules
│   │   ├── translateController.js  # Page translation actions
│   │   ├── aiController.js         # AI analysis actions
│   │   ├── exportController.js     # Export actions
│   │   ├── settingsController.js   # Settings/preferences sync
│   │   └── historyController.js    # Translation history
│   └── utils/
│       └── messaging.js     # Chrome messaging helpers
├── options/                 # Options/settings page (HTML + JS)
├── _locales/                # English and Indonesian messages
└── styles/                  # CSS stylesheets
    ├── sidepanel/           # Side panel styles
    ├── options/             # Options page styles
    ├── content/             # Content script styles
    └── shared/              # Shared CSS tokens & components
```

Key files at root:
- `manifest.json` - Extension manifest (Manifest V3), defines permissions, commands, content scripts
- `build.mjs` - esbuild build script (bundles `src/` to `build/`)
- `package.json` - NPM config; development dependencies are `esbuild` and `jsdom`

### Build and Dev

- `npm run build` - one-shot production build to `build/`
- `npm run dev` (or `npm run watch`) - esbuild watch mode with live rebuilds
- `npm run clean` - removes `build/`
- `npm test` - runs Node and jsdom tests
- `npm run check` - runs tests and the production build

### Testing in Chrome

Automated tests cover analysis chunking/parsing, provider behavior, secret migration, language aliases, locale parity, and layout-safe DOM replacement. Manual Chrome testing still requires:

1. Build the extension (`npm run build` or start `npm run dev`)
2. Open `chrome://extensions`, enable Developer mode
3. Click "Load unpacked" and select the `build/` folder
4. Navigate to any web page and interact with the extension side panel

### Key Features

- **Full-page translation** with batching and progress tracking
- **Text selection translation** with floating quick-translate widget
- **Mouse-over tooltip** showing original text on translated elements
- **AI analysis** for page or selection content in the side panel, with Gemini/OpenAI/OpenRouter
- **Text-to-Speech** playback for translated text
- **Context menu** integration (right-click to translate selection)
- **Keyboard shortcuts**: `Ctrl+Shift+T` (translate page), `Ctrl+Shift+Q` (toggle quick translate)
- **Dark/light theme** toggle in the side panel
- **Translation history** and export (TXT, PDF)
- **Translation caching** and rate limiting for API efficiency
- **Site-specific adapter** for Wikipedia plus a generic fallback

### Lint / Formatting

No ESLint, Prettier, or other lint/format tools are configured. If adding them, update `package.json` scripts accordingly.

### CI/CD

#### GitHub Pages

The `docs/` folder is configured for GitHub Pages via Jekyll (cayman theme). The privacy policy at `docs/privacy-policy.md` is set as the root page (`permalink: /`). Deployment is automated via `.github/workflows/deploy-pages.yml` on pushes to `main` that modify `docs/`. The repository owner must enable GitHub Pages in Settings > Pages > Source: "GitHub Actions" for the workflow to deploy.

#### Release Workflow

`.github/workflows/release.yml` runs on pushes to `main` (excluding `docs/`, `README.md`, `AGENTS.md`, `.gitignore`). It:

1. Auto-bumps the patch version in `manifest.json`
2. Installs dependencies and builds the extension
3. Creates a ZIP of the `build/` folder
4. Commits the version bump with `[skip ci]`
5. Creates a GitHub release with the ZIP attached and auto-generated release notes

### Gotchas

- The extension uses `chrome.*` APIs that only work inside a Chromium browser extension context; content scripts and background service worker cannot be tested outside Chrome.
- `npm run dev` runs esbuild in watch mode and does not exit; it must be backgrounded or run in a separate terminal.
- The AI model name is user-configurable in the settings page; do not hardcode model names in `aiService.js`.
- API keys belong in `chrome.storage.local`; nonsecret preferences remain in `chrome.storage.sync`.
- LibreTranslate must remain opt-in and request the configured host permission from a user gesture.
- Full-page translation uses batching to avoid browser lag. Changes to batch size or concurrency in `translationEngine.js` should be tested carefully on large pages.
- The release workflow auto-bumps the patch version; do not manually bump the version in `manifest.json` before pushing to `main`.
- Site adapters in `siteAdapters/` handle site-specific DOM quirks. Add new adapters for sites with unusual DOM structures.
- The side panel HTML is a lean shell; all view content is rendered by JS modules in `sidepanel/views/`. Do not add inline HTML to `sidepanel.html`.
