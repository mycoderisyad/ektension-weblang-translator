import { normalizeHomeFeatureFlags } from '../../common/featureFlags.js';

export function createDisplaySettingsController() {
  const autoTranslateFromHistory = document.getElementById('autoTranslateFromHistory');
  const featureAiAnalysis = document.getElementById('featureAiAnalysis');
  const featureHistory = document.getElementById('featureHistory');
  const featureExport = document.getElementById('featureExport');
  const featurePdfTranslator = document.getElementById('featurePdfTranslator');

  function hydrate(settings) {
    const value = settings.translationColor || 'default';
    const selected = document.querySelector(`input[name="translationColor"][value="${value}"]`);
    if (selected) selected.checked = true;
    if (autoTranslateFromHistory) autoTranslateFromHistory.checked = settings.autoTranslateFromHistory !== false;

    const flags = normalizeHomeFeatureFlags(settings.homeFeatureFlags);
    if (featureAiAnalysis) featureAiAnalysis.checked = flags.aiAnalysis;
    if (featureHistory) featureHistory.checked = flags.history;
    if (featureExport) featureExport.checked = flags.export;
    if (featurePdfTranslator) featurePdfTranslator.checked = flags.pdfTranslator;
  }

  function collectHomeFeatureFlags() {
    return {
      aiAnalysis: featureAiAnalysis?.checked !== false,
      history: featureHistory?.checked !== false,
      export: featureExport?.checked !== false,
      pdfTranslator: featurePdfTranslator?.checked !== false,
    };
  }

  return {
    hydrate,
    collect: () => ({
      autoTranslateFromHistory: autoTranslateFromHistory?.checked !== false,
      translationColor: document.querySelector('input[name="translationColor"]:checked')?.value || 'default',
      homeFeatureFlags: collectHomeFeatureFlags()
    })
  };
}
