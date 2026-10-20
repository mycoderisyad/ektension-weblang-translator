import test from 'node:test';
import assert from 'node:assert/strict';
import { setupDom, flush } from './helpers/domEnv.js';
import { createFullPageMode } from '../src/content/translationEngine/fullPageMode.js';
import { createSession, setActiveSession, getActiveSession } from '../src/content/translationEngine/session.js';
import { restoreAll } from '../src/content/translationEngine/restore.js';

function start(request, options = {}) {
  const session = createSession({
    mode: 'fullpage',
    sourceLang: 'en',
    targetLang: 'id',
    settings: { provider: `full-${Math.random()}` },
  });
  setActiveSession(session);
  const mode = createFullPageMode(session, { request, prefetchDelayMs: 5, ...options });
  session.addCleanup(() => mode.stop());
  return { session, mode, found: mode.start() };
}

function stop(session) {
  if (getActiveSession() === session) setActiveSession(null);
  session.dispose();
}

test('translates text nodes and attributes, and restore puts everything back', async () => {
  const { document } = setupDom('<nav><a href="#">Home page</a></nav><p>Hello <b>world</b> again</p><input placeholder="Search here">');
  const before = document.body.innerHTML;
  const request = async (texts) => ({ translations: texts.map((text) => `[${text}]`) });
  const { session, found } = start(request);
  assert.equal(found, 5); // four text nodes and one placeholder

  await flush(30);
  assert.equal(document.querySelector('nav a').textContent, '[Home page]');
  assert.equal(document.querySelector('p').textContent, '[Hello] [world] [again]');
  assert.equal(document.querySelector('p b').hasAttribute('data-weblang-tooltip'), true);
  assert.equal(document.querySelector('input').getAttribute('placeholder'), '[Search here]');
  assert.equal(session.data.progress.current, session.data.progress.total);

  stop(session);
  restoreAll();
  assert.equal(document.body.innerHTML, before);
});

test('failed nodes are retried and late results after Stop are dropped', async () => {
  const { document } = setupDom('<p>Flaky text node</p>');
  let calls = 0;
  const request = async (texts) => {
    calls++;
    return { translations: texts.map((text) => (calls === 1 ? null : `ok ${text}`)) };
  };
  const { session } = start(request, { retryDelays: [5] });
  await flush(40);
  assert.equal(calls, 2);
  assert.equal(document.querySelector('p').textContent, 'ok Flaky text node');
  stop(session);
  restoreAll();

  let release;
  const slow = () => new Promise((resolve) => { release = resolve; });
  const second = start(slow);
  await flush(20);
  stop(second.session);
  release({ translations: ['late'] });
  await flush();
  assert.equal(document.querySelector('p').textContent, 'Flaky text node');
});
