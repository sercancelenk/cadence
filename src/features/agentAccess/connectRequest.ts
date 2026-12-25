import { AGENTS } from './agents';

/**
 * An agent's request to open the connect wizard (`cadence://connect?agent=…`, see electron/reminder/deepLink.cjs).
 * It waits here until the settings screen shows the wizard; it decides nothing itself.
 */
let waiting: string | null = null;
const listeners = new Set<() => void>();

export function askToConnect(agent: string): void {
  if (!AGENTS.some((a) => a.kind === agent)) return;
  waiting = agent;
  for (const listener of listeners) listener();
}

/** The request, once. */
export function takeConnectRequest(): string | null {
  const agent = waiting;
  waiting = null;
  return agent;
}

export function onConnectRequest(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
