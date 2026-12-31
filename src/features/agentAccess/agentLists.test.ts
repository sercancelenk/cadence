import { expect, it } from 'vitest';
import { reorderNoteGroup } from '../../core/actions';
import { emptyData, type NoteGroup } from '../../core/model';
import { agentScope } from '../../lib/agentAccess/scope';
import { buildGroupForest, type GroupNode } from '../notes/noteGroupForest';
import { editedNoteListNames, noteListRows, onlyOpenIn, sameGrants, toggleNoteList, toggleNoteListEdit, toggleNoteListWrite, withoutGoneLists, withWrite } from './agentLists';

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

it('writing follows reading: only inside open lists, gone when they close, and part of what counts as a change', () => {
  const row = { id: 'a', name: 'a', depth: 0, children: ['a1', 'a2'] };
  const open = { ...none, noteLists: ['a', 'a1', 'z'], taskLists: ['t'] };
  const writing = toggleNoteListWrite(open, row, true);
  expect(writing.write).toEqual({ noteLists: ['a', 'a1'], unlistedNotes: false, taskLists: [] });
  expect(sameGrants(writing, open)).toBe(false);
  expect(toggleNoteListWrite(writing, row, false)).toEqual(open);
  expect(toggleNoteList(writing, row, false)).toEqual({ ...open, noteLists: ['z'] });
  // Opening the list again does not bring writing back.
  expect(toggleNoteList(toggleNoteList(writing, row, false), row, true).write).toBeUndefined();
  expect(withoutGoneLists(writing, { noteGroups: [g('a1')], todoGroups: [] })).toEqual({ ...none, noteLists: ['a1'], write: { noteLists: ['a1'], unlistedNotes: false, taskLists: [] } });
  // Leaving the wizard: neither a list nor writing opened on the way stays.
  expect(onlyOpenIn(writing, open)).toEqual(open);
  expect(onlyOpenIn(withWrite(open, { noteLists: ['a', 'z'], unlistedNotes: true, taskLists: ['t'] }), writing).write).toEqual({ noteLists: ['a'], unlistedNotes: false, taskLists: [] });
});

it('editing notes is a permission of its own, inside open lists, and part of what counts as a change', () => {
  const row = { id: 'a', name: 'a', depth: 0, children: ['a1', 'a2'] };
  const open = { ...none, noteLists: ['a', 'a1', 'z'] };
  const editing = toggleNoteListEdit(open, row, true);
  expect(editing.write).toEqual({ noteLists: [], unlistedNotes: false, taskLists: [], editNoteLists: ['a', 'a1'] });
  expect(sameGrants(editing, open)).toBe(false);
  expect(toggleNoteListEdit(editing, row, false)).toEqual(open);
  // Adding notes on and off leaves it alone, and the other way round.
  const both = toggleNoteListWrite(editing, row, true);
  expect(both.write).toMatchObject({ noteLists: ['a', 'a1'], editNoteLists: ['a', 'a1'] });
  expect(toggleNoteListWrite(both, row, false)).toEqual(editing);
  expect(toggleNoteList(editing, row, false)).toEqual({ ...open, noteLists: ['z'] });
  expect(onlyOpenIn(editing, open)).toEqual(open);
  expect(onlyOpenIn(both, editing)).toEqual(editing);
  const loose = withWrite({ ...open, unlistedNotes: true }, { noteLists: [], unlistedNotes: false, taskLists: [], editUnlistedNotes: true });
  expect(sameGrants(loose, { ...open, unlistedNotes: true })).toBe(false);
  expect(onlyOpenIn(loose, { ...open, unlistedNotes: true }).write).toBeUndefined();
  expect(withWrite({ ...loose, unlistedNotes: false }, loose.write).write).toBeUndefined();
  expect(editedNoteListNames({ ...editing, write: { ...editing.write!, editUnlistedNotes: true } }, [g('a'), g('a1', 'a'), g('z')])).toEqual(['a', 'a1', 'Notes in no list']);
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
