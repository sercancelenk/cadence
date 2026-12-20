/**
 * Which destinations the collapsible sidebar shows, chosen per user on this device. Stored in
 * localStorage next to the other per-user sidebar conveniences (collapsed state, quick access), never
 * in the workspace file: it does not ride backups, imports or sync and does not touch the data schema.
 *
 * Stored value: a JSON object `{ [destinationId]: boolean }` holding only the choices that differ from
 * the default (true = shown, false = hidden). So a destination added in a later release appears with
 * its own default, an id this build does not know is ignored (and kept on write, for the build that
 * knows it), and anything unreadable means "all defaults".
 */
import {
  SIDEBAR_DESTINATIONS,
  visibleDestinations,
  type SidebarDestination,
  type SidebarDestinationId,
} from './sidebarDestinations';

const LS_SIDEBAR_ITEMS = 'cadence.sidebar.items.v1';

export function sidebarItemsKey(userId: string): string {
  return `${LS_SIDEBAR_ITEMS}:${userId}`;
}

/** Always shown and never offered as a choice. */
export const FIXED_SIDEBAR_IDS: readonly SidebarDestinationId[] = ['home', 'planning', 'todos', 'notes'];

/** Destination id → shown, only where the user's choice differs from the default. */
export type SidebarItemOverrides = Readonly<Record<string, boolean>>;

export function isFixedSidebarItem(dest: SidebarDestination): boolean {
  return FIXED_SIDEBAR_IDS.includes(dest.id);
}

/** Top-bar destinations keep their button and are not offered; the fixed four cannot be removed. */
export function isOptionalSidebarItem(dest: SidebarDestination): boolean {
  return dest.placement !== 'topbar' && !isFixedSidebarItem(dest);
}

/** Without a choice, a destination shows in the sidebar exactly when its placement says so. */
export function defaultShownInSidebar(dest: SidebarDestination): boolean {
  return dest.placement === 'sidebar';
}

export function shownInSidebar(dest: SidebarDestination, overrides: SidebarItemOverrides): boolean {
  if (dest.placement === 'topbar') return false;
  if (isFixedSidebarItem(dest)) return true;
  const choice = Object.prototype.hasOwnProperty.call(overrides, dest.id) ? overrides[dest.id] : undefined;
  return typeof choice === 'boolean' ? choice : defaultShownInSidebar(dest);
}

/** Forgiving parse: keeps only `id: boolean` entries; anything else (or nothing) means no choices. Never throws. */
export function parseSidebarItemOverrides(raw: string | null): Record<string, boolean> {
  if (raw === null) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    const out: Record<string, boolean> = {};
    for (const [id, shown] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof shown === 'boolean') out[id] = shown;
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * The sidebar rows, in the destination list's order. The Games flag and the lite mobile-web rules are
 * applied first, so a stored choice can never bring back something they hide.
 */
export function sidebarDestinationsFor(opts: {
  mobileWeb: boolean;
  gamesEnabled: boolean;
  overrides: SidebarItemOverrides;
}): SidebarDestination[] {
  return visibleDestinations({ mobileWeb: opts.mobileWeb, gamesEnabled: opts.gamesEnabled }).filter((d) =>
    shownInSidebar(d, opts.overrides),
  );
}

/** What Settings lists: the fixed rows, then every optional one, each in the destination list's order. */
export function sidebarItemChoices(): { fixed: SidebarDestination[]; optional: SidebarDestination[] } {
  return {
    fixed: SIDEBAR_DESTINATIONS.filter(isFixedSidebarItem),
    optional: SIDEBAR_DESTINATIONS.filter(isOptionalSidebarItem),
  };
}

/** The stored string for `userId`, or null when missing, unreadable or the user id is empty. */
export function readSidebarItemsRaw(userId: string): string | null {
  if (!userId) return null;
  try {
    return localStorage.getItem(sidebarItemsKey(userId));
  } catch {
    return null;
  }
}

const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((l) => l());
}

function onStorage(e: StorageEvent) {
  // Another window of the app changed the choice (or cleared storage): follow it.
  if (e.key === null || e.key.startsWith(`${LS_SIDEBAR_ITEMS}:`)) notify();
}

/** Change notification so the sidebar, the top bar and Settings stay in step (this window and others). */
export function subscribeSidebarItems(listener: () => void): () => void {
  if (listeners.size === 0 && typeof window !== 'undefined') window.addEventListener('storage', onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
  };
}

/**
 * Shows or hides one optional row. Read-modify-write on the freshest stored value, keeping only the
 * choices that differ from the default; fixed, top-bar and unknown ids are refused. A failed write is
 * ignored: the choice is then simply not remembered.
 */
export function setSidebarItemShown(userId: string, id: SidebarDestinationId, shown: boolean): void {
  const dest = SIDEBAR_DESTINATIONS.find((d) => d.id === id);
  if (!userId || !dest || !isOptionalSidebarItem(dest)) return;
  const next = parseSidebarItemOverrides(readSidebarItemsRaw(userId));
  if (shown === defaultShownInSidebar(dest)) delete next[id];
  else next[id] = shown;
  // Entries this build knows are pointless (fixed rows, top-bar buttons) are dropped; unknown ids stay.
  for (const d of SIDEBAR_DESTINATIONS) {
    if (!isOptionalSidebarItem(d)) delete next[d.id];
  }
  try {
    if (Object.keys(next).length === 0) localStorage.removeItem(sidebarItemsKey(userId));
    else localStorage.setItem(sidebarItemsKey(userId), JSON.stringify(next));
  } catch {
    /* ignore: a convenience only */
  }
  notify();
}

/** Back to the default rows: forgets every stored choice for this user. */
export function resetSidebarItems(userId: string): void {
  if (!userId) return;
  try {
    localStorage.removeItem(sidebarItemsKey(userId));
  } catch {
    /* ignore */
  }
  notify();
}
