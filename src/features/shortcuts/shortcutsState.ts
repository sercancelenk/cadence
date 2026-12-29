import {
  KEYMAP,
  type EffectiveBinding,
  type KeymapEntry,
  type KeymapId,
  type KeymapScope,
} from '../../lib/keymap';
import type { ShortcutStatus, ShortcutsState } from '../../vite-env';
import { t, tc } from '../../lib/i18n';

const STATUSES: ReadonlySet<string> = new Set<ShortcutStatus>(['registered', 'off', 'unavailable', 'invalid']);

/** Runtime guard for `shortcuts:get` / `shortcuts:set` answers; anything malformed reads as null. */
export function parseShortcutsState(raw: unknown): ShortcutsState | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { platform?: unknown; entries?: unknown; ok?: unknown };
  if (r.ok === false) return null;
  if (typeof r.platform !== 'string' || !Array.isArray(r.entries)) return null;
  const entries: ShortcutsState['entries'] = [];
  for (const e of r.entries) {
    if (!e || typeof e !== 'object') continue;
    const x = e as { id?: unknown; accelerator?: unknown; enabled?: unknown; status?: unknown };
    if (typeof x.id !== 'string' || typeof x.accelerator !== 'string' || typeof x.enabled !== 'boolean') continue;
    entries.push({
      id: x.id,
      accelerator: x.accelerator,
      enabled: x.enabled,
      ...(typeof x.status === 'string' && STATUSES.has(x.status) ? { status: x.status as ShortcutStatus } : {}),
    });
  }
  return { platform: r.platform, entries };
}

export type ResolvedShortcut = {
  entry: KeymapEntry;
  accelerator: string | null;
  enabled: boolean;
  /** From main; absent when main did not report one (web, or an id main does not know). */
  status?: ShortcutStatus;
  /** True when the binding differs from the table's default. */
  customized: boolean;
};

/**
 * The table merged with main's effective bindings. Non-customizable entries always show their
 * default (main never changes them). An id main does not report keeps its default.
 */
export function resolveShortcuts(state: ShortcutsState | null): ResolvedShortcut[] {
  const byId = new Map((state?.entries ?? []).map((e) => [e.id, e]));
  return KEYMAP.map((entry) => {
    const s = entry.customizable ? byId.get(entry.id) : undefined;
    const accelerator = s && s.accelerator ? s.accelerator : entry.defaultAccelerator;
    const enabled = s ? s.enabled : entry.defaultEnabled;
    return {
      entry,
      accelerator,
      enabled,
      ...(s?.status ? { status: s.status } : {}),
      customized: !!s && (accelerator !== entry.defaultAccelerator || enabled !== entry.defaultEnabled),
    };
  });
}

export function effectiveBindings(rows: readonly ResolvedShortcut[]): EffectiveBinding[] {
  return rows.map((r) => ({ id: r.entry.id as KeymapId, accelerator: r.accelerator, enabled: r.enabled }));
}

export type ShortcutsEnvironment = {
  /** Platform used for symbols and for `CommandOrControl`. */
  platform: string;
  /** Main registers global shortcuts (macOS desktop with the shortcuts bridge). */
  globals: boolean;
  /** Main's app menu sends `app:command` to this window (desktop builds with the bridge). */
  appMenu: boolean;
  /** Bindings can be changed from Settings. */
  editable: boolean;
};

function webPlatformGuess(): string {
  if (typeof navigator === 'undefined') return 'web';
  const ua = `${navigator.platform ?? ''} ${navigator.userAgent ?? ''}`;
  return /Mac|iPhone|iPad/i.test(ua) ? 'darwin' : 'web';
}

export function shortcutsEnvironment(statePlatform?: string): ShortcutsEnvironment {
  const api = typeof window === 'undefined' ? undefined : window.cadence;
  const bridgePlatform = api?.windowChrome?.platform;
  const platform = statePlatform || bridgePlatform || webPlatformGuess();
  const hasGet = typeof api?.getShortcuts === 'function';
  const editable = hasGet && typeof api?.setShortcut === 'function';
  return {
    platform,
    globals: hasGet && platform === 'darwin',
    appMenu: typeof api?.onAppCommand === 'function',
    editable,
  };
}

/** Whether a row works in this build: global ones on macOS desktop, menu ones where the menu exists. */
export function isShortcutAvailable(entry: KeymapEntry, env: ShortcutsEnvironment): boolean {
  if (entry.scope === 'global') return env.globals;
  if (entry.scope === 'app' && entry.customizable) return env.appMenu;
  return true;
}

export function groupShortcuts(
  rows: readonly ResolvedShortcut[],
  env: ShortcutsEnvironment,
): Array<{ scope: KeymapScope; rows: ResolvedShortcut[] }> {
  const order: KeymapScope[] = ['global', 'app', 'editor', 'planning'];
  return order
    .map((scope) => ({
      scope,
      rows: rows.filter((r) => r.entry.scope === scope && isShortcutAvailable(r.entry, env)),
    }))
    .filter((g) => g.rows.length > 0);
}

/** Plain-language status for a global shortcut row. */
export function shortcutStatusText(row: ResolvedShortcut): string | null {
  if (row.entry.scope !== 'global') return null;
  if (!row.enabled) return tc('shortcut-status', 'Off');
  switch (row.status) {
    case 'unavailable':
      return t('In use by another app');
    case 'invalid':
      return t('Not a valid shortcut');
    case 'off':
      return tc('shortcut-status', 'Off');
    default:
      return null;
  }
}

// ─── Recording flag ─────────────────────────────────────────────────────────
// While Settings records a new key combination, app menu commands that main sends for the same keys
// (⌘1 → Go to To-dos) must not run. Main may or may not deliver the menu accelerator before the
// page sees the key; ignoring commands while recording covers both orders.

let recording = false;

export function setShortcutRecording(on: boolean): void {
  recording = on;
}

export function isShortcutRecording(): boolean {
  return recording;
}

// ─── Cheat sheet open event ─────────────────────────────────────────────────

export const SHORTCUTS_SHEET_OPEN_EVENT = 'shortcuts:open-sheet';

export function openShortcutsSheet(): void {
  window.dispatchEvent(new Event(SHORTCUTS_SHEET_OPEN_EVENT));
}
