import type { AICapability, AIConnection, AIProvider, AISettings } from '../../model';
import { AI_PROVIDER_OPTIONS, DEFAULT_CONNECTION_ID } from '../../model';
import { isAIConfigured } from '../ai';
import { isProviderTurnedOff } from './hostedProviders';
import type { DataClass } from './types';

/** One usable connection, shaped for the request engine (`settings`) and for the UI. */
export type ConnectionView = {
  id: string;
  name: string;
  /** What `askAI` takes: no ids, names, routing or other bookkeeping. */
  settings: AISettings;
  capabilities: AICapability[];
  /** A capability probe has run, so an absent capability means "does not do it", not "unknown". */
  probed: boolean;
  /** The user allows JSON tasks although the JSON check found the connection unreliable. */
  jsonOverride: boolean;
  allowsPeopleData: boolean;
  isDefault: boolean;
  /** Saved, but this install does not use hosted providers. Listed so its key can be seen and removed; never used. */
  turnedOff: boolean;
};

/** `localhost`, `127.x.x.x` and `::1` only. A LAN host or a shared proxy is somebody else's machine. */
export function isLoopbackAddress(baseUrl: string | undefined): boolean {
  if (!baseUrl) return false;
  let host: string;
  try {
    host = new URL(baseUrl).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (host === 'localhost' || host === '[::1]') return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  return !!m && Number(m[1]) === 127 && m.slice(1).every((n) => Number(n) <= 255);
}

/**
 * Whether `people` data (1:1 notes, feedback) may go through this connection. An explicit
 * switch wins either way; without one, only a gateway on a loopback address qualifies.
 */
export function connectionAllowsPeopleData(c: {
  provider: AIProvider;
  baseUrl?: string;
  allowPeopleData?: boolean;
}): boolean {
  if (typeof c.allowPeopleData === 'boolean') return c.allowPeopleData;
  return c.provider === 'gateway' && isLoopbackAddress(c.baseUrl);
}

export function providerLabel(p: AIProvider): string {
  return AI_PROVIDER_OPTIONS.find((o) => o.value === p)?.label ?? p;
}

function extraView(c: AIConnection): ConnectionView {
  const { id: _id, name: _name, capabilities: _caps, probedAt: _probed, allowPeopleData: _allow, jsonOverride: _json, ...engine } = c;
  return {
    id: c.id,
    name: c.name,
    settings: engine,
    capabilities: c.capabilities ?? [],
    probed: !!c.probedAt,
    jsonOverride: c.jsonOverride === true,
    allowsPeopleData: connectionAllowsPeopleData(c),
    isDefault: false,
    turnedOff: isProviderTurnedOff(c.provider),
  };
}

function defaultView(s: AISettings & { provider: AIProvider }): ConnectionView {
  const { connections: _c, routing: _r, defaultMeta, ...engine } = s;
  return {
    id: DEFAULT_CONNECTION_ID,
    name: defaultMeta?.name ?? providerLabel(s.provider),
    settings: engine,
    capabilities: defaultMeta?.capabilities ?? [],
    probed: !!defaultMeta?.probedAt,
    jsonOverride: defaultMeta?.jsonOverride === true,
    allowsPeopleData: connectionAllowsPeopleData({
      provider: s.provider,
      baseUrl: s.baseUrl,
      allowPeopleData: defaultMeta?.allowPeopleData,
    }),
    isDefault: true,
    turnedOff: isProviderTurnedOff(s.provider),
  };
}

/** The default connection first (when a provider is chosen), then the extras in stored order. */
export function listConnections(settings: AISettings | undefined): ConnectionView[] {
  if (!settings) return [];
  const out: ConnectionView[] = [];
  if (settings.provider) out.push(defaultView(settings as AISettings & { provider: AIProvider }));
  for (const c of settings.connections ?? []) out.push(extraView(c));
  return out;
}

/**
 * Whether any connection (the default or an extra) is complete enough to use. AI entry points
 * are shown on this, so extra connections keep working after the default was removed.
 */
export function hasUsableConnection(settings: AISettings | undefined): boolean {
  return listConnections(settings).some((c) => !c.turnedOff && isAIConfigured(c.settings));
}

export type ResolvedConnection =
  | { ok: true; connection: ConnectionView; fellBack: boolean }
  | { ok: false; reason: 'not-configured' }
  /** The connection the user chose for this is a hosted provider, and those are turned off. */
  | { ok: false; reason: 'provider-off'; name: string };

/**
 * Picks the connection for a task: its own route, else the route of its data class, else
 * the default, else (no default configured) the first usable extra, so the entry points that
 * `hasUsableConnection` shows always work. A route to a connection that is gone or unusable
 * falls back the same way and says so (`fellBack`), so the UI can tell the user instead of failing.
 * A choice that is turned off is different: it is refused by name and never replaced by another
 * connection, because the user did not choose to send this data anywhere else.
 * People data is still checked against the chosen connection by the caller.
 */
export function resolveConnection(
  settings: AISettings | undefined,
  dataClass: DataClass,
  taskId: string,
): ResolvedConnection {
  // A turned-off one stays in even without its key (a restored export has none): it was the choice, so it is refused.
  const all = listConnections(settings).filter((c) => c.turnedOff || isAIConfigured(c.settings));
  const fallback = all.find((c) => c.isDefault) ?? all[0];
  const routedId = settings?.routing?.tasks?.[taskId] ?? settings?.routing?.[dataClass];
  if (routedId) {
    const routed = all.find((c) => c.id === routedId);
    if (routed) return use(routed, false);
    if (fallback) return use(fallback, true);
    return { ok: false, reason: 'not-configured' };
  }
  if (fallback) return use(fallback, false);
  return { ok: false, reason: 'not-configured' };
}

function use(connection: ConnectionView, fellBack: boolean): ResolvedConnection {
  if (connection.turnedOff) return { ok: false, reason: 'provider-off', name: connection.name };
  return { ok: true, connection, fellBack };
}

/** Whether the default connection is a hosted provider this install does not use. */
export function isDefaultTurnedOff(settings: AISettings | undefined): boolean {
  return isProviderTurnedOff(settings?.provider);
}

/**
 * The turned-off default as an extra connection, so that saving a gateway as the new default does not overwrite its
 * key and model. `null` when there is nothing to keep.
 */
export function turnedOffDefaultAsExtra(settings: AISettings | undefined, id: string): AIConnection | null {
  if (!settings?.provider || !isProviderTurnedOff(settings.provider)) return null;
  const { provider, apiKey, model, embeddingModel, defaultMeta } = settings;
  if (!apiKey && !model && !embeddingModel) return null;
  return { ...defaultMeta, id, name: defaultMeta?.name ?? providerLabel(provider), provider, apiKey, model, embeddingModel };
}
