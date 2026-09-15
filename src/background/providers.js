export const TranslateProvider = (() => {
  const AZURE_LANGUAGE_ALIASES = { tl: 'fil', zh: 'zh-Hans', 'zh-TW': 'zh-Hant' };

  function mapLanguageCode(provider, code) {
    if (code === 'auto') return 'auto';
    if (provider === 'azure') return AZURE_LANGUAGE_ALIASES[code] || code;
    if (provider === 'google' && code === 'zh-TW') return 'zh-TW';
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

  async function googlePaid(text, from, to, key) {
    try {
      const body = { q: text, target: mapLanguageCode('google', to), format: 'text' };
      if (from !== 'auto') body.source = mapLanguageCode('google', from);
      const res = await fetch(`https://translation.googleapis.com/language/translate/v2?key=${key}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      return {
        text: data.data?.translations?.[0]?.translatedText,
        detectedLang: data.data?.translations?.[0]?.detectedSourceLanguage || from,
        usedService: 'GOOGLE',
      };
    } catch {
      return null;
    }
  }

  async function googleFree(text, from, to) {
    const endpoints = [
      'https://translate.googleapis.com/translate_a/single',
      'https://clients5.google.com/translate_a/single',
      'https://translate.google.com/translate_a/single',
    ];
    for (let endpoint of endpoints) {
      try {
        const params = new URLSearchParams({ client: 'gtx', sl: from === 'auto' ? 'auto' : from, tl: to, dt: 't', q: text });
        const url = `${endpoint}?${params.toString()}`;
        const res = await fetch(url, { method: 'GET', headers: { 'User-Agent': 'Mozilla/5.0', Accept: '*/*', Referer: 'https://translate.google.com/' } });
        if (!res.ok) continue;
        const data = await res.json();
        const translatedText = Array.isArray(data[0]) ? data[0].map((i) => i[0]).join('') : '';
        const detectedLang = (data[2] && data[2]) || (data[8] && data[8][0][0]) || from;
        if (translatedText && translatedText !== text) {
          return { text: translatedText.trim(), detectedLang: detectedLang || from, usedService: 'GOOGLEFREE' };
        }
      } catch {
        continue;
      }
    }
    return null;
  }

  // Batch Google Translate — sends multiple texts in one request (like XTranslate's translateMany)
  // Uses /translate_a/t endpoint with multiple 'q' parameters via POST
  async function googleFreeBatch(texts, from, to) {
    const endpoints = [
      'https://translate.googleapis.com/translate_a/t',
      'https://clients5.google.com/translate_a/t',
    ];
    
    for (const endpoint of endpoints) {
      try {
        const queryParams = new URLSearchParams({
          client: 'gtx',
          sl: from === 'auto' ? 'auto' : from,
          tl: to,
        });
        
        const bodyParams = new URLSearchParams(
          texts.map(text => ['q', text])
        );
        
        const url = `${endpoint}?${queryParams.toString()}`;
        const res = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'User-Agent': 'Mozilla/5.0',
            'Accept': '*/*',
          },
          body: bodyParams.toString(),
        });
        
        if (!res.ok) continue;
        const data = await res.json();
        
        let translations = [];
        if (from === 'auto') {
          // Response format: [[text, locale], ...]
          if (Array.isArray(data)) {
            translations = data.map(item => {
              if (Array.isArray(item)) return item[0];
              if (typeof item === 'string') return item;
              return null;
            });
          }
        } else {
          // Response format: [text, ...]
          if (Array.isArray(data)) {
            translations = data.map(item => {
              if (typeof item === 'string') return item;
              if (Array.isArray(item)) return item[0];
              return null;
            });
          }
        }
        
        if (translations.length > 0 && translations.some(t => t)) {
          return translations;
        }
      } catch (err) {
        console.error('[Providers] Batch translate error:', err);
        continue;
      }
    }
    return null;
  }

  async function azure(text, from, to, key, region = 'southeastasia') {
    try {
      let query = `https://api.cognitive.microsofttranslator.com/translate?api-version=3.0&to=${encodeURIComponent(mapLanguageCode('azure', to))}`;
      if (from !== 'auto') query += `&from=${encodeURIComponent(mapLanguageCode('azure', from))}`;
      const res = await fetch(query, {
        method: 'POST',
        headers: {
          'Ocp-Apim-Subscription-Key': key,
          'Ocp-Apim-Subscription-Region': region,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify([{ Text: text }]),
      });
      const data = await res.json();
      return { text: data[0]?.translations?.[0]?.text, detectedLang: data[0]?.detectedLanguage?.language || from, usedService: 'AZURE' };
    } catch {
      return null;
    }
  }

  async function myMemory(text, from, to) {
    try {
      if (from === 'auto') return null;
      const translations = [];
      for (const chunk of splitUtf8(text)) {
        const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(chunk)}&langpair=${`${from}|${to}`}`;
        const res = await fetch(url, { method: 'GET' });
        if (!res.ok) return null;
        const data = await res.json();
        if (data.responseStatus && Number(data.responseStatus) !== 200) return null;
        const translation = data.responseData?.translatedText;
        if (!translation || /INVALID SOURCE LANGUAGE|EXAMPLE: LANGPAIR/i.test(translation)) return null;
        translations.push(translation);
      }
      const translatedText = translations.join(' ').trim();
      return translatedText && translatedText !== text
        ? { text: translatedText, detectedLang: from, usedService: 'MYMEMORY' }
        : null;
    } catch {
      return null;
    }
  }

  async function libre(text, from, to, endpoint, key = '') {
    try {
      const baseUrl = String(endpoint || '').replace(/\/+$/, '');
      if (!baseUrl) return null;
      const url = new URL(baseUrl);
      if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) return null;
      const body = { q: text, source: from === 'auto' ? 'auto' : from, target: to, format: 'text' };
      if (key) body.api_key = key;
      const res = await fetch(`${baseUrl}/translate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) return null;
      const data = await res.json();
      if (data && data.translatedText) return { text: data.translatedText, detectedLang: from, usedService: 'LIBRE' };
      return null;
    } catch {
      return null;
    }
  }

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

  return { googlePaid, googleFree, googleFreeBatch, azure, myMemory, libre, getAzureLanguages, getLibreLanguages, splitUtf8, mapLanguageCode };
})();


