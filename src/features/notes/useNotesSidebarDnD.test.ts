import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { emptyData, type AppData, type Note } from '../../model';
import type { NoteSortMode } from './notePreferences';
import { useNotesSidebarDnD, type NoteDrop } from './useNotesSidebarDnD';

const AT = '2026-01-01T00:00:00.000Z';
const note = (id: string, sortOrder: number, over: Partial<Note> = {}): Note => ({
  id,
  title: id,
  body: `body of ${id}`,
  locked: false,
  sortOrder,
  createdAt: AT,
  updatedAt: AT,
  ...over,
});

function drop(notes: Note[], change: NoteDrop, mode: NoteSortMode = 'manual') {
  let data: AppData = {
    ...emptyData(),
    noteGroups: [{ id: 'work', name: 'Work', sortOrder: 0, createdAt: AT }],
    notes,
  };
  const update = vi.fn((fn: (d: AppData) => AppData) => void (data = fn(data)));
  const setSortMode = vi.fn();
  const { result } = renderHook(() => useNotesSidebarDnD(mode, notes, update, setSortMode));
  result.current(change);
  const order = [...data.notes].sort((x, y) => (x.sortOrder ?? 0) - (y.sortOrder ?? 0)).map((n) => n.id);
  return { data, order, update, setSortMode };
}

describe('useNotesSidebarDnD', () => {
  const abc = [note('a', 0), note('b', 1), note('c', 2)];

  it('moves a note down and up in its list', () => {
    expect(drop(abc, { kind: 'reorder-note', id: 'a', targetId: 'b', placement: 'after' }).order).toEqual(['b', 'a', 'c']);
    expect(drop(abc, { kind: 'reorder-note', id: 'c', targetId: 'a', placement: 'before' }).order).toEqual(['c', 'a', 'b']);
  });

  it('changes nothing but the order: every note keeps its text and dates', () => {
    const { data } = drop(abc, { kind: 'reorder-note', id: 'a', targetId: 'c', placement: 'after' });
    const plain = (notes: Note[]) => notes.map(({ sortOrder: _, ...rest }) => rest);
    expect(plain(data.notes)).toEqual(plain(abc));
  });

  it('switches another sort mode to Manual, or the drop would not show', () => {
    const change: NoteDrop = { kind: 'reorder-note', id: 'a', targetId: 'b', placement: 'after' };
    expect(drop(abc, change, 'updated').setSortMode).toHaveBeenCalledWith('manual');
    expect(drop(abc, change, 'manual').setSortMode).not.toHaveBeenCalled();
  });

  it('moves a note into a list and back out, without touching the sort mode', () => {
    const into = drop(abc, { kind: 'move-note', id: 'a', listId: 'work' }, 'updated');
    expect(into.data.notes.find((n) => n.id === 'a')?.groupId).toBe('work');
    expect(into.setSortMode).not.toHaveBeenCalled();
    const out = drop([note('a', 0, { groupId: 'work' })], { kind: 'move-note', id: 'a', listId: undefined });
    expect(out.data.notes[0]?.groupId).toBeUndefined();
  });

  it('refuses to reorder across lists or pin states, and ignores a note that is gone', () => {
    const mixed = [note('a', 0), note('b', 1, { groupId: 'work' }), note('c', 2, { pinned: true })];
    for (const targetId of ['b', 'c', 'gone']) {
      const { update } = drop(mixed, { kind: 'reorder-note', id: 'a', targetId, placement: 'after' });
      expect(update, targetId).not.toHaveBeenCalled();
    }
  });
});
