import { useCallback, useRef } from 'react';
import type { AppData, Note } from '../../model';
import { moveNoteToGroup } from '../../core/actions';
import { reorderIds } from '../../lib/listReorder';
import type { NoteSortMode } from './notePreferences';
import type { SidebarDrop } from './sidebarDragRules';

export type NoteDrop = Exclude<SidebarDrop, { kind: 'reorder-list' }>;

/**
 * Stores what a note drag in the sidebar decided (see sidebarDragRules.ts for where a note may land).
 *
 * Same-list drops always reorder by `sortOrder` and flip the sidebar into
 * Manual sort — otherwise the default "Last updated" mode silently refuses
 * the most common gesture and the list looks broken.
 */
export function useNotesSidebarDnD(
  sortMode: NoteSortMode,
  notes: Note[],
  update: (fn: (d: AppData) => AppData) => void,
  setSortMode?: (mode: NoteSortMode) => void,
) {
  const notesRef = useRef(notes);
  notesRef.current = notes;
  const sortModeRef = useRef(sortMode);
  sortModeRef.current = sortMode;

  return useCallback(
    (drop: NoteDrop) => {
      if (drop.kind === 'move-note') {
        update((d) => moveNoteToGroup(d, drop.id, drop.listId));
        return;
      }
      const list = notesRef.current;
      const dragged = list.find((n) => n.id === drop.id);
      const target = list.find((n) => n.id === drop.targetId);
      if (!dragged || !target) return;
      if (!!dragged.pinned !== !!target.pinned || dragged.groupId !== target.groupId) return;

      const tierIds = list
        .filter((n) => !!n.pinned === !!dragged.pinned && n.groupId === dragged.groupId)
        .map((n) => n.id);
      const nextIds = reorderIds(tierIds, drop.id, drop.targetId, drop.placement);
      if (!nextIds) return;
      const order = new Map(nextIds.map((id, idx) => [id, idx]));
      update((d) => ({
        ...d,
        notes: d.notes.map((n) => {
          const idx = order.get(n.id);
          return idx === undefined ? n : { ...n, sortOrder: idx };
        }),
      }));
      if (sortModeRef.current !== 'manual') setSortMode?.('manual');
    },
    [setSortMode, update],
  );
}
