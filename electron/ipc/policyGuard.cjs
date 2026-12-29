/**
 * IPC-level policy enforcement (defence in depth alongside renderer gating).
 *
 * @param {(featurePath: string) => boolean} isFeatureAllowed
 */

const { t } = require('../i18n/index.cjs');

/** A function, not a table: the texts are read in the language of the moment. */
const policyMessages = () => ({
  'sync.lan': t('LAN sync is disabled by your organization policy. Contact your IT administrator if you need this enabled.'),
  'sync.cloud': t('Cloud sync is disabled by your organization policy. Contact your IT administrator if you need this enabled.'),
  ai: t('AI features are disabled by your organization policy.'),
  aiPeople: t('AI features for 1:1 notes, feedback and other people data are disabled by your organization policy.'),
  aiHostedProviders: t(
    'Anthropic, OpenAI and Gemini are turned off. Cadence sends AI requests only to your own gateway. Set one up in Settings → AI Assistant.',
  ),
  aiFocusNote: t('Custom AI focus notes are disabled by your organization policy.'),
  dataExport: t('Data export and import are disabled by your organization policy. Contact your IT administrator if you need this enabled.'),
  updateCheck: t('Update checks are disabled by your organization policy. Contact your IT administrator if you need this enabled.'),
});

/**
 * @param {string} featurePath
 * @param {(featurePath: string) => boolean} isFeatureAllowed
 * @returns {{ ok: false; reason: 'policy-disabled'; error: string } | null}
 */
function requirePolicyFeature(featurePath, isFeatureAllowed) {
  if (isFeatureAllowed(featurePath)) return null;
  return {
    ok: false,
    reason: 'policy-disabled',
    error: policyMessages()[featurePath] ?? t('This action is disabled by your organization policy.'),
  };
}

/**
 * Every AI request names the class of data it carries. People data (1:1 notes, feedback)
 * additionally needs `aiPeople`; ordinary content does not.
 *
 * @param {unknown} dataClass
 * @param {(featurePath: string) => boolean} isFeatureAllowed
 */
function requireDataClassPolicy(dataClass, isFeatureAllowed) {
  if (dataClass === 'content') return null;
  if (dataClass === 'people') return requirePolicyFeature('aiPeople', isFeatureAllowed);
  // The class is declared by the renderer; a missing or unknown one must not pass as ordinary content.
  return { ok: false, reason: 'invalid-request', error: t('The request did not say what kind of data it carries (data class).') };
}

module.exports = { requirePolicyFeature, requireDataClassPolicy };
