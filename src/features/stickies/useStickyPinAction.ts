import { useCallback } from 'react';
import type { Note } from '../../model';
import {
  MAX_STICKIES,
  pinNoteToDesktop,
  stickiesAvailable,
  unpinNoteFromDesktop,
  useStickiesState,
  type StickyPinOutcome,
} from './stickiesStore';
import { t } from '../../lib/i18n';

export type StickyPinAction = {
  pinned: boolean;
  /** "Pin to desktop" / "Unpin from desktop", in the interface language. */
  label: string;
  disabled: boolean;
  /** Why it is disabled, or what it does. */
  tooltip: string;
  run: () => Promise<StickyPinOutcome>;
};

export const STICKY_LOCKED_REASON = t('Locked notes can’t be pinned to the desktop');
export const STICKY_ARCHIVED_REASON = t('Archived notes can’t be pinned to the desktop');
export const STICKY_LIMIT_REASON = t('Up to {n} notes can be pinned to the desktop — unpin one first', { n: MAX_STICKIES });

/**
 * The state of the "Pin to desktop" / "Unpin from desktop" note action, or null where sticky notes are
 * not available (anything but the macOS desktop app). Pure: what the note menus draw.
 */
export function stickyPinActionState(
  note: Pick<Note, 'id' | 'locked'>,
  pinnedIds: readonly string[],
  archived: boolean,
): Omit<StickyPinAction, 'run'> {
  const pinned = pinnedIds.includes(note.id);
  if (pinned) {
    return { pinned, label: t('Unpin from desktop'), disabled: false, tooltip: t('Close this note’s sticky note on the desktop') };
  }
  if (note.locked) return { pinned, label: t('Pin to desktop'), disabled: true, tooltip: STICKY_LOCKED_REASON };
  if (archived) return { pinned, label: t('Pin to desktop'), disabled: true, tooltip: STICKY_ARCHIVED_REASON };
  if (pinnedIds.length >= MAX_STICKIES) return { pinned, label: t('Pin to desktop'), disabled: true, tooltip: STICKY_LIMIT_REASON };
  return { pinned, label: t('Pin to desktop'), disabled: false, tooltip: t('Show this note as a sticky note on the desktop') };
}

/** The note action for one note, or null where sticky notes are not available. */
export function useStickyPinAction(note: Pick<Note, 'id' | 'locked'> | null, archived: boolean): StickyPinAction | null {
  const { pinned: pinnedIds } = useStickiesState();
  const noteId = note?.id;
  const locked = note?.locked === true;
  const run = useCallback(async (): Promise<StickyPinOutcome> => {
    if (!noteId) return { ok: false, error: 'failed' };
    if (pinnedIds.includes(noteId)) return unpinNoteFromDesktop(noteId);
    return pinNoteToDesktop({ id: noteId, locked });
  }, [noteId, locked, pinnedIds]);
  if (!note || !stickiesAvailable()) return null;
  return { ...stickyPinActionState(note, pinnedIds, archived), run };
}

/** A short message for a refused pin, or null when it worked. */
export function stickyPinFailureMessage(outcome: StickyPinOutcome): string | null {
  if (outcome.ok) return null;
  switch (outcome.error) {
    case 'limit':
      return STICKY_LIMIT_REASON;
    case 'locked':
      return STICKY_LOCKED_REASON;
    default:
      return t('Cadence could not change the sticky note. Try again.');
  }
}
