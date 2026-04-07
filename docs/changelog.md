---
layout: default
title: Changelog
permalink: /changelog/
---

<nav class="wl-nav">
  <a href="{{ site.baseurl }}/">Home</a>
  <a href="{{ site.baseurl }}/changelog/">Changelog</a>
  <a href="{{ site.baseurl }}/privacy-policy/">Privacy Policy</a>
</nav>

# Changelog

This page lists user-facing updates for WebLang Translator. Versions refer to the extension package version.

## 2.1.4

- Refreshed the popup and options experience with a warmer teal-and-orange visual system, updated controls, and more consistent settings layouts
- Replaced checkbox-style toggles with clearer switch controls across the side panel and options page
- Improved translation session handling so long-running page translations expose more reliable Stop and status behavior in the side panel
- Expanded translation history updates while page translation is active to better support recent activity and history-based re-translation
- Tuned full-page and paragraph translation flows to better handle dynamic content, dropdowns, and long pages
- Simplified the release workflow so packaged releases use the version already defined in `manifest.json`

## 2.1.3

- Reduced package size by optimizing bundled icon assets
- Improved full-page translation with progressive viewport-first processing for long pages
- Expanded text collection support for more shadow DOM content on modern web apps
- Added a real-time Stop action while page translation is still active
- Improved Quick Translate popup positioning so it follows the selection area more naturally
- Refined original-text hover tooltip sizing and placement to reduce content overlap
- Removed the intrusive in-page translation progress dialog for a cleaner reading experience

## 2.0.0

- Massive UI/UX overhaul with centralized design tokens and a new "Flat Pastel" theme
- Improved visual styling and formatting for PDF exports
- Performance optimizations targeting batch translation efficiency and reduced browser latency
- Refactored language handling architecture into a single source of truth

