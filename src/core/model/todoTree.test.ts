import { describe, expect, it } from 'vitest';
import { normalizeData, subtaskRefusal, todoProgress, todoSubtasksBeside, todoTree, type TodoItem } from './index';

const t = '2026-12-27T08:00:00.000Z';
const task = (id: string, over: Partial<TodoItem> = {}): TodoItem => ({
  id, groupId: 'g', title: id, status: 'todo', done: false, createdAt: t, updatedAt: t, ...over,
});
const parents = (items: TodoItem[]) => Object.fromEntries(todoTree(items).parentOf);

describe('todoTree', () => {
  it('groups sub-tasks under their parent in list order', () => {
    const items = [task('b', { parentId: 'p', sortOrder: 20 }), task('p'), task('a', { parentId: 'p', sortOrder: 10 })];
    expect(todoTree(items).childrenOf.get('p')!.map((x) => x.id)).toEqual(['a', 'b']);
  });

  it.each([
    ['missing parent', [task('a', { parentId: 'nope' })]],
    ['itself', [task('a', { parentId: 'a' })]],
    ['a cycle', [task('a', { parentId: 'b' }), task('b', { parentId: 'a' })]],
    ['a parent in another list', [task('p', { groupId: 'other' }), task('a', { parentId: 'p' })]],
  ])('reads %s as ordinary tasks', (_name, items) => {
    expect(parents(items)).toEqual({});
  });

  it('keeps one level: in a chain only the task right under the top counts', () => {
    expect(parents([task('c'), task('b', { parentId: 'c' }), task('a', { parentId: 'b' })])).toEqual({ b: 'c' });
  });

  it('every task is either ordinary or a sub-task of one that is there, whatever the parents say', () => {
    const ids = ['a', 'b', 'c', 'd', 'x'];
    for (const pa of ids) for (const pb of ids) for (const pc of ids) for (const pd of ids) {
      const items = [task('a', { parentId: pa }), task('b', { parentId: pb }), task('c', { parentId: pc }), task('d', { parentId: pd })];
      const { parentOf, childrenOf } = todoTree(items);
      const shown = items.filter((i) => !parentOf.has(i.id)).flatMap((i) => [i.id, ...(childrenOf.get(i.id) ?? []).map((c) => c.id)]);
      expect(shown.sort()).toEqual(['a', 'b', 'c', 'd']);
    }
  });

  it('counts only the sub-tasks on the same side of the archive as the parent', () => {
    const items = [task('p'), task('a', { parentId: 'p' }), task('b', { parentId: 'p', archived: true })];
    expect(todoSubtasksBeside(items, items[0]!).map((x) => x.id)).toEqual(['a']);
    expect(todoSubtasksBeside(items, { id: 'p', archived: true }).map((x) => x.id)).toEqual(['b']);
  });

  it('progress leaves cancelled ones out and finds the next due date of the open ones', () => {
    expect(
      todoProgress([
        task('a', { status: 'done', done: true, dueAt: '2026-12-01T10:00:00.000Z' }),
        task('b', { dueAt: '2026-12-30T10:00:00.000Z' }),
        task('c', { status: 'in_progress', dueAt: '2026-12-29T10:00:00.000Z' }),
        task('d', { status: 'cancelled', dueAt: '2026-12-02T10:00:00.000Z' }),
        task('e', { dueAt: 'not a date' }),
      ]),
    ).toEqual({ done: 1, total: 4, open: 3, nextDueAt: '2026-12-29T10:00:00.000Z' });
    expect(todoProgress([])).toEqual({ done: 0, total: 0, open: 0 });
  });

  it('says why a task cannot go under another', () => {
    const items = [task('p'), task('a', { parentId: 'p' }), task('x'), task('far', { groupId: 'o' }), task('old', { archived: true })];
    expect(subtaskRefusal(items, 'x', 'p')).toBeNull();
    expect(subtaskRefusal(items, 'x', 'x')).toBe('self');
    expect(subtaskRefusal(items, 'x', 'nope')).toBe('missing');
    expect(subtaskRefusal(items, 'x', 'far')).toBeNull();
    expect(subtaskRefusal(items, 'x', 'a')).toBe('parent_is_subtask');
    expect(subtaskRefusal(items, 'p', 'x')).toBe('has_subtasks');
    expect(subtaskRefusal(items, 'x', 'old')).toBe('archived');
  });

  it('survives load, and a value that is no id is dropped', () => {
    const load = (parentId: unknown) =>
      normalizeData({ version: 3, todoGroups: [{ id: 'g', name: 'G', sortOrder: 0, createdAt: t }], todoItems: [task('p'), { ...task('a'), parentId }] });
    expect(load('p').todoItems.find((x) => x.id === 'a')!.parentId).toBe('p');
    expect(load('gone').todoItems.find((x) => x.id === 'a')!.parentId).toBe('gone');
    for (const bad of [7, '', null, { a: 1 }]) expect(load(bad).todoItems.find((x) => x.id === 'a')!.parentId).toBeUndefined();
  });
});
