import { expect, it } from 'vitest';
import { reorderNoteGroup } from '../../core/actions';
import { emptyData, type NoteGroup } from '../../core/model';
import { agentScope } from '../../lib/agentAccess/scope';
import { buildGroupForest, type GroupNode } from '../notes/noteGroupForest';
import { noteListRows, sameGrants, toggleNoteList, withoutGoneLists } from './agentLists';

const g = (id: string, parentId?: string, extra: Partial<NoteGroup> = {}) => ({ id, name: id, sortOrder: 0, createdAt: '', updatedAt: '', parentId, ...extra }) as NoteGroup;
const none = { noteLists: [], unlistedNotes: false, taskLists: [], hiddenNotes: [], hiddenTasks: [] };

it('lists the tree in order, leaves archived branches out and survives a cycle or a missing parent', () => {
  const rows = noteListRows([
    g('b', undefined, { sortOrder: 2 }), g('a', undefined, { sortOrder: 1 }), g('a1', 'a'), g('a11', 'a1'),
    g('old', undefined, { archived: true }), g('old1', 'old'), g('x', 'y'), g('y', 'x'), g('lost', 'gone'),
  ]);
  expect(rows.map((r) => `${r.depth}${r.id}`).filter((r) => /[ab]/.test(r))).toEqual(['0a', '1a1', '2a11', '0b']);
  expect(rows.find((r) => r.id === 'a')!.children).toEqual(['a1', 'a11']);
  expect(rows.map((r) => r.id).sort()).toEqual(['a', 'a1', 'a11', 'b', 'lost', 'x', 'y']);
});

it('offers the lists in the order the user dragged them into, the same one the sidebar and the agent see', () => {
  const groups = [g('Zoo'), g('Apple'), g('Mid', undefined, { sortOrder: 1 }), g('in2', 'Zoo', { sortOrder: 2 }), g('in1', 'Zoo', { sortOrder: 1 })];
  const sidebar = (noteGroups: NoteGroup[]) => {
    const flat = (nodes: GroupNode[]): string[] => nodes.flatMap((n) => [n.group.id, ...flat(n.children)]);
    return flat(buildGroupForest({ groups: noteGroups, notes: [] }).roots);
  };
  const agent = (noteGroups: NoteGroup[]) =>
    agentScope({ noteGroups, notes: [], todoGroups: [], todoItems: [] }, { ...none, noteLists: noteGroups.map((x) => x.id) }).noteLists.map((x) => x.id);
  // Lists made before ordering existed share a sortOrder: those go by name.
  expect(noteListRows(groups).map((r) => r.id)).toEqual(['Apple', 'Zoo', 'in1', 'in2', 'Mid']);
  const moved = reorderNoteGroup({ ...emptyData(), noteGroups: groups }, 'Mid', 'Apple', 'before').noteGroups;
  expect(noteListRows(moved).map((r) => r.id)).toEqual(['Mid', 'Apple', 'Zoo', 'in1', 'in2']);
  for (const order of [groups, moved]) {
    expect(noteListRows(order).map((r) => r.id)).toEqual(sidebar(order));
    expect(noteListRows(order).map((r) => r.id)).toEqual(agent(order));
  }
});

it('opens and closes a branch, and drops lists that are gone', () => {
  const row = { id: 'a', name: 'a', depth: 0, children: ['a1'] };
  const open = toggleNoteList({ ...none, noteLists: ['z'] }, row, true);
  expect(open.noteLists).toEqual(['z', 'a', 'a1']);
  expect(toggleNoteList(open, row, false).noteLists).toEqual(['z']);
  expect(withoutGoneLists(open, { noteGroups: [g('a')], todoGroups: [] }).noteLists).toEqual(['a']);
  expect(sameGrants(null, none)).toBe(true);
  expect(sameGrants({ ...none, noteLists: ['a', 'b'] }, { ...none, noteLists: ['b', 'a'] })).toBe(true);
  expect(sameGrants(open, none)).toBe(false);
});
