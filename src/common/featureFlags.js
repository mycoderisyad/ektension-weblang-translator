export const DEFAULT_HOME_FEATURE_FLAGS = {
  aiAnalysis: true,
  history: true,
  export: true,
  pdfTranslator: true,
};

export function normalizeHomeFeatureFlags(flags = {}) {
  return {
    aiAnalysis: flags.aiAnalysis !== false,
    history: flags.history !== false,
    export: flags.export !== false,
    pdfTranslator: flags.pdfTranslator !== false,
  };
}

export function isFeatureEnabled(flags, key) {
  const normalized = normalizeHomeFeatureFlags(flags);
  return normalized[key] !== false;
}
