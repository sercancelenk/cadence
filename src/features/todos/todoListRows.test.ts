import { describe, expect, it } from 'vitest';
import type { TodoItem } from '../../model';
import { matchesStatusFilter, type StatusFilter } from './todoPreferences';
import { todoMatchesSearchQuery } from './sortTodoItemsByGroup';
import { buildTodoRows, groupedListOrder, unitIdHolding, type TodoRowsInput, type TodoRowUnit } from './todoListRows';

const TS = '2026-01-01T00:00:00.000Z';
const task = (id: string, over: Partial<TodoItem> = {}): TodoItem => ({
  id,
  groupId: 'g1',
  title: id,
  status: 'todo',
  done: false,
  sortOrder: 0,
  createdAt: TS,
  updatedAt: TS,
  ...over,
});

/** p has a, b (b done); q is plain. */
const base = () => [
  task('p', { sortOrder: 0, title: 'Payment screen' }),
  task('a', { sortOrder: 10, parentId: 'p', title: 'Card form' }),
  task('b', { sortOrder: 20, parentId: 'p', title: 'Error messages', status: 'done', done: true }),
  task('q', { sortOrder: 30, title: 'Release notes' }),
];

function rows(items: TodoItem[], over: Partial<TodoRowsInput> & { q?: string; status?: StatusFilter } = {}) {
  const { q = '', status = 'all', ...rest } = over;
  const list = rest.list ?? items.filter((t) => t.archived !== true && t.groupId === 'g1');
  const built = buildTodoRows({
    list,
    allItems: items,
    matches: (t) => todoMatchesSearchQuery(t, q) && matchesStatusFilter(t.status, status),
    hideDone: false,
    filtering: q.trim() !== '' || status !== 'all',
    closedParents: new Set(),
    sortMode: 'manual',
    ...rest,
  });
  return [...built.active, ...built.closed];
}

/** Every task on screen: top-level rows and the sub-tasks shown under them. */
const shown = (units: TodoRowUnit[]) => units.flatMap((u) => [u.item.id, ...u.children.map((c) => c.id)]);
const unit = (units: TodoRowUnit[], id: string) => units.find((u) => u.item.id === id);

describe('buildTodoRows: sub-tasks under their parent', () => {
  it('nests the sub-tasks, open ones first, with the parent progress, and shows every task once', () => {
    const units = rows(base());
    expect(units.map((u) => u.item.id)).toEqual(['p', 'q']);
    expect(unit(units, 'p')!.children.map((c) => c.id)).toEqual(['a', 'b']);
    expect(unit(units, 'p')!.progress).toMatchObject({ done: 1, total: 2, open: 1 });
    expect(shown(units).sort()).toEqual(['a', 'b', 'p', 'q']);
  });

  it('a closed group shows no sub-task rows but keeps its progress', () => {
    const units = rows(base(), { closedParents: new Set(['p']) });
    expect(unit(units, 'p')!.open).toBe(false);
    expect(unit(units, 'p')!.children).toEqual([]);
    expect(unit(units, 'p')!.progress?.total).toBe(2);
  });
});

describe('THE RULE: no task is hidden because of its parent', () => {
  it('status filter: a matching sub-task of a parent that does not match is its own row, tagged', () => {
    const items = base().map((t) => (t.id === 'p' ? { ...t, status: 'in_progress' as const } : t));
    const units = rows(items, { status: 'todo' });
    expect(shown(units)).toEqual(['a', 'q']);
    expect(unit(units, 'a')!.parent?.id).toBe('p');
  });

  it('hide done: the open sub-task of a done parent stays, as its own row', () => {
    const items = base().map((t) => (t.id === 'p' ? { ...t, status: 'done' as const, done: true } : t));
    const units = rows(items, { hideDone: true });
    expect(shown(units)).toEqual(['a', 'q']);
    expect(unit(units, 'a')!.parent?.title).toBe('Payment screen');
  });

  it('without hide done, a closed parent with an open sub-task keeps it visible under it', () => {
    const items = base().map((t) => (t.id === 'p' ? { ...t, status: 'done' as const, done: true } : t));
    const units = rows(items);
    expect(units.map((u) => u.item.id)).toEqual(['q', 'p']);
    expect(unit(units, 'p')!.children.map((c) => c.id)).toEqual(['a', 'b']);
  });

  it('search: a sub-task that matches when its parent does not is its own row', () => {
    const units = rows(base(), { q: 'card' });
    expect(shown(units)).toEqual(['a']);
    expect(unit(units, 'a')!.parent?.id).toBe('p');
  });

  it('search matching both opens a closed group, without changing the stored state', () => {
    const closedParents = new Set(['p']);
    const items = base().map((t) => (t.id === 'a' ? { ...t, title: 'Payment card form' } : t));
    const units = rows(items, { q: 'payment', closedParents });
    expect(unit(units, 'p')!.open).toBe(true);
    expect(unit(units, 'p')!.children.map((c) => c.id)).toEqual(['a']);
    expect(closedParents.has('p')).toBe(true);
  });

  it('a status filter that matches a sub-task opens its closed group', () => {
    const units = rows(base(), { status: 'open', closedParents: new Set(['p']) });
    expect(unit(units, 'p')!.children.map((c) => c.id)).toEqual(['a']);
  });

  it('a focus link to a sub-task opens its closed group, and the holding row is the parent', () => {
    const units = rows(base(), { closedParents: new Set(['p']), focusedId: 'a' });
    expect(unit(units, 'p')!.children.map((c) => c.id)).toContain('a');
    expect(unitIdHolding(units, 'a')).toBe('p');
    expect(unitIdHolding(units, 'q')).toBe('q');
  });

  it('archived view: an archived sub-task of an active parent is its own row, tagged', () => {
    const items = base().map((t) => (t.id === 'a' ? { ...t, archived: true } : t));
    const list = items.filter((t) => t.archived === true);
    const units = rows(items, { list });
    expect(shown(units)).toEqual(['a']);
    expect(unit(units, 'a')!.parent?.id).toBe('p');
  });

  it('an active sub-task of an archived parent is its own row in the active view', () => {
    const items = base().map((t) => (t.id === 'p' ? { ...t, archived: true } : t));
    const units = rows(items);
    expect(shown(units).sort()).toEqual(['a', 'b', 'q']);
    expect(unit(units, 'a')!.parent?.id).toBe('p');
  });

  it('other list: a sub-task whose parent was moved alone by an older version is its own row, tagged', () => {
    const items = base().map((t) => (t.id === 'p' ? { ...t, groupId: 'g2' } : t));
    const units = rows(items);
    expect(shown(units).sort()).toEqual(['a', 'b', 'q']);
    expect(unit(units, 'a')!.parent?.title).toBe('Payment screen');
  });

  it('missing parent: an ordinary row without a tag', () => {
    const items = base().filter((t) => t.id !== 'p');
    const units = rows(items);
    expect(shown(units).sort()).toEqual(['a', 'b', 'q']);
    expect(unit(units, 'a')!.parent).toBeUndefined();
  });

  it('a self or chained parent never hides a task', () => {
    const items = [
      task('x', { parentId: 'x' }),
      task('y', { parentId: 'z', sortOrder: 1 }),
      task('z', { parentId: 'y', sortOrder: 2 }),
    ];
    expect(shown(rows(items)).sort()).toEqual(['x', 'y', 'z']);
  });
});

describe('sorting with groups', () => {
  it('by due date a parent ranks by the earliest of its own and its open sub-tasks dates', () => {
    const items = [
      task('p', { dueAt: '2026-03-01T10:00:00.000Z' }),
      task('a', { parentId: 'p', dueAt: '2026-01-05T10:00:00.000Z', sortOrder: 1 }),
      task('q', { dueAt: '2026-02-01T10:00:00.000Z', sortOrder: 2 }),
    ];
    const units = rows(items, { sortMode: 'due', list: items });
    expect(units.map((u) => u.item.id)).toEqual(['p', 'q']);
    expect(unit(units, 'p')!.progress?.nextDueAt).toBe('2026-01-05T10:00:00.000Z');
  });

  it('a done sub-task date does not lift its parent', () => {
    const items = [
      task('p', { dueAt: '2026-03-01T10:00:00.000Z' }),
      task('a', { parentId: 'p', dueAt: '2026-01-05T10:00:00.000Z', status: 'done', done: true, sortOrder: 1 }),
      task('q', { dueAt: '2026-02-01T10:00:00.000Z', sortOrder: 2 }),
    ];
    expect(rows(items, { sortMode: 'due', list: items }).map((u) => u.item.id)).toEqual(['q', 'p']);
  });
});

it('groupedListOrder puts each sub-task right after its parent, whatever the stored order', () => {
  const items = [task('a', { parentId: 'p', sortOrder: 0 }), task('q', { sortOrder: 1 }), task('p', { sortOrder: 2 })];
  expect(groupedListOrder(items, items).map((t) => t.id)).toEqual(['q', 'p', 'a']);
});
