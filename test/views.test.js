import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { renderMainView } from '../src/sidepanel/views/mainView.js';
import { renderSettingsView } from '../src/sidepanel/views/settingsView.js';

test('side panel contains an accessible in-panel AI result surface', () => {
  const dom = new JSDOM('<main id="root"></main>');
  globalThis.document = dom.window.document;
  renderMainView(document.getElementById('root'));
  assert.ok(document.getElementById('aiResult'));
  assert.equal(document.querySelector('label[for="aiSource"]')?.textContent.trim(), 'Content source');
  assert.equal(document.getElementById('aiError')?.getAttribute('role'), 'alert');
  assert.equal(document.getElementById('status')?.getAttribute('aria-live'), 'polite');
});

test('settings expose AI, Azure region, and opt-in LibreTranslate tests', () => {
  const dom = new JSDOM('<main id="root"></main>');
  globalThis.document = dom.window.document;
  renderSettingsView(document.getElementById('root'));
  assert.ok(document.getElementById('testAiBtn'));
  assert.ok(document.getElementById('azureRegion'));
  assert.ok(document.getElementById('libreEnabled'));
  assert.ok(document.getElementById('testLibreBtn'));
});
