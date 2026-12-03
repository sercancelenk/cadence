import { describe, expect, it } from 'vitest';
import type { Note, NoteGroup } from '../../model';
import { filterActiveNotes } from './notePreferences';

const TS = '2026-01-01T00:00:00.000Z';
const n = (id: string, over: Partial<Note> = {}): Note => ({
  id,
  title: id,
  body: '',
  locked: false,
  createdAt: TS,
  updatedAt: TS,
  ...over,
});
const g = (id: string, over: Partial<NoteGroup> = {}): NoteGroup => ({
  id,
  name: id,
  sortOrder: 0,
  createdAt: TS,
  ...over,
});

describe('filterActiveNotes (what the Notes sidebar shows)', () => {
  const groups = [
    g('proj', { archived: true }),
    g('proj-sub', { parentId: 'proj' }),
    g('live'),
  ];
  const notes = [
    n('own-archived', { archived: true }),
    n('in-archived-list', { groupId: 'proj' }),
    n('in-archived-sub', { groupId: 'proj-sub' }),
    n('own-archived-in-live', { groupId: 'live', archived: true }),
    n('in-live', { groupId: 'live' }),
    n('loose'),
    n('in-missing-list', { groupId: 'gone' }),
  ];
  const ids = (list: Note[]) => list.map((x) => x.id);

  it('hides notes archived by their own flag or by any enclosing list, and nothing else', () => {
    expect(ids(filterActiveNotes(notes, groups))).toEqual(['in-live', 'loose', 'in-missing-list']);
  });

  it('with no lists, hides only notes archived by their own flag', () => {
    expect(ids(filterActiveNotes(notes, []))).toEqual([
      'in-archived-list',
      'in-archived-sub',
      'in-live',
      'loose',
      'in-missing-list',
    ]);
  });
});
