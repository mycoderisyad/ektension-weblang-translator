import fontkit from '@pdf-lib/fontkit';

const GF = 'https://cdn.jsdelivr.net/gh/googlefonts';

export const FONT_SOURCES = {
  latin:      { reg: `${GF}/noto-fonts@main/hinted/ttf/NotoSans/NotoSans-Regular.ttf`,
                bold: `${GF}/noto-fonts@main/hinted/ttf/NotoSans/NotoSans-Bold.ttf` },
  cjk:        { reg: `${GF}/noto-cjk@main/Sans/SubsetOTF/JP/NotoSansJP-Regular.otf`,
                bold: `${GF}/noto-cjk@main/Sans/SubsetOTF/JP/NotoSansJP-Bold.otf` },
  hangul:     { reg: `${GF}/noto-cjk@main/Sans/SubsetOTF/KR/NotoSansKR-Regular.otf`,
                bold: `${GF}/noto-cjk@main/Sans/SubsetOTF/KR/NotoSansKR-Bold.otf` },
  hans:       { reg: `${GF}/noto-cjk@main/Sans/SubsetOTF/SC/NotoSansSC-Regular.otf`,
                bold: `${GF}/noto-cjk@main/Sans/SubsetOTF/SC/NotoSansSC-Bold.otf` },
  arabic:     { reg: `${GF}/noto-fonts@main/hinted/ttf/NotoSansArabic/NotoSansArabic-Regular.ttf`,
                bold: `${GF}/noto-fonts@main/hinted/ttf/NotoSansArabic/NotoSansArabic-Bold.ttf` },
  thai:       { reg: `${GF}/noto-fonts@main/hinted/ttf/NotoSansThai/NotoSansThai-Regular.ttf`,
                bold: `${GF}/noto-fonts@main/hinted/ttf/NotoSansThai/NotoSansThai-Bold.ttf` },
  devanagari: { reg: `${GF}/noto-fonts@main/hinted/ttf/NotoSansDevanagari/NotoSansDevanagari-Regular.ttf`,
                bold: `${GF}/noto-fonts@main/hinted/ttf/NotoSansDevanagari/NotoSansDevanagari-Bold.ttf` },
  hebrew:     { reg: `${GF}/noto-fonts@main/hinted/ttf/NotoSansHebrew/NotoSansHebrew-Regular.ttf`,
                bold: `${GF}/noto-fonts@main/hinted/ttf/NotoSansHebrew/NotoSansHebrew-Bold.ttf` },
};

// pdf-lib 1.17.x has a known CFF/OTF subsetting bug; these scripts must ship
// with full font embedding to avoid missing glyphs on export.
const NO_SUBSET = new Set(['cjk', 'hangul', 'hans']);

const CACHE_NAME = 'weblang-fonts-v2';
const _mem = {};

async function fetchBytes(url, onProgress, label) {
  if (_mem[url]) return _mem[url];

  try {
    if (typeof caches !== 'undefined') {
      const cache = await caches.open(CACHE_NAME);
      const hit = await cache.match(url);
      if (hit) {
        const buf = await hit.arrayBuffer();
        _mem[url] = buf;
        return buf;
      }
    }
  } catch { /* cache unavailable */ }

  onProgress?.(`Downloading ${label}...`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to download font: ${url}`);
  const buf = await res.arrayBuffer();
  _mem[url] = buf;

  try {
    if (typeof caches !== 'undefined') {
      const cache = await caches.open(CACHE_NAME);
      await cache.put(url, new Response(buf.slice(0), {
        headers: { 'Content-Type': 'font/otf' },
      }));
    }
  } catch { /* ignore cache write errors */ }

  return buf;
}

export async function embedFonts(doc, scripts, needBold, onProgress) {
  doc.registerFontkit(fontkit);
  const fonts = {};
  const weights = needBold ? ['reg', 'bold'] : ['reg'];

  for (const script of scripts) {
    const src = FONT_SOURCES[script];
    if (!src) continue;
    fonts[script] = {};
    for (const weight of weights) {
      try {
        const bytes = await fetchBytes(src[weight], onProgress, `${script}-${weight}`);
        onProgress?.(`Embedding ${script}-${weight}...`);
        fonts[script][weight] = await doc.embedFont(bytes, {
          subset: !NO_SUBSET.has(script),
        });
      } catch (e) {
        console.warn(`[PDF] font ${script}-${weight} failed:`, e);
      }
    }
  }

  if (!fonts.latin?.reg) {
    throw new Error('Failed to load required Latin font');
  }
  return fonts;
}

export function fontOf(fonts, script, bold) {
  const f = fonts[script] || fonts.latin;
  return (bold && f?.bold) ? f.bold : (f?.reg || fonts.latin.reg);
}
