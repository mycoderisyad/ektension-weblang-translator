# Manual Chrome Test Checklist

Build with `npm run build`, load `build/` as an unpacked extension, and test on normal `http` or `https` pages. Chrome internal pages do not allow content scripts.

## Page Translation

- Test Paragraph mode on Wikipedia, a news article, a page with links and emphasis, a table, and an infinite-scroll page.
- Confirm translated text replaces text in place. The extension must not add `.weblang-translation` cards or change container width, padding, position, flex, or grid behavior.
- Confirm links still work and Restore returns the exact source text and markup.
- Scroll to newly visible content and add dynamic content. Confirm translation continues without repeated full-page scanning.
- Test Full Page, Quick Translate, original-on-hover, Stop, Restore, and browser TTS.

## AI Analysis

- Run Summary, Analysis, and Keywords on an untranslated page and on a selection.
- Test each configured provider with a valid key, invalid key, unavailable model, offline mode, and a simulated rate limit.
- Confirm long content shows chunk progress, can be cancelled, and marks shortened sources.
- Confirm results and errors remain in the side panel. Test Copy, TXT, PDF, Clear, Retry, and Open settings.

## Providers and Settings

- Test Google with the unsaved key currently in the form.
- Test Azure with resources from at least two regions.
- Test a hosted LibreTranslate endpoint and a localhost endpoint. Verify both permission acceptance and denial.
- Confirm LibreTranslate is not used unless enabled and selected.
- Confirm API keys remain in `chrome.storage.local` and are removed from `chrome.storage.sync` after migration.

## Accessibility and Localization

- Test at 280, 360, and 500 pixel side-panel widths in light and dark themes.
- Navigate all controls by keyboard. Verify visible focus, logical order, and Cancel/Retry access.
- Enable reduced motion and confirm state changes do not rely on animation.
- Test Chrome in English and Indonesian. Check manifest text, primary translation controls, AI controls, settings, and context menus.
- Inspect status updates with a screen reader; errors must be announced and remain visible.
