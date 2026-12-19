/**
 * Which notes are pinned to the desktop as sticky notes (macOS desktop app). Main owns the list (machine
 * prefs, userData/stickies.json); this is the renderer's copy for the note menus and the bridge, read with
 * `stickiesList` and refreshed after every pin and unpin and when the window gets focus (a sticky can be
 * closed from its own window or the menu bar while this one is in the background).
 *
 * Pinning stores nothing in the workspace: no note field changes.
 */
import { useSyncExternalStore } from 'react';

/** Approved limit (decision Y4); main refuses a ninth too. */
export const MAX_STICKIES = 8;

export type StickiesState = {
  /** Pinned note ids, as main last reported them. */
  pinned: readonly string[];
};

export type StickyPinError = 'unavailable' | 'locked' | 'limit' | 'failed';
export type StickyPinOutcome = { ok: true } | { ok: false; error: StickyPinError };

const EMPTY: StickiesState = { pinned: [] };
let state: StickiesState = EMPTY;
const listeners = new Set<() => void>();

function setPinned(ids: readonly string[]) {
  const same = ids.length === state.pinned.length && ids.every((id, i) => state.pinned[i] === id);
  if (same) return;
  state = { pinned: [...ids] };
  for (const l of listeners) l();
}

function api() {
  return typeof window === 'undefined' ? undefined : window.cadence;
}

/**
 * Sticky notes exist only in the macOS desktop app, and only where this build's preload has the calls
 * (an older preload, the web build, Windows and Linux: the feature is not shown).
 */
export function stickiesAvailable(): boolean {
  const a = api();
  return (
    a?.windowChrome?.platform === 'darwin' &&
    typeof a.stickiesList === 'function' &&
    typeof a.stickiesPin === 'function' &&
    typeof a.stickiesUnpin === 'function'
  );
}

function readIds(raw: unknown): string[] | null {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { pinned?: unknown }).pinned)
      ? (raw as { pinned: unknown[] }).pinned
      : null;
  if (!list) return null;
  return list.filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 200);
}

/** Reads the pinned list from main. Keeps the last known list when main cannot answer. */
export async function refreshPinnedStickies(): Promise<readonly string[]> {
  if (!stickiesAvailable()) return state.pinned;
  try {
    const ids = readIds(await api()!.stickiesList!());
    if (ids) setPinned(ids);
  } catch {
    /* keep the last known list */
  }
  return state.pinned;
}

function readOutcome(raw: unknown): StickyPinOutcome {
  if (raw && typeof raw === 'object') {
    const r = raw as { ok?: unknown; error?: unknown };
    if (r.ok === true) return { ok: true };
    if (r.ok === false) {
      return { ok: false, error: r.error === 'limit' || r.error === 'locked' ? r.error : 'failed' };
    }
  }
  return { ok: false, error: 'failed' };
}

/**
 * Pins a note. Refused here first for a locked note and at the limit, so a locked note's id never reaches
 * main; main checks the limit again.
 */
export async function pinNoteToDesktop(note: { id: string; locked: boolean }): Promise<StickyPinOutcome> {
  if (!stickiesAvailable()) return { ok: false, error: 'unavailable' };
  if (note.locked) return { ok: false, error: 'locked' };
  if (!state.pinned.includes(note.id) && state.pinned.length >= MAX_STICKIES) return { ok: false, error: 'limit' };
  let outcome: StickyPinOutcome;
  try {
    outcome = readOutcome(await api()!.stickiesPin!({ noteId: note.id }));
  } catch {
    outcome = { ok: false, error: 'failed' };
  }
  await refreshPinnedStickies();
  return outcome;
}

/** Unpins a note: its sticky closes. The note itself is not touched. */
export async function unpinNoteFromDesktop(noteId: string): Promise<StickyPinOutcome> {
  if (!stickiesAvailable()) return { ok: false, error: 'unavailable' };
  let outcome: StickyPinOutcome;
  try {
    outcome = readOutcome(await api()!.stickiesUnpin!({ noteId }));
  } catch {
    outcome = { ok: false, error: 'failed' };
  }
  await refreshPinnedStickies();
  return outcome;
}

/** Drops ids from the local copy after the bridge told main they are gone (`stickies:deleted`). */
export function forgetPinnedLocally(noteIds: readonly string[]): void {
  if (noteIds.length === 0) return;
  setPinned(state.pinned.filter((id) => !noteIds.includes(id)));
}

export function getStickiesState(): StickiesState {
  return state;
}

export function subscribeStickies(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useStickiesState(): StickiesState {
  return useSyncExternalStore(subscribeStickies, getStickiesState, getStickiesState);
}

/** Test helper: back to an empty list. */
export function resetStickiesStoreForTests(): void {
  state = EMPTY;
  for (const l of listeners) l();
}
