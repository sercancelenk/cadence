import { expect, it } from 'vitest';
import type { NoteGroup } from '../../core/model';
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
