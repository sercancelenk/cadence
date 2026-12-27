import { describe, expect, it } from 'vitest';
import type { TodoItem } from '../../model';
import { todoDropAction } from './todoDrop';

const TS = '2026-01-01T00:00:00.000Z';
const task = (id: string, sortOrder: number, over: Partial<TodoItem> = {}): TodoItem => ({
  id,
  groupId: 'g1',
  title: id,
  status: 'todo',
  done: false,
  sortOrder,
  createdAt: TS,
  updatedAt: TS,
  ...over,
});
// p (a, b), q, r
const list = [
  task('p', 0),
  task('a', 10, { parentId: 'p' }),
  task('b', 20, { parentId: 'p' }),
  task('q', 30),
  task('r', 40),
];
const drop = (source: string, target: string, placement: 'before' | 'after' | 'into') =>
  todoDropAction(list, list, source, target, placement);

describe('todoDropAction', () => {
  it('the middle of a top-level row makes the task its sub-task', () => {
    expect(drop('r', 'q', 'into')).toEqual({ kind: 'parent', parentId: 'q' });
    expect(drop('r', 'p', 'into')).toEqual({ kind: 'parent', parentId: 'p' });
  });

  it('refuses to nest where it may not: a parent under anything, onto its own parent, onto a sub-task', () => {
    expect(drop('p', 'q', 'into')).toBeNull();
    expect(drop('a', 'p', 'into')).toBeNull();
    expect(drop('r', 'a', 'into')).toBeNull();
  });

  it('a sub-task dropped onto another parent moves under it', () => {
    expect(drop('a', 'q', 'into')).toEqual({ kind: 'parent', parentId: 'q' });
  });

  it('reorders sub-tasks among their siblings', () => {
    expect(drop('a', 'b', 'after')).toEqual({ kind: 'reorder', beforeId: 'q' });
    expect(drop('b', 'a', 'before')).toEqual({ kind: 'reorder', beforeId: 'a' });
    expect(drop('a', 'b', 'before')).toBeNull();
  });

  it('a sub-task dropped between top-level rows becomes separate there', () => {
    expect(drop('a', 'q', 'after')).toEqual({ kind: 'parent', parentId: null, beforeId: 'r' });
    expect(drop('b', 'p', 'before')).toEqual({ kind: 'parent', parentId: null, beforeId: 'p' });
  });

  it('below a parent means below its whole group', () => {
    expect(drop('r', 'p', 'after')).toEqual({ kind: 'reorder', beforeId: 'q' });
    // A parent moved goes with its group: below q means before r.
    expect(drop('p', 'q', 'after')).toEqual({ kind: 'reorder', beforeId: 'r' });
  });

  it('a plain task dropped beside a sub-task becomes its sibling', () => {
    expect(drop('r', 'a', 'after')).toEqual({ kind: 'parent', parentId: 'p', beforeId: 'b' });
  });

  it('a parent dropped beside a sub-task is refused (one level only)', () => {
    const two = [...list, task('s', 50), task('c', 60, { parentId: 's' })];
    expect(todoDropAction(two, two, 's', 'a', 'before')).toBeNull();
  });

  it('places in the whole list, also where a filter hides rows', () => {
    // q is not shown; the drop after p still lands before q, not at the end.
    expect(drop('r', 'p', 'after')).toEqual({ kind: 'reorder', beforeId: 'q' });
  });
});
