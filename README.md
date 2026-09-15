# WebLang Translator

Chrome extension for translating web pages with multiple providers, AI analysis tools, history-based reapply, and export utilities.

[Chrome Web Store](https://chromewebstore.google.com/detail/fbfbgjgdbgkodojhppbdgcdkjgejgpgj?utm_source=item-share-cb)

## Labels

- Platform: Chrome Extension (Manifest V3)
- UI: Side Panel + Options Page
- Translation Modes: Paragraph, Full Page, Selection Popup
- Providers: Google, Azure, MyMemory, LibreTranslate
- AI: Gemini, OpenAI, OpenRouter
- Export: TXT, PDF
- Storage: synchronized preferences, device-local API keys and activity logs, in-memory translation cache

## Highlights

- Translate full pages or visible paragraphs without leaving the current tab
- Trigger quick translation from selected text
- Review translation history and revisit saved pages
- Re-apply translation automatically when the current URL matches a saved history entry
- Analyze a page or selection without translating it first; results stay in the side panel
- Export translation output and AI output to TXT or PDF
- Control optional home features from settings
- Configure Google, Azure, or opt-in LibreTranslate; free mode uses Google and MyMemory

## Technology Stack

- JavaScript (ES modules)
- Chrome Extensions API
- esbuild
- Chrome Side Panel API
- `chrome.storage`, `chrome.scripting`, `chrome.contextMenus`, and `chrome.downloads`

## Feature Overview

### Translation

- Layout-safe in-place paragraph mode and full-page mode
- Source and target language controls
- Highlight color selection
- Restore original text after translation
- Context menu and keyboard shortcut support

### AI and TTS

- Gemini REST, OpenAI, or OpenRouter summarize, analyze, and keyword extraction
- Page/selection source controls, bounded long-content analysis, progress, cancellation, and actionable errors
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
- Azure resource region and opt-in LibreTranslate endpoint settings
- Device-local storage for API keys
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
- `npm test` - run automated unit and DOM tests
- `npm run check` - run tests and a production build

### Local Setup

1. Clone the repository.
2. Run `npm install`.
3. Run `npm run build`.
4. Open `chrome://extensions`.
5. Enable Developer mode.
6. Load the `build/` directory as an unpacked extension.

Use [MANUAL_TESTING.md](MANUAL_TESTING.md) for the release verification matrix.

## Project Structure

- `src/background/` background service worker, provider routing, history reapply, export flow
- `src/content/` page translation runtime, readable-content extraction, quick translate, tooltip, page UI
- `src/common/` shared storage, history, feature flags, languages, helpers
- `src/sidepanel/` side panel views and controllers
- `src/options/` options page controllers and form helpers
- `src/_locales/` English and Indonesian Chrome locale messages
- `src/styles/` CSS for the side panel, options, and content UI
- `docs/` GitHub Pages privacy policy

## Notes

- **2.2.6** refines paragraph and full-page translation (layout-safe paragraph mode, nav and UI strings in full page), original-on-hover tooltips, and Quick Translate sizing. Details are in the [Changelog](https://mycoderisyad.github.io/ektension-weblang-translator/changelog/).
- Free mode works without paid provider keys, but response quality depends on fallback providers.
- AI features require a key for the selected AI provider. Gemini TTS requires a Gemini key.
- LibreTranslate is never an automatic fallback. Configure and test an endpoint to grant its host permission.
- History reapply translates the page again from saved settings. It does not restore old DOM output.
- Shortcut bindings can be changed in `chrome://extensions/shortcuts`.

## Privacy Policy

The published privacy policy is available here:

[Landing Page](https://mycoderisyad.github.io/ektension-weblang-translator/)

[Privacy Policy](https://mycoderisyad.github.io/ektension-weblang-translator/privacy-policy/)

[Changelog](https://mycoderisyad.github.io/ektension-weblang-translator/changelog/)
