import type { Note, NoteGroup } from '../../model';
import {
  MAX_NOTE_GROUP_DEPTH,
  compareNoteGroups,
  effectiveParentId,
  groupAncestors,
  groupDepth,
  groupDescendantIds,
  groupSubtreeHeight,
  isGroupEffectivelyArchived,
} from '../../model';
import { t, tn } from '../../lib/i18n';

/**
 * What the sidebar draws for nested lists. Pure, so the rules (what is shown,
 * what can be done) are tested without rendering. Archived lists and notes are
 * never drawn here; the Archive page is where they are browsed and restored.
 */
export type GroupNode = {
  group: NoteGroup;
  children: GroupNode[];
  /** Notes filed directly in this list (already filtered to the active ones). */
  notes: Note[];
  /** Notes in this list and every sub-list shown under it. */
  noteCount: number;
  canAddSubList: boolean;
};

export type GroupForest = { roots: GroupNode[]; ungrouped: Note[] };

export function buildGroupForest(input: {
  groups: NoteGroup[];
  notes: Note[];
}): GroupForest {
  const { groups, notes } = input;

  const directNotes = new Map<string, Note[]>();
  for (const note of notes) {
    if (!note.groupId) continue;
    const list = directNotes.get(note.groupId);
    if (list) list.push(note);
    else directNotes.set(note.groupId, [note]);
  }

  // Everything not archived, by its own flag or an archived ancestor list.
  const visible = new Set(
    groups.filter((g) => !isGroupEffectivelyArchived(groups, g.id)).map((g) => g.id),
  );

  const nodes = new Map<string, GroupNode>();
  for (const g of groups) {
    if (!visible.has(g.id)) continue;
    nodes.set(g.id, {
      group: g,
      children: [],
      notes: directNotes.get(g.id) ?? [],
      noteCount: 0,
      canAddSubList: groupDepth(groups, g.id) < MAX_NOTE_GROUP_DEPTH,
    });
  }

  const roots: GroupNode[] = [];
  for (const g of [...groups].sort(compareNoteGroups)) {
    const node = nodes.get(g.id);
    if (!node) continue;
    const ancestors = groupAncestors(groups, g.id);
    const parentId = ancestors.find((a) => visible.has(a));
    const parent = parentId ? nodes.get(parentId) : undefined;
    if (parent) parent.children.push(node);
    else roots.push(node);
  }

  const count = (node: GroupNode): number => {
    node.noteCount = node.notes.length + node.children.reduce((sum, c) => sum + count(c), 0);
    return node.noteCount;
  };
  roots.forEach(count);

  const ungrouped = notes.filter((n) => !n.groupId || !nodes.has(n.groupId));
  return { roots, ungrouped };
}

/** While a filter is on: only the lists that hold a note it lets through, so matches are not lost among empty lists. */
export function withoutEmptyGroups(forest: GroupForest): GroupForest {
  const keep = (nodes: GroupNode[]): GroupNode[] =>
    nodes.filter((n) => n.noteCount > 0).map((n) => ({ ...n, children: keep(n.children) }));
  return { roots: keep(forest.roots), ungrouped: forest.ungrouped };
}

/** Note ids in the order the sidebar draws them (sub-lists, own notes, then ungrouped). */
export function flattenForestNoteIds(forest: GroupForest): string[] {
  const out: string[] = [];
  const walk = (node: GroupNode) => {
    node.children.forEach(walk);
    for (const n of node.notes) out.push(n.id);
  };
  forest.roots.forEach(walk);
  for (const n of forest.ungrouped) out.push(n.id);
  return out;
}

/** Lists in the order the sidebar draws them: each list, then its sub-lists. */
export function groupsInSidebarOrder(groups: NoteGroup[]): NoteGroup[] {
  const walk = (node: GroupNode): NoteGroup[] => [node.group, ...node.children.flatMap(walk)];
  return buildGroupForest({ groups, notes: [] }).roots.flatMap(walk);
}

/** What deleting a list does to its contents — shown in the confirmation. */
export function describeGroupDeletion(
  groups: NoteGroup[],
  notes: Note[],
  groupId: string,
): { noteCount: number; subListCount: number; destinationName?: string; message: string } {
  const noteCount = notes.filter((n) => n.groupId === groupId).length;
  const subListCount = groups.filter((g) => g.parentId === groupId).length;
  const destinationId = effectiveParentId(groups, groupId);
  const destinationName = destinationId ? groups.find((g) => g.id === destinationId)?.name : undefined;

  if (noteCount === 0 && subListCount === 0) {
    return { noteCount, subListCount, destinationName, message: t('This list is empty.') };
  }
  const notesPart = tn(noteCount, '{n} note', '{n} notes');
  const listsPart = tn(subListCount, '{n} sub-list', '{n} sub-lists');
  const what =
    noteCount > 0 && subListCount > 0
      ? t('{notes} and {lists}', { notes: notesPart, lists: listsPart })
      : noteCount > 0
        ? notesPart
        : listsPart;

  // Mirrors `removeNoteGroup`: content the list itself kept archived is archived explicitly.
  const staysArchived =
    groups.find((x) => x.id === groupId)?.archived === true &&
    !(destinationId !== undefined && isGroupEffectivelyArchived(groups, destinationId));
  return {
    noteCount,
    subListCount,
    destinationName,
    message: destinationName
      ? staysArchived
        ? t('{what} will move to “{list}” and stay archived. Nothing else is deleted.', { what, list: destinationName })
        : t('{what} will move to “{list}”. Nothing else is deleted.', { what, list: destinationName })
      : staysArchived
        ? t('{what} will move to the top level and stay archived. Nothing else is deleted.', { what })
        : t('{what} will move to the top level. Nothing else is deleted.', { what }),
  };
}

/** Lists a note or list may be moved into: moving into an archived list would hide it. */
export function movableGroups(groups: NoteGroup[]): NoteGroup[] {
  return groups.filter((g) => !isGroupEffectivelyArchived(groups, g.id));
}

/**
 * Where a document arriving from outside Notes (e.g. a Tools tab) can be put:
 * the top level, then every list that is not archived (an archived list would
 * hide the note), each labelled with its ancestor path.
 */
export function noteDestinations(groups: NoteGroup[]): { id: string | undefined; label: string }[] {
  const names = new Map(groups.map((g) => [g.id, g.name]));
  const lists = movableGroups(groups)
    .map((g) => ({
      id: g.id as string | undefined,
      label: [...[...groupAncestors(groups, g.id)].reverse().map((a) => names.get(a) ?? a), g.name].join(' / '),
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
  return [{ id: undefined, label: t('No list (top level)') }, ...lists];
}

/** Valid "Move to…" destinations for a list; `id: undefined` is the top level. */
export function moveTargets(
  groups: NoteGroup[],
  groupId: string,
): { id: string | undefined; label: string }[] {
  const target = groups.find((g) => g.id === groupId);
  if (!target) return [];
  const blocked = new Set([groupId, ...groupDescendantIds(groups, groupId)]);
  const height = groupSubtreeHeight(groups, groupId);
  const names = new Map(groups.map((g) => [g.id, g.name]));

  const out: { id: string | undefined; label: string }[] = [];
  if (target.parentId !== undefined) out.push({ id: undefined, label: t('Top level') });
  for (const g of movableGroups(groups)) {
    if (blocked.has(g.id) || g.id === target.parentId) continue;
    if (groupDepth(groups, g.id) + height > MAX_NOTE_GROUP_DEPTH) continue;
    const path = [...groupAncestors(groups, g.id)].reverse().map((a) => names.get(a) ?? a);
    out.push({ id: g.id, label: [...path, g.name].join(' / ') });
  }
  return out.sort((a, b) => (a.id === undefined ? -1 : b.id === undefined ? 1 : a.label.localeCompare(b.label)));
}
