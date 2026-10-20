// Shared jsdom setup for content-script tests. Exports helpers only.
import { JSDOM } from 'jsdom';

const GLOBALS = ['window', 'document', 'Node', 'Text', 'Element', 'HTMLElement', 'NodeFilter', 'MutationObserver', 'location'];

export function createIntersectionObserverStub() {
  const instances = [];
  class IntersectionObserverStub {
    constructor(callback, options) {
      this.callback = callback;
      this.options = options;
      this.targets = new Set();
      instances.push(this);
    }
    observe(target) { this.targets.add(target); }
    unobserve(target) { this.targets.delete(target); }
    disconnect() { this.targets.clear(); }
  }
  return {
    IntersectionObserver: IntersectionObserverStub,
    instances,
    /** Reports every observed target (or the given ones) as intersecting. */
    trigger(targets) {
      for (const instance of instances) {
        const list = (targets || Array.from(instance.targets)).filter((target) => instance.targets.has(target));
        if (list.length) instance.callback(list.map((target) => ({ target, isIntersecting: true })), instance);
      }
    },
  };
}

/**
 * Programmable chrome stub. `onSend(message)` decides each runtime reply; it
 * may return a value or a promise (resolve it later to simulate latency).
 */
export function createChromeStub({ sync = {}, onSend = () => ({ success: true }) } = {}) {
  const sent = [];
  const storageListeners = [];
  const chrome = {
    runtime: {
      id: 'test-extension',
      lastError: null,
      sendMessage(message, callback) {
        sent.push(message);
        const reply = Promise.resolve().then(() => onSend(message));
        if (typeof callback === 'function') {
          reply.then((value) => callback(value));
          return undefined;
        }
        return reply;
      },
      onMessage: { addListener() {} },
    },
    storage: {
      sync: { get(keys, callback) { callback({ ...sync }); }, set(_value, callback) { callback?.(); } },
      local: { get(keys, callback) { callback({}); }, set(_value, callback) { callback?.(); } },
      onChanged: { addListener(listener) { storageListeners.push(listener); } },
    },
    i18n: { getMessage: () => '' },
  };
  return { chrome, sent, storageListeners };
}

export function setupDom(html, { url = 'https://example.test/article' } = {}) {
  const dom = new JSDOM(`<!doctype html><html><head></head><body>${html}</body></html>`, { url, pretendToBeVisual: true });
  for (const name of GLOBALS) {
    globalThis[name] = name === 'window' ? dom.window : dom.window[name];
  }
  const io = createIntersectionObserverStub();
  globalThis.IntersectionObserver = io.IntersectionObserver;
  dom.window.IntersectionObserver = io.IntersectionObserver;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  return { dom, document: dom.window.document, io };
}

export function flush(ms = 0) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
