# AGENTS.md

## AI-Agent Instructions

### Overview

WebLang Translator is a Chrome Extension (Manifest V3) for web page translation with multi-provider support (Google, Microsoft, MyMemory, opt-in LibreTranslate) and AI analysis through Gemini REST, OpenAI, or OpenRouter. It is a single-package repo with no production dependencies. The current version is maintained in `manifest.json`.

### Architecture

```
src/
├── background/                  # Service worker
│   ├── main.js                  # Entry: action, context menus, commands, tabs, message router
│   ├── handlers/                # Message handlers, one map of type → handler per domain
│   │   ├── translation.js       # TRANSLATE_TEXT/BATCH, cancel, provider tests, page lifecycle events
│   │   ├── ai.js                # AI analysis, AI_CANCEL, TEST_AI_PROVIDER, Gemini TTS
│   │   └── library.js           # History, export, API logs
│   ├── translator.js            # Provider chain, batch + per-item fallback, deadlines, identity results
│   ├── providers.js             # Google (free/v2), Microsoft, MyMemory, LibreTranslate clients
│   ├── rateLimiter.js           # Per-provider pacing (waits, never rejects) and failure backoff
│   ├── aiService.js             # Bounded/chunked analysis, JSON parsing/repair, AI translation, TTS
│   ├── aiProviders.js           # AI REST clients, timeout/retry/cancellation, normalized errors
│   ├── settingsCache.js         # API settings cached until chrome.storage changes
│   ├── apiLog.js                # Recent API activity (debounced persistence)
│   ├── events.js                # Broadcasts to open extension pages
│   ├── tabs.js                  # Content-script injection, tab messaging, badge
│   └── export.js                # Export translations (TXT, PDF via print)
├── content/                     # Content script
│   ├── main.js                  # Entry: message handling
│   ├── translationEngine.js     # Public facade (start/stop/restore/status) used by main.js
│   ├── translationEngine/
│   │   ├── session.js           # Sessions with an AbortSignal; isLive() guards every DOM write
│   │   ├── paragraphMode.js     # Paragraph units near the viewport, retries, mutation tracking
│   │   ├── fullPageMode.js      # Per-text-node translation, viewport first then prefetch
│   │   ├── scheduler.js         # Bounded-concurrency queue, priorities, dedupe, cache
│   │   ├── api.js               # TRANSLATE_BATCH transport (arrays), cancellation
│   │   ├── markupCodec.js       # <gN>/<xN> placeholder parsing and validation (pure)
│   │   ├── applyText.js         # Whitespace-preserving per-node writes, tooltip/highlight markers
│   │   ├── attributeJobs.js     # placeholder / aria-label translation and restore
│   │   ├── restore.js           # Restores text, attributes and markers
│   │   ├── settings.js          # Cached translation settings, engine cache key
│   │   ├── cache.js             # Bounded in-memory LRU translation cache
│   │   └── batching.js          # Batch limits per engine
│   ├── dom/
│   │   ├── filters.js           # Skipped subtrees, translatable text, paragraph-mode exclusions
│   │   ├── walk.js              # Tree walking incl. open shadow roots
│   │   ├── blocks.js            # Block host of a text node, paragraph discovery
│   │   ├── paragraphUnit.js     # Build a paragraph unit / apply its translation to text nodes
│   │   └── textRegistry.js      # Original vs. written text per node, restore, tooltip source
│   ├── siteAdapters/            # Site-specific roots/skips (Wikipedia, default); cached per URL
│   ├── contentExtractor.js      # Block-aware page and selection extraction for AI
│   ├── quickTranslate.js        # Quick-translate floating widget
│   ├── tooltip.js               # Hover tooltip with the original text
│   ├── tts.js                   # Text-to-Speech playback
│   ├── ui.js                    # Highlight color, notifications
│   └── translationLifecycle.js  # Payloads for lifecycle events
├── common/                      # Shared modules
│   ├── storage.js               # Chrome storage wrappers, shared defaults and API setting keys
│   ├── contentScript.js         # On-demand content-script injection (background + side panel)
│   ├── languages.js, i18n.js, history.js, featureFlags.js, runtimeEvents.js
│   ├── colorSchemes.js, extensionContext.js, themeController.js, geminiTts.js
├── sidepanel/                   # Side panel UI (views rendered by JS)
│   ├── main.js, views/, controllers/, utils/messaging.js, utils/buttonLabel.js
├── options/                     # Options page; options/app.js also drives the side-panel settings form
├── _locales/                    # English and Indonesian messages
└── styles/                      # sidepanel/, options/, shared/
test/                            # node --test suites; test/helpers/domEnv.js sets up jsdom + chrome stubs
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

Automated tests (`npm test`, jsdom) cover paragraph units and markup validation, paragraph/full-page modes (stop, restore, language switch, retries), the translation queue, the content↔background message contract, provider fallback and cancellation, AI parsing/timeouts, content extraction, secret migration and locale parity. Manual Chrome testing still requires:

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

1. Reads the version from `manifest.json` (it does not bump it)
2. Installs dependencies and builds the extension
3. Creates a ZIP of the `build/` folder
4. Creates a GitHub release tagged `v<version>` with the ZIP attached and auto-generated release notes

### Gotchas

- The extension uses `chrome.*` APIs that only work inside a Chromium browser extension context; content scripts and background service worker cannot be tested outside Chrome.
- `npm run dev` runs esbuild in watch mode and does not exit; it must be backgrounded or run in a separate terminal.
- The AI model name is user-configurable in the settings page; do not hardcode model names in `aiService.js`.
- API keys belong in `chrome.storage.local`; nonsecret preferences remain in `chrome.storage.sync`.
- LibreTranslate must remain opt-in and request the configured host permission from a user gesture.
- Full-page translation uses batching to avoid browser lag. Batch limits and concurrency live in `content/translationEngine/batching.js`; test changes carefully on large pages.
- Paragraph mode sends each block as one string with `<gN>…</gN>` / `<xN></xN>` placeholders. Applying a result only rewrites or creates text nodes and never moves elements; a result whose tags do not validate falls back to per-node translation for that paragraph.
- Every DOM write must happen synchronously after an `isLive(session)` check; never reuse a global "stop" flag.
- Do not use `AbortSignal.any` (no `minimum_chrome_version` is set); link signals manually as in `translator.js`.
- `fetch` rejects with the abort *reason* (e.g. the string `'timeout'`), not an `AbortError`; classify aborts from your own state, as `aiProviders.js` does.
- Bump the version yourself before pushing to `main`, in `manifest.json`, `package.json` and `package-lock.json` (`npm version <x.y.z> --no-git-tag-version`, then edit the manifest). The release tag comes from `manifest.json`, so reusing a version collides with an existing tag.
- AI model defaults, presets and retirement dates live in `src/common/aiModels.js`; update them from the providers' model and deprecation pages, not from memory.
- Site adapters in `siteAdapters/` handle site-specific DOM quirks. Add new adapters for sites with unusual DOM structures.
- The side panel HTML is a lean shell; all view content is rendered by JS modules in `sidepanel/views/`. Do not add inline HTML to `sidepanel.html`.
