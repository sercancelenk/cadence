import type { Note, NoteGroup } from '../../model';
import { noteArchiveLens } from '../../model';
import { t, tc } from '../../lib/i18n';

export const PLACEHOLDER_TITLE = 'New note';

/** Consistent note title for sidebar, headers, and version history. */
export function displayNoteTitle(title?: string | null): string {
  const trimmed = (title ?? '').trim();
  return trimmed || PLACEHOLDER_TITLE;
}

/**
 * The notes the Notes sidebar shows. A note is archived by its own flag or
 * because its list (or an enclosing list) is archived; archived notes are
 * browsed and restored on the Archive page instead.
 */
export function filterActiveNotes(notes: Note[], groups: NoteGroup[]) {
  const isArchived = noteArchiveLens(groups);
  return notes.filter((n) => !isArchived(n));
}

/** Notes in the selected list, after the active/archived lens. */
export function filterNotesForGroup(notes: Note[], groupId: string | null) {
  if (!groupId) return notes;
  return notes.filter((n) => n.groupId === groupId);
}

/**
 * Sort modes available in the sidebar dropdown. `manual` is special — it's
 * the only mode that lets the user drag rows up/down to reorder them
 * (using each note's persisted `sortOrder`).
 *
 * Pinned notes always sort to the top, regardless of mode.
 */
export type NoteSortMode = 'updated' | 'opened' | 'created' | 'title' | 'manual';

export const SORT_OPTIONS: { value: NoteSortMode; label: string }[] = [
  { value: 'updated', label: t('Last updated') },
  { value: 'opened', label: t('Last opened') },
  { value: 'created', label: tc('sort', 'Created') },
  { value: 'title', label: t('Title (A→Z)') },
  { value: 'manual', label: t('Manual') },
];

/** Sidebar resize bounds. Kept liberal — the goal is to prevent the
 *  sidebar from collapsing to a useless slit or hogging the editor pane,
 *  not to police taste. */
export const SIDEBAR_MIN_WIDTH = 220;
export const SIDEBAR_MAX_WIDTH = 560;
export const SIDEBAR_DEFAULT_WIDTH = 320;

const LS_NOTE_SORT = 'cadence.notes.sortMode.v1';
const LS_SIDEBAR_COLLAPSED = 'cadence.notes.sidebarCollapsed.v1';

export function noteSortModeKey(userId: string) {
  return `${LS_NOTE_SORT}:${userId}`;
}

export function noteSidebarCollapsedKey(userId: string) {
  return `${LS_SIDEBAR_COLLAPSED}:${userId}`;
}
