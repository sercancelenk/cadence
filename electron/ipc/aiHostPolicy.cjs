'use strict';

/**
 * Organization allow-list for the hosts AI requests may be sent to
 * (`policy.json` → `features.aiAllowedHosts`).
 *
 * No `aiAllowedHosts` key means no restriction beyond the `ai` flag. When the
 * key is present it always restricts: a request is allowed only when its host
 * equals an entry, or ends with `.suffix` for an entry written `*.suffix`.
 * Entries are bare host names (no scheme, port or path); anything else is
 * dropped, and a key that ends up with no valid entry allows nothing, so a
 * typo can never switch the restriction off. Matching is case-insensitive and
 * never uses substrings, so `api.openai.com.evil.com` does not match
 * `api.openai.com`. The port is not part of the match.
 */

const { requirePolicyFeature, requireDataClassPolicy } = require('./policyGuard.cjs');
const { t } = require('../i18n/index.cjs');

const MAX_ENTRIES = 100;

/**
 * Normalises the raw value read from policy.json.
 *
 * @param {unknown} raw
 * @returns {string[] | undefined} `undefined` only when the key is absent;
 *   otherwise the valid entries, which may be none (nothing allowed).
 */
function parseAllowedHosts(raw) {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const entry of raw) {
    if (typeof entry !== 'string') continue;
    const host = entry.trim().toLowerCase();
    if (!host || out.length >= MAX_ENTRIES) continue;
    if (!/^(\*\.)?[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(host) && host !== '[::1]') continue;
    out.push(host);
  }
  return out;
}

/**
 * @param {string} hostname
 * @param {string[] | undefined} allowed
 */
function isAiHostAllowed(hostname, allowed) {
  if (!allowed) return true;
  const host = String(hostname).toLowerCase();
  return allowed.some((pattern) =>
    pattern.startsWith('*.') ? host.endsWith(pattern.slice(1)) && host.length > pattern.length - 1 : host === pattern,
  );
}

/**
 * @param {unknown} baseUrl
 * @param {string[] | undefined} allowed
 * @returns {{ ok: false; reason: 'policy-disabled'; error: string } | null}
 */
function requireAiHost(baseUrl, allowed) {
  if (!allowed) return null;
  if (allowed.length === 0) {
    return {
      ok: false,
      reason: 'policy-disabled',
      error: t(
        'Your organization has not allowed any AI hosts. Ask your administrator to check features.aiAllowedHosts in policy.json.',
      ),
    };
  }
  let host = '';
  try {
    host = new URL(String(baseUrl)).hostname;
  } catch {
    host = '';
  }
  if (host && isAiHostAllowed(host, allowed)) return null;
  return {
    ok: false,
    reason: 'policy-disabled',
    error: t('Your organization only allows AI requests to: {hosts}.', { hosts: allowed.join(', ') }),
  };
}

/**
 * `features.aiPeople`, `features.aiFocusNote` and `features.aiHostedProviders` from policy.json: booleans only.
 *
 * @param {unknown} features
 * @returns {{ aiPeople?: boolean; aiFocusNote?: boolean; aiHostedProviders?: boolean }}
 */
function parseAiPolicyFlags(features) {
  const out = {};
  if (!features || typeof features !== 'object') return out;
  if (typeof features.aiPeople === 'boolean') out.aiPeople = features.aiPeople;
  if (typeof features.aiFocusNote === 'boolean') out.aiFocusNote = features.aiFocusNote;
  if (typeof features.aiHostedProviders === 'boolean') out.aiHostedProviders = features.aiHostedProviders;
  return out;
}

/**
 * The `games` policy flag: kept only when it is a boolean. Absent or invalid means no key, so a
 * managed install resolves it to off.
 *
 * @param {unknown} features
 * @returns {{ games?: boolean }}
 */
function parseGamesPolicyFlag(features) {
  const out = {};
  if (!features || typeof features !== 'object') return out;
  if (typeof features.games === 'boolean') out.games = features.games;
  return out;
}

/**
 * The AI sub-flags follow `features.ai` unless the policy sets them explicitly.
 *
 * @param {boolean | undefined} explicit
 * @param {boolean} aiAllowed
 */
function resolveAiSubFlag(explicit, aiAllowed) {
  return typeof explicit === 'boolean' ? explicit : aiAllowed;
}

/**
 * Hosted providers (Anthropic, OpenAI, Gemini) need `aiHostedProviders`: the policy's value, else the one shipped in
 * `defaultPolicy.json`. The request says whether it comes from a hosted provider or the user's own gateway; one that
 * does not say is refused while hosted providers are off.
 */
function requireConnectionKind(kind, isFeatureAllowed) {
  if (kind === 'gateway' || isFeatureAllowed('aiHostedProviders')) return null;
  if (kind === 'hosted') return requirePolicyFeature('aiHostedProviders', isFeatureAllowed);
  return { ok: false, reason: 'invalid-request', error: t('The request did not say which kind of AI connection it uses.') };
}

/** @param {boolean | undefined} explicit the policy.json value */
function resolveHostedProviders(explicit, shipped = require('../defaultPolicy.json')) {
  return typeof explicit === 'boolean' ? explicit : shipped?.features?.aiHostedProviders === true;
}

/**
 * The checks every AI request from the renderer passes before it is made: AI allowed, hosted
 * providers allowed if it uses one, host allowed, and the data class declared and allowed. `null` means go ahead; anything else is
 * the answer to return to the renderer.
 */
function guardAiGatewayRequest(req, { isFeatureAllowed, allowedHosts }) {
  return (
    requirePolicyFeature('ai', isFeatureAllowed) ||
    requireConnectionKind(req?.connectionKind, isFeatureAllowed) ||
    requireAiHost(req?.baseUrl, allowedHosts) ||
    requireDataClassPolicy(req?.dataClass, isFeatureAllowed)
  );
}

module.exports = {
  guardAiGatewayRequest,
  requireConnectionKind,
  resolveHostedProviders,
  parseAllowedHosts,
  isAiHostAllowed,
  requireAiHost,
  parseAiPolicyFlags,
  parseGamesPolicyFlag,
  resolveAiSubFlag,
};
