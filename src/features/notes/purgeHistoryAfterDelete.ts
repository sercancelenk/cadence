import { clearNoteRevisionTrack } from '../../lib/noteRevision/noteRevisionPolicy';
import { purgeNoteRevisionHistory } from '../../lib/noteRevision/noteRevisionStore';
import type { AppData } from '../../model';

type Deps = {
  /** Rejects when the write fails; resolves quietly when saving was already blocked. */
  flushPendingSave: () => Promise<void>;
  isPersistBlocked: () => boolean;
  getLatestSnapshot: () => AppData;
};

/**
 * Erase the version history of notes the user has just deleted, once the delete itself is on disk.
 *
 * The history is erased for good, so it must not go first: when the delete does not reach the disk (refused save,
 * crash), the note is back after a restart and its history has to be there with it. The main process checks the same
 * once more against the file on disk.
 */
export async function purgeHistoryAfterDelete(noteIds: readonly string[], deps: Deps): Promise<void> {
  // At once: closing the editor of a deleted note must not add one more version to its history.
  for (const id of noteIds) clearNoteRevisionTrack(id);
  try {
    await deps.flushPendingSave();
  } catch {
    return; // Not saved: the save error is already on screen, and the note still exists on disk.
  }
  if (deps.isPersistBlocked()) return;
  const present = new Set(deps.getLatestSnapshot().notes.map((note) => note.id));
  for (const id of noteIds) {
    if (!present.has(id)) await purgeNoteRevisionHistory(id);
  }
}
