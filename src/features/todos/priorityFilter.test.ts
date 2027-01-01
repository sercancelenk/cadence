import { describe, expect, it } from 'vitest';
import { NO_PRIORITY_FILTER, passesPriorityFilter, priorityForNewTask, togglePriority } from './priorityFilter';
import { todoPassesFilters } from './sortTodoItemsByGroup';
import type { TodoItem } from '../../model';

const task = (over: Partial<TodoItem> = {}): TodoItem => ({
  id: 't',
  groupId: 'g',
  title: 'Task',
  status: 'todo',
  done: false,
  sortOrder: 0,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...over,
});

describe('the priority filter', () => {
  it('none picked shows every task; several picked show any of them', () => {
    expect(passesPriorityFilter(task({ priority: 'low' }), NO_PRIORITY_FILTER)).toBe(true);
    expect(passesPriorityFilter(task({ priority: 'low' }), ['urgent', 'high'])).toBe(false);
    expect(passesPriorityFilter(task({ priority: 'high' }), ['urgent', 'high'])).toBe(true);
  });

  it('a task without a priority counts as Normal, as sorting ranks it', () => {
    expect(passesPriorityFilter(task(), ['normal'])).toBe(true);
    expect(passesPriorityFilter(task(), ['urgent'])).toBe(false);
  });

  it('keeps the order of the menu and empties to "none"', () => {
    expect(togglePriority(['low'], 'urgent', true)).toEqual(['urgent', 'low']);
    expect(togglePriority(['low'], 'low', false)).toBe(NO_PRIORITY_FILTER);
  });

  it('a new task gets a priority only when one is picked, and Normal needs none', () => {
    expect(priorityForNewTask(NO_PRIORITY_FILTER)).toEqual({});
    expect(priorityForNewTask(['high'])).toEqual({ priority: 'high' });
    expect(priorityForNewTask(['normal'])).toEqual({});
    expect(priorityForNewTask(['urgent', 'normal'])).toEqual({});
    expect(priorityForNewTask(['urgent', 'high'])).toBeNull();
  });

  it('works together with search, status and labels; a kept task passes only label and priority', () => {
    const t = task({ id: 'k', title: 'Call', priority: 'low', labelIds: ['x'] });
    const base = { query: '', status: 'all' as const };
    expect(todoPassesFilters(t, { ...base, priorities: ['urgent'] })).toBe(false);
    expect(todoPassesFilters(t, { ...base, priorities: ['urgent'], labels: { include: ['y'], match: 'all', exclude: [] }, kept: new Set(['k']) })).toBe(true);
    expect(todoPassesFilters(t, { ...base, query: 'zzz', priorities: ['low'], kept: new Set(['k']) })).toBe(false);
    expect(todoPassesFilters(t, { ...base, status: 'done', kept: new Set(['k']) })).toBe(false);
  });
});
