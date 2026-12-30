/**
 * Whether a note is open in an editor that may still write its own copy of the body.
 *
 * A change made to a note from outside its editor (a task ticked on a desktop sticky) reaches a focused or
 * typing editor only as a queued external value, and the editor drops that value once it saves its own copy
 * (src/lib/richTextExternalSync.ts, `drop-stale`). Such a change would be reported as saved and then undone.
 * Writers from outside therefore ask here first and refuse while the note is busy.
 *
 * The notes editor registers one probe per open note; a probe answers for the live editor at call time.
 */

type BusyProbe = () => boolean;

const probes = new Map<string, Set<BusyProbe>>();

/** Registers `probe` for `noteId`; returns the unregister function. */
export function registerNoteEditorBusyProbe(noteId: string, probe: BusyProbe): () => void {
  let set = probes.get(noteId);
  if (!set) {
    set = new Set();
    probes.set(noteId, set);
  }
  set.add(probe);
  return () => {
    const current = probes.get(noteId);
    if (!current) return;
    current.delete(probe);
    if (current.size === 0) probes.delete(noteId);
  };
}

/** True when an editor showing `noteId` is focused, has unsaved typing, or holds a queued outside value. */
export function isNoteEditorBusy(noteId: string): boolean {
  const set = probes.get(noteId);
  if (!set) return false;
  for (const probe of set) {
    try {
      if (probe()) return true;
    } catch {
      // A probe that cannot answer is treated as busy: refusing a tick loses nothing.
      return true;
    }
  }
  return false;
}

/** Whether an editor shows `noteId` at all, typing or not. */
export const isNoteEditorOpen = (noteId: string): boolean => probes.has(noteId);
