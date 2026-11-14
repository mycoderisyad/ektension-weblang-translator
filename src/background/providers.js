// Translation provider clients. Every function accepts a trailing options
// object `{ signal, format }`; `format: 'markup'` means the text carries the
// inline placeholders of a paragraph unit. A result equal to the input is
// returned as-is: the translator decides whether that counts as a success.
// Providers resolve null on failure instead of throwing.

export const TranslateProvider = (() => {
  const AZURE_LANGUAGE_ALIASES = { tl: 'fil', zh: 'zh-Hans', 'zh-TW': 'zh-Hant' };

  function mapLanguageCode(provider, code) {
    if (code === 'auto') return 'auto';
    if (provider === 'azure') return AZURE_LANGUAGE_ALIASES[code] || code;
    return code;
  }

  function splitUtf8(text, maxBytes = 450) {
    const encoder = new TextEncoder();
    const chunks = [];
    let remaining = String(text || '').trim();
    while (remaining) {
      if (encoder.encode(remaining).length <= maxBytes) {
        chunks.push(remaining);
        break;
      }
      let low = 1;
      let high = remaining.length;
      while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        if (encoder.encode(remaining.slice(0, mid)).length <= maxBytes) low = mid;
        else high = mid - 1;
      }
      const sample = remaining.slice(0, low);
      const boundary = Math.max(sample.lastIndexOf('. '), sample.lastIndexOf('! '), sample.lastIndexOf('? '), sample.lastIndexOf(' '));
      const cut = boundary > Math.floor(low * 0.6) ? boundary + 1 : low;
      chunks.push(remaining.slice(0, cut).trim());
      remaining = remaining.slice(cut).trim();
    }
    return chunks;
  }

  async function fetchJson(url, init, signal) {
    const res = await fetch(url, { ...init, signal });
    if (!res.ok) return null;
    return res.json();
  }

  // ── Google Cloud Translation v2 (API key) ───────────────────────

  async function googlePaidBatch(texts, from, to, key, { signal } = {}) {
    try {
      const body = { q: texts, target: mapLanguageCode('google', to), format: 'text' };
      if (from !== 'auto') body.source = mapLanguageCode('google', from);
      const data = await fetchJson(`https://translation.googleapis.com/language/translate/v2?key=${encodeURIComponent(key)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }, signal);
      const translations = data?.data?.translations;
      return Array.isArray(translations) ? translations.map((item) => item?.translatedText ?? null) : null;
    } catch {
      return null;
    }
  }

  async function googlePaid(text, from, to, key, options = {}) {
    const [translated] = (await googlePaidBatch([text], from, to, key, options)) || [];
    return translated ? { text: translated, detectedLang: from, usedService: 'GOOGLE' } : null;
  }

  // ── Google free endpoints ───────────────────────────────────────

  // Web clients accepted by the free endpoints (both answer in the same
  // format). When Google blocks one, requests move on to the next and stay
  // there until that one fails too.
  const GOOGLE_CLIENTS = ['gtx', 'dict-chrome-ex'];
  let googleClientIndex = 0;

  /**
   * Runs `attempt(client)` with the current client, then with the others.
   * `attempt` resolves null when the client was refused.
   */
  async function withGoogleClient(attempt, signal) {
    for (let offset = 0; offset < GOOGLE_CLIENTS.length; offset++) {
      if (signal?.aborted) return null;
      const index = (googleClientIndex + offset) % GOOGLE_CLIENTS.length;
      const result = await attempt(GOOGLE_CLIENTS[index]);
      if (result) {
        googleClientIndex = index;
        return result;
      }
    }
    return null;
  }

  function googleFree(text, from, to, { signal } = {}) {
    const endpoints = [
      'https://translate.googleapis.com/translate_a/single',
      'https://clients5.google.com/translate_a/single',
      'https://translate.google.com/translate_a/single',
    ];
    return withGoogleClient(async (client) => {
      for (const endpoint of endpoints) {
        if (signal?.aborted) return null;
        try {
          const params = new URLSearchParams({ client, sl: from === 'auto' ? 'auto' : from, tl: to, dt: 't', q: text });
          const data = await fetchJson(`${endpoint}?${params.toString()}`, { method: 'GET' }, signal);
          const translatedText = Array.isArray(data?.[0]) ? data[0].map((item) => item?.[0] || '').join('') : '';
          if (translatedText.trim()) {
            return { text: translatedText.trim(), detectedLang: data?.[2] || from, usedService: 'GOOGLEFREE' };
          }
        } catch {
          // Try the next endpoint.
        }
      }
      return null;
    }, signal);
  }

  /**
   * Translates several texts in one POST to translate_a/t. Probing showed
   * this endpoint keeps <gN>/<xN> placeholders in plain-text mode, while
   * `format=html` lowers quality and moves spaces into the tags.
   * Response shapes: `[[text, lang], …]` with sl=auto, `[text, …]` otherwise.
   */
  function googleFreeBatch(texts, from, to, { signal } = {}) {
    return withGoogleClient((client) => googleFreeBatchWith(client, texts, from, to, signal), signal);
  }

  async function googleFreeBatchWith(client, texts, from, to, signal) {
    const endpoints = [
      'https://translate.googleapis.com/translate_a/t',
      'https://clients5.google.com/translate_a/t',
    ];

    for (const endpoint of endpoints) {
      if (signal?.aborted) return null;
      try {
        const query = new URLSearchParams({ client, sl: from === 'auto' ? 'auto' : from, tl: to });
        const data = await fetchJson(`${endpoint}?${query.toString()}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams(texts.map((text) => ['q', text])).toString(),
        }, signal);
        if (!Array.isArray(data)) continue;

        let items = data;
        // A single text with sl=auto may come back as a bare [text, lang].
        if (texts.length === 1 && typeof data[0] === 'string' && data.length === 2 && typeof data[1] === 'string') {
          items = [data[0]];
        }
        const translations = items.map((item) => {
          if (typeof item === 'string') return item;
          if (Array.isArray(item) && typeof item[0] === 'string') return item[0];
          return null;
        });
        if (translations.some(Boolean)) return translations;
      } catch (error) {
        if (signal?.aborted) return null;
        console.warn('[Providers] googleFreeBatch failed:', error?.message || error);
      }
    }
    return null;
  }

  // ── Microsoft Translator ────────────────────────────────────────

  async function azureBatch(texts, from, to, key, region = 'southeastasia', { signal } = {}) {
    try {
      let query = `https://api.cognitive.microsofttranslator.com/translate?api-version=3.0&to=${encodeURIComponent(mapLanguageCode('azure', to))}`;
      if (from !== 'auto') query += `&from=${encodeURIComponent(mapLanguageCode('azure', from))}`;
      const data = await fetchJson(query, {
        method: 'POST',
        headers: {
          'Ocp-Apim-Subscription-Key': key,
          'Ocp-Apim-Subscription-Region': region || 'southeastasia',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(texts.map((text) => ({ Text: text }))),
      }, signal);
      return Array.isArray(data) ? data.map((item) => item?.translations?.[0]?.text ?? null) : null;
    } catch {
      return null;
    }
  }

  async function azure(text, from, to, key, region, options = {}) {
    const [translated] = (await azureBatch([text], from, to, key, region, options)) || [];
    return translated ? { text: translated, detectedLang: from, usedService: 'AZURE' } : null;
  }

  // ── MyMemory ────────────────────────────────────────────────────

  async function myMemory(text, from, to, { signal, format } = {}) {
    // Needs an explicit source language, and its chunking would split the
    // placeholders of a markup unit.
    if (from === 'auto' || format === 'markup') return null;
    try {
      const translations = [];
      for (const chunk of splitUtf8(text)) {
        const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(chunk)}&langpair=${encodeURIComponent(`${from}|${to}`)}`;
        const data = await fetchJson(url, { method: 'GET' }, signal);
        if (!data || (data.responseStatus && Number(data.responseStatus) !== 200)) return null;
        const translation = data.responseData?.translatedText;
        if (!translation || /INVALID SOURCE LANGUAGE|EXAMPLE: LANGPAIR/i.test(translation)) return null;
        translations.push(translation);
      }
      const translatedText = translations.join(' ').trim();
      return translatedText ? { text: translatedText, detectedLang: from, usedService: 'MYMEMORY' } : null;
    } catch {
      return null;
    }
  }

  // ── LibreTranslate ──────────────────────────────────────────────

  async function libre(text, from, to, endpoint, key = '', { signal } = {}) {
    try {
      const baseUrl = String(endpoint || '').replace(/\/+$/, '');
      if (!baseUrl) return null;
      const url = new URL(baseUrl);
      if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) return null;
      const body = { q: text, source: from === 'auto' ? 'auto' : from, target: to, format: 'text' };
      if (key) body.api_key = key;
      const data = await fetchJson(`${baseUrl}/translate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
      }, signal);
      return data?.translatedText ? { text: data.translatedText, detectedLang: from, usedService: 'LIBRE' } : null;
    } catch {
      return null;
    }
  }

  // ── Language lists ──────────────────────────────────────────────

  async function getAzureLanguages(etag = '') {
    const res = await fetch('https://api.cognitive.microsofttranslator.com/languages?api-version=3.0&scope=translation', {
      headers: etag ? { 'If-None-Match': etag } : {},
    });
    if (res.status === 304) return { notModified: true, etag };
    if (!res.ok) return null;
    const data = await res.json();
    return { languages: Object.keys(data.translation || {}), etag: res.headers.get('etag') || '' };
  }

  async function getLibreLanguages(endpoint) {
    try {
      const baseUrl = String(endpoint || '').replace(/\/+$/, '');
      if (!baseUrl) return null;
      const res = await fetch(`${baseUrl}/languages`, { headers: { Accept: 'application/json' } });
      if (!res.ok) return null;
      const data = await res.json();
      return Array.isArray(data) ? data.map((language) => language.code).filter(Boolean) : null;
    } catch {
      return null;
    }
  }

  return {
    googlePaid,
    googlePaidBatch,
    googleFree,
    googleFreeBatch,
    azure,
    azureBatch,
    myMemory,
    libre,
    getAzureLanguages,
    getLibreLanguages,
    splitUtf8,
    mapLanguageCode,
  };
})();
