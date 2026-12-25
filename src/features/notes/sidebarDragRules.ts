import { pointerWithin, type Active, type ClientRect, type CollisionDetection } from '@dnd-kit/core';
import type { Note } from '../../model';
import type { GroupForest, GroupNode } from './noteGroupForest';

/**
 * What a drag in the notes sidebar may land on. Lists and notes share one DndContext and are told apart by
 * their id, because every row is both a drag source and a drop place.
 *
 *  - A list only changes places with lists that have the same parent; dragging never nests ("Move to…" does).
 *  - A note changes places inside its own list among notes with the same pin state, and moves to any other list.
 */
export type SidebarDragItem = { kind: 'list' | 'note'; id: string };

export const listDragId = (groupId: string) => `list:${groupId}`;
export const noteDragId = (noteId: string) => `note:${noteId}`;

export function parseDragId(dragId: unknown): SidebarDragItem | null {
  const match = /^(list|note):([\s\S]+)$/.exec(String(dragId));
  return match ? { kind: match[1] as SidebarDragItem['kind'], id: match[2]! } : null;
}

/** Where the lists and notes sit in what the sidebar draws right now. */
export type SidebarIndex = {
  /** Top-level lists, in order. */
  roots: string[];
  /** Lists with the same parent, in order, by the id of any of them. */
  siblings: Map<string, string[]>;
  /** The list a drawn note is filed in; `null` for notes below the lists. */
  noteList: Map<string, string | null>;
  notes: Map<string, Note>;
};

export function indexSidebar(forest: GroupForest): SidebarIndex {
  const index: SidebarIndex = { roots: forest.roots.map((n) => n.group.id), siblings: new Map(), noteList: new Map(), notes: new Map() };
  const addNotes = (notes: Note[], listId: string | null) => {
    for (const note of notes) {
      index.noteList.set(note.id, listId);
      index.notes.set(note.id, note);
    }
  };
  const addLists = (nodes: GroupNode[]) => {
    const ids = nodes.map((n) => n.group.id);
    for (const node of nodes) {
      index.siblings.set(node.group.id, ids);
      addNotes(node.notes, node.group.id);
      addLists(node.children);
    }
  };
  addLists(forest.roots);
  addNotes(forest.ungrouped, null);
  return index;
}

/** Same list and same pin state: the notes that can trade places by hand (as useNotesSidebarDnD stores it). */
export function sameNoteTier(index: SidebarIndex, a: string, b: string): boolean {
  const [first, second] = [index.notes.get(a), index.notes.get(b)];
  return (
    !!first && !!second && !!first.pinned === !!second.pinned && (first.groupId ?? null) === (second.groupId ?? null)
  );
}

const area = (rect: ClientRect | undefined) => (rect ? rect.width * rect.height : Infinity);

/**
 * The one row under the pointer that the dragged row can land on. Only what is under the pointer counts, never
 * the nearest row: letting go outside the panel (over the editor, for example) must change nothing.
 */
export function sidebarCollision(index: SidebarIndex, panel: () => ClientRect | null | undefined): CollisionDetection {
  return (args) => {
    const active = parseDragId(args.active.id);
    const pointer = args.pointerCoordinates;
    const bounds = panel();
    if (!active || !pointer || !bounds) return [];
    // Rows scrolled out of the panel keep a rectangle above or below it.
    if (pointer.x < bounds.left || pointer.x > bounds.right || pointer.y < bounds.top || pointer.y > bounds.bottom) {
      return [];
    }

    if (active.kind === 'list') {
      const siblings = new Set((index.siblings.get(active.id) ?? []).map(listDragId));
      const candidates = args.droppableContainers.filter((c) => siblings.has(String(c.id)));
      const under = pointerWithin({ ...args, droppableContainers: candidates });
      if (under.length > 0) return under.slice(0, 1);
      // Top-level lists fill the panel: above the first or below the last means that end. A sub-list outside
      // its parent has no place to go.
      const [first, last] = [index.roots[0], index.roots[index.roots.length - 1]];
      if (!first || !last || !index.roots.includes(active.id)) return [];
      const top = args.droppableRects.get(listDragId(first))?.top ?? -Infinity;
      const bottom = args.droppableRects.get(listDragId(last))?.bottom ?? Infinity;
      if (pointer.y < top) return [{ id: listDragId(first) }];
      return pointer.y > bottom ? [{ id: listDragId(last) }] : [];
    }

    // Lists hold their notes and sub-lists, so the smallest rectangle is the row the user points at.
    const [hit] = pointerWithin(args).sort(
      (a, b) => area(args.droppableRects.get(a.id)) - area(args.droppableRects.get(b.id)),
    );
    const over = hit && parseDragId(hit.id);
    if (!over) return [];
    if (over.kind === 'list') return [{ id: hit.id }];
    if (over.id === active.id || sameNoteTier(index, active.id, over.id)) return [{ id: hit.id }];
    const overList = index.noteList.get(over.id) ?? null;
    if (overList === (index.noteList.get(active.id) ?? null)) return [];
    // A note of another list stands for that list; one below the lists stands for "no list".
    return [{ id: overList === null ? hit.id : listDragId(overList) }];
  };
}

export type SidebarDrop =
  | { kind: 'reorder-list'; id: string; targetId: string; placement: 'before' | 'after' }
  | { kind: 'reorder-note'; id: string; targetId: string; placement: 'before' | 'after' }
  | { kind: 'move-note'; id: string; listId: string | undefined };

/** What letting go here does; null = nothing. */
export function sidebarDrop(index: SidebarIndex, activeId: unknown, overId: unknown): SidebarDrop | null {
  const active = parseDragId(activeId);
  const over = overId == null ? null : parseDragId(overId);
  if (!active || !over || (active.kind === over.kind && active.id === over.id)) return null;

  if (active.kind === 'list') {
    if (over.kind !== 'list') return null;
    const siblings = index.siblings.get(active.id) ?? [];
    const [from, to] = [siblings.indexOf(active.id), siblings.indexOf(over.id)];
    if (from === -1 || to === -1) return null;
    return { kind: 'reorder-list', id: active.id, targetId: over.id, placement: from < to ? 'after' : 'before' };
  }

  if (!index.notes.has(active.id)) return null;
  if (over.kind === 'note' && sameNoteTier(index, active.id, over.id)) {
    const order = [...index.notes.keys()];
    const placement = order.indexOf(active.id) < order.indexOf(over.id) ? 'after' : 'before';
    return { kind: 'reorder-note', id: active.id, targetId: over.id, placement };
  }
  const from = index.noteList.get(active.id) ?? null;
  const to = over.kind === 'list' ? over.id : (index.noteList.get(over.id) ?? null);
  return from === to ? null : { kind: 'move-note', id: active.id, listId: to ?? undefined };
}

/** The list a dragged note would move to, for the highlight around it. */
export function moveTargetListId(index: SidebarIndex, active: Active | null, overId: unknown): string | null {
  const drop = active ? sidebarDrop(index, active.id, overId) : null;
  return drop?.kind === 'move-note' ? (drop.listId ?? null) : null;
}
