import type { AIProvider } from '../../model';
import shippedPolicy from '../../../electron/defaultPolicy.json';

/**
 * Whether the hosted providers (Anthropic, OpenAI, Gemini) are offered and usable, or only the custom gateway.
 * The value every install starts with is in `electron/defaultPolicy.json`; `features.aiHostedProviders` in an
 * organization's policy.json overrides it. The main process reads the same two files and enforces the result.
 */
export const HOSTED_PROVIDERS_SHIPPED: boolean = shippedPolicy.features.aiHostedProviders === true;

let allowed = HOSTED_PROVIDERS_SHIPPED;

/**
 * Called by `FeaturesProvider` with the resolved policy. The policy cannot change while the app runs, and keeping it
 * here lets every place that lists, picks or uses a connection apply it without being handed the flag.
 */
export function setHostedProvidersAllowed(value: boolean): void {
  allowed = value;
}

export function hostedProvidersAllowed(): boolean {
  return allowed;
}

/** A saved connection that this install does not use. It and its key are kept as they are. */
export function isProviderTurnedOff(provider: AIProvider | undefined): boolean {
  return !!provider && provider !== 'gateway' && !allowed;
}
