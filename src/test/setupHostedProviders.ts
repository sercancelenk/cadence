import { setHostedProvidersAllowed } from '../lib/ai/hostedProviders';

/**
 * Hosted providers are off in what we ship (`electron/defaultPolicy.json`), but their code stays and a policy can turn
 * them on, so the suite keeps exercising them. Tests of the shipped state switch them off themselves:
 * hostedProviders.test.ts, SettingsAiGatewayOnly.test.tsx.
 */
setHostedProvidersAllowed(true);
