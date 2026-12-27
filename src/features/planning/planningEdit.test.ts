import { describe, expect, it } from 'vitest';
import { emptyData, todoTree, type AppData, type TodoItem } from '../../core/model';
import { applyPlanningEdit } from './planningEdit';

const T = '2026-01-01T08:00:00.000Z';
const task = (id: string, over: Partial<TodoItem> = {}): TodoItem => ({
  id, groupId: 'work', title: id, status: 'todo', done: false, planInHub: true, createdAt: T, updatedAt: T, ...over,
});
const data = (): AppData => ({
  ...emptyData(),
  todoGroups: [{ id: 'work', name: 'Work', sortOrder: 0, createdAt: T }, { id: 'home', name: 'Home', sortOrder: 1, createdAt: T }],
  todoItems: [task('p'), task('a', { parentId: 'p' }), task('b', { parentId: 'p' }), task('x')],
});
const get = (d: AppData, id: string) => d.todoItems.find((t) => t.id === id)!;

describe('saving the Planning edit dialog', () => {
  it('another list for a parent takes its sub-tasks along', () => {
    const d = applyPlanningEdit(data(), 'p', { title: 'New', groupId: 'home' }, false);
    for (const id of ['p', 'a', 'b']) expect(get(d, id).groupId).toBe('home');
    expect(todoTree(d.todoItems).childrenOf.get('p')).toHaveLength(2);
    expect(get(d, 'p').title).toBe('New');
    expect(get(d, 'x').groupId).toBe('work');
  });

  it('another list for a sub-task alone makes it a separate task', () => {
    const d = applyPlanningEdit(data(), 'a', { groupId: 'home' }, false);
    expect(get(d, 'a')).toMatchObject({ groupId: 'home', parentId: undefined });
    expect(get(d, 'b')).toMatchObject({ groupId: 'work', parentId: 'p' });
  });

  it('list and status together: the open sub-tasks close with the parent only when asked for', () => {
    const all = applyPlanningEdit(data(), 'p', { groupId: 'home', status: 'done' }, true);
    for (const id of ['p', 'a', 'b']) expect(get(all, id)).toMatchObject({ groupId: 'home', status: 'done', planInHub: false });
    const one = applyPlanningEdit(data(), 'p', { status: 'done' }, false);
    expect(get(one, 'p')).toMatchObject({ status: 'done', planInHub: false });
    expect(get(one, 'a')).toMatchObject({ status: 'todo', planInHub: true });
  });
});
