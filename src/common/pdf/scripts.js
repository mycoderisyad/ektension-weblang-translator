const SCRIPT_RANGES = [
  ['cjk',        /[\u3000-\u303F\u3040-\u309F\u30A0-\u30FF\u31F0-\u31FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/],
  ['hangul',     /[\uAC00-\uD7AF\u1100-\u11FF\u3130-\u318F]/],
  ['arabic',     /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/],
  ['thai',       /[\u0E00-\u0E7F]/],
  ['devanagari', /[\u0900-\u097F]/],
  ['hebrew',     /[\u0590-\u05FF\uFB1D-\uFB4F]/],
];

export const COMMON_RE = /[\s\u0020-\u007E\u00A0-\u00FF\u2000-\u206F\u2070-\u209F\u2100-\u214F]/;

export const BREAKABLE_SCRIPTS = new Set(['cjk', 'hangul', 'hans', 'thai']);

export function detectScript(ch) {
  for (const [name, re] of SCRIPT_RANGES) if (re.test(ch)) return name;
  return 'latin';
}

export function collectScripts(text) {
  const out = new Set();
  if (!text) return out;
  for (const ch of text) {
    const sc = detectScript(ch);
    if (sc !== 'latin') out.add(sc);
  }
  return out;
}
