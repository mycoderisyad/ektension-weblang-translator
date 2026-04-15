# WebLang Translator

Chrome extension for translating web pages with multiple providers, AI analysis tools, history-based reapply, and export utilities.

[Chrome Web Store](https://chromewebstore.google.com/detail/fbfbgjgdbgkodojhppbdgcdkjgejgpgj?utm_source=item-share-cb)

## Labels

- Platform: Chrome Extension (Manifest V3)
- UI: Side Panel + Options Page
- Translation Modes: Paragraph, Full Page, Selection Popup
- Providers: Google, Azure, MyMemory, LibreTranslate
- AI: Gemini
- Export: TXT, PDF
- Storage: `chrome.storage.sync`, `chrome.storage.local`, `sessionStorage`

## Highlights

- Translate full pages or visible paragraphs without leaving the current tab
- Trigger quick translation from selected text
- Review translation history and revisit saved pages
- Re-apply translation automatically when the current URL matches a saved history entry
- Run AI summarize, analyze, and keyword extraction with Gemini
- Export translation output and AI output to TXT or PDF
- Control optional home features from settings
- Switch between free-mode fallbacks and paid providers

## Technology Stack

- JavaScript (ES modules)
- Chrome Extensions API
- esbuild
- Chrome Side Panel API
- `chrome.storage`, `chrome.scripting`, `chrome.contextMenus`, `chrome.downloads`, `chrome.alarms`

## Feature Overview

### Translation

- Paragraph mode and full-page mode
- Source and target language controls
- Highlight color selection
- Restore original text after translation
- Context menu and keyboard shortcut support

### AI and TTS

- Gemini-based summarize, analyze, and keyword extraction
- Gemini TTS integration
- Separate toggles for AI and TTS behavior
- Direct link to generate a Gemini API key in Google AI Studio

### History

- Stores recent translated pages locally
- Shows page title, URL metadata, mode, language pair, and word count
- Includes a `Visit` action for reopening saved pages
- Supports automatic re-translation on exact URL match

### Settings

- Quick Translate toggle
- Auto Translate from History toggle
- Free mode toggle
- Provider priority
- Default source and target languages
- Optional home panel feature toggles for AI, History, and Export

## Development

### Requirements

- Node.js
- Google Chrome or another Chromium-based browser

### Scripts

- `npm run build` - production build into `build/`
- `npm run dev` - watch build
- `npm run watch` - watch build
- `npm run clean` - remove `build/`

### Local Setup

1. Clone the repository.
2. Run `npm install`.
3. Run `npm run build`.
4. Open `chrome://extensions`.
5. Enable Developer mode.
6. Load the `build/` directory as an unpacked extension.

## Project Structure

- `src/background/` background service worker, provider routing, history reapply, export flow
- `src/content/` page translation runtime, quick translate, tooltip, page UI
- `src/common/` shared storage, history, feature flags, languages, helpers
- `src/popup/` side panel controllers and popup UI
- `src/options/` options page controllers and form helpers
- `src/styles/` CSS for popup, options, and content UI
- `docs/` GitHub Pages privacy policy

## Notes

- **2.2.6** refines paragraph and full-page translation (layout-safe paragraph mode, nav and UI strings in full page), original-on-hover tooltips, and Quick Translate sizing. Details are in the [Changelog](https://mycoderisyad.github.io/ektension-weblang-translator/changelog/).
- Free mode works without paid provider keys, but response quality depends on fallback providers.
- Gemini features require a Gemini API key.
- History reapply translates the page again from saved settings. It does not restore old DOM output.
- Shortcut bindings can be changed in `chrome://extensions/shortcuts`.

## Privacy Policy

The published privacy policy is available here:

[Landing Page](https://mycoderisyad.github.io/ektension-weblang-translator/)

[Privacy Policy](https://mycoderisyad.github.io/ektension-weblang-translator/privacy-policy/)

[Changelog](https://mycoderisyad.github.io/ektension-weblang-translator/changelog/)
