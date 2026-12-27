import { describe, expect, it } from 'vitest';
import {
  addSubTodoItem, clearCompletedInGroup, removeTodoGroup, removeTodoItem, removeTodoItems, reorderTodoItem, restoreTodoItems,
  restoreTodoPlaces, setTodoParent, setTodoStatusWithSubtasks, todoPlaces, updateTodoItem, updateTodoWithSubtasks,
} from './index';
import { emptyData, todoTree, type AppData, type TodoItem } from '../model';

const t = '2026-01-01T08:00:00.000Z';
const task = (id: string, over: Partial<TodoItem> = {}): TodoItem => ({
  id, groupId: 'work', title: id, status: 'todo', done: false, createdAt: t, updatedAt: t, ...over,
});
const base = (todoItems: TodoItem[], over: Partial<AppData> = {}): AppData => ({
  ...emptyData(),
  todoGroups: [{ id: 'work', name: 'Work', sortOrder: 0, createdAt: t }, { id: 'home', name: 'Home', sortOrder: 1, createdAt: t }],
  todoItems,
  ...over,
});
const family = (over: Partial<AppData> = {}) =>
  base([task('p', { sortOrder: 0 }), task('a', { parentId: 'p', sortOrder: 1 }), task('b', { parentId: 'p', sortOrder: 2 }), task('x', { sortOrder: 3 })], over);
const get = (d: AppData, id: string) => d.todoItems.find((x) => x.id === id)!;
const order = (d: AppData, groupId = 'work') =>
  d.todoItems.filter((x) => x.groupId === groupId).sort((m, n) => (m.sortOrder ?? 0) - (n.sortOrder ?? 0)).map((x) => x.id);
const parentOf = (d: AppData, id: string) => todoTree(d.todoItems).parentOf.get(id);

describe('sub-task actions', () => {
  it('adds a sub-task last under its parent, in the parent list, right after its siblings', () => {
    const d = addSubTodoItem(family(), 'p', 'new', '  Write it ', { priority: 'high' });
    expect(get(d, 'new')).toMatchObject({ title: 'Write it', priority: 'high', groupId: 'work', parentId: 'p' });
    expect(order(d)).toEqual(['p', 'a', 'b', 'new', 'x']);
    // Placing it moves nothing else in time.
    expect(get(d, 'x').updatedAt).toBe(t);
  });

  it('adds hundreds in order', () => {
    let d = base([task('p'), task('x', { sortOrder: 1 })]);
    for (let i = 0; i < 200; i += 1) d = addSubTodoItem(d, 'p', `s${i}`, `s${i}`);
    expect(order(d)).toEqual(['p', ...Array.from({ length: 200 }, (_, i) => `s${i}`), 'x']);
  });

  it('adds nothing under a sub-task, an archived task, a missing one, or with an id that exists', () => {
    const d = family();
    expect(addSubTodoItem(d, 'a', 'n', 'n')).toBe(d);
    expect(addSubTodoItem(d, 'gone', 'n', 'n')).toBe(d);
    expect(addSubTodoItem(d, 'p', 'x', 'n')).toBe(d);
    const archived = updateTodoItem(d, 'x', { archived: true });
    expect(addSubTodoItem(archived, 'x', 'n', 'n')).toBe(archived);
  });

  it('moves a task under a parent and out again', () => {
    const inside = setTodoParent(family(), 'x', 'p');
    expect(parentOf(inside, 'x')).toBe('p');
    expect(order(inside)).toEqual(['p', 'a', 'b', 'x']);
    const out = setTodoParent(inside, 'a', null);
    expect(parentOf(out, 'a')).toBeUndefined();
    expect(order(out)).toEqual(['p', 'b', 'x', 'a']);
    expect(out.todoItems).toHaveLength(4);
  });

  it('changes nothing when a move is not possible', () => {
    const d = family();
    for (const [id, parent] of [['p', 'x'], ['x', 'a'], ['x', 'x'], ['x', 'gone'], ['gone', 'p'], ['a', 'p']] as const) expect(setTodoParent(d, id, parent)).toBe(d);
    expect(setTodoParent(d, 'x', null)).toBe(d);
  });

  it('a task from another list moves to the parent list, and the move can be taken back', () => {
    const d = base([...family().todoItems, task('far', { groupId: 'home', sortOrder: 5 })]);
    const before = todoPlaces(d.todoItems, ['far']);
    const inside = setTodoParent(d, 'far', 'p');
    expect(get(inside, 'far')).toMatchObject({ groupId: 'work', parentId: 'p' });
    expect(order(inside)).toEqual(['p', 'a', 'b', 'far', 'x']);
    const after = todoPlaces(inside.todoItems, ['far']);
    const back = restoreTodoPlaces(inside, before, after);
    expect(get(back, 'far')).toMatchObject({ groupId: 'home', sortOrder: 5 });
    expect(get(back, 'far').parentId).toBeUndefined();
    // Moved again since, or its old list gone: left alone.
    const again = setTodoParent(inside, 'far', null);
    expect(restoreTodoPlaces(again, before, after)).toBe(again);
    const noHome = removeTodoGroup(inside, 'home');
    expect(restoreTodoPlaces(noHome, before, after)).toBe(noHome);
  });

  it('a move within a list, taken back, puts the task exactly where it was', () => {
    // Moving renumbers the list, so the old number alone would land one place off.
    const d = base(['p', 'b', 'c', 'x', 'e'].map((id, i) => task(id, { sortOrder: i * 10 })).reverse());
    for (const id of ['b', 'x', 'e']) {
      const before = todoPlaces(d.todoItems, [id]);
      const inside = setTodoParent(d, id, 'p');
      expect(order(inside).slice(0, 2)).toEqual(['p', id]);
      expect(order(restoreTodoPlaces(inside, before, todoPlaces(inside.todoItems, [id])))).toEqual(['p', 'b', 'c', 'x', 'e']);
    }
    // Several at once, and a neighbour that is gone meanwhile.
    const many = ['c', 'x'];
    const inside = many.reduce((n, id) => setTodoParent(n, id, 'p'), d);
    const after = todoPlaces(inside.todoItems, many);
    expect(order(restoreTodoPlaces(inside, todoPlaces(d.todoItems, many), after))).toEqual(['p', 'b', 'c', 'x', 'e']);
    const back = restoreTodoPlaces(removeTodoItem(inside, 'b'), todoPlaces(d.todoItems, many), after);
    expect(order(back).sort()).toEqual(['c', 'e', 'p', 'x']);
    expect(back.todoItems.every((t) => t.parentId === undefined)).toBe(true);
  });

  it('a chain or a loop in the data survives every change of other tasks', () => {
    const d = base([task('c'), task('b', { parentId: 'c' }), task('a', { parentId: 'b' }), task('l1', { parentId: 'l2' }), task('l2', { parentId: 'l1' }), task('x', { sortOrder: 9 })]);
    for (const next of [reorderTodoItem(d, 'x', 'work', 'c'), updateTodoWithSubtasks(d, 'x', { title: 'y' }), setTodoParent(d, 'x', 'c'), addSubTodoItem(d, 'c', 'n', 'n')]) {
      for (const id of ['a', 'b', 'l1', 'l2']) expect(get(next, id).parentId).toBe(get(d, id).parentId);
      expect(next.todoItems.length).toBeGreaterThanOrEqual(6);
    }
  });

  it('a parent takes its sub-tasks to another list, by hand and by drag, archived ones too', () => {
    const d = updateTodoItem(family(), 'b', { archived: true });
    for (const moved of [updateTodoWithSubtasks(d, 'p', { groupId: 'home' }), reorderTodoItem(d, 'p', 'home', null)]) {
      expect(['p', 'a', 'b'].map((id) => get(moved, id).groupId)).toEqual(['home', 'home', 'home']);
      expect([parentOf(moved, 'a'), parentOf(moved, 'b')]).toEqual(['p', 'p']);
      expect(get(moved, 'x').groupId).toBe('work');
    }
  });

  it('a sub-task that goes to another list alone leaves its parent', () => {
    for (const moved of [updateTodoWithSubtasks(family(), 'a', { groupId: 'home' }), reorderTodoItem(family(), 'a', 'home', null)]) {
      expect(get(moved, 'a')).toMatchObject({ groupId: 'home' });
      expect(get(moved, 'a').parentId).toBeUndefined();
      expect(parentOf(moved, 'b')).toBe('p');
    }
  });

  it('reordering keeps every sub-task right after its parent', () => {
    expect(order(reorderTodoItem(family(), 'x', 'work', 'p'))).toEqual(['x', 'p', 'a', 'b']);
    expect(order(reorderTodoItem(family(), 'p', 'work', null))).toEqual(['x', 'p', 'a', 'b']);
    // Dropped between the sub-tasks of another: after that whole group.
    expect(order(reorderTodoItem(family(), 'x', 'work', 'b'))).toEqual(['p', 'a', 'b', 'x']);
    expect(order(reorderTodoItem(family(), 'b', 'work', 'a'))).toEqual(['p', 'b', 'a', 'x']);
  });

  it('archives the parent with its sub-tasks and restores exactly those', () => {
    const early = { ...family(), todoItems: family().todoItems.map((x) => (x.id === 'b' ? { ...x, archived: true, archivedAt: '2026-01-02T00:00:00.000Z' } : x)) };
    const gone = updateTodoWithSubtasks(early, 'p', { archived: true });
    expect(['p', 'a', 'b'].map((id) => get(gone, id).archived)).toEqual([true, true, true]);
    expect(get(gone, 'a').archivedAt).toBe(get(gone, 'p').archivedAt);
    const back = updateTodoWithSubtasks(gone, 'p', { archived: false });
    expect(['p', 'a', 'b'].map((id) => get(back, id).archived)).toEqual([undefined, undefined, true]);
    expect(get(back, 'b').archivedAt).toBe('2026-01-02T00:00:00.000Z');
  });

  it('archiving or restoring a sub-task leaves the parent alone', () => {
    const d = updateTodoWithSubtasks(family(), 'a', { archived: true });
    expect([get(d, 'a').archived, get(d, 'p').archived, get(d, 'b').archived]).toEqual([true, undefined, undefined]);
    expect(get(updateTodoWithSubtasks(d, 'a', { archived: false }), 'a').parentId).toBe('p');
  });

  it('finishes the open sub-tasks with the parent and leaves the closed ones as they were', () => {
    const d = updateTodoItem(family(), 'b', { status: 'cancelled' });
    const done = setTodoStatusWithSubtasks(d, 'p', 'done');
    expect(['p', 'a', 'b', 'x'].map((id) => get(done, id).status)).toEqual(['done', 'done', 'cancelled', 'todo']);
  });

  it('a plain change of one task touches no other', () => {
    const d = updateTodoItem(family(), 'p', { archived: true, status: 'done' });
    expect([get(d, 'a').archived, get(d, 'a').status]).toEqual([undefined, 'todo']);
  });

  it('deleting the parent alone keeps the sub-tasks as ordinary tasks', () => {
    for (const d of [removeTodoItem(family(), 'p'), removeTodoItems(family(), ['p']).data]) {
      expect(d.todoItems.map((x) => x.id)).toEqual(['a', 'b', 'x']);
      expect(parentOf(d, 'a')).toBeUndefined();
    }
  });

  it('deletes exactly the named tasks and puts them back as they were', () => {
    const note = { id: 'n', title: 'N', body: '', createdAt: t, updatedAt: t } as AppData['notes'][number];
    const before = family({
      notes: [note],
      noteTodoLinks: [{ id: 'l', noteId: 'n', todoId: 'a', createdAt: t }] as AppData['noteTodoLinks'],
      notifiedReminderIds: ['a\u00012026-01-01T00:00:00.000Z', 'x'],
    });
    const { data, removed } = removeTodoItems(before, ['p', 'a', 'b']);
    expect(data.todoItems.map((x) => x.id)).toEqual(['x']);
    expect(data.noteTodoLinks).toEqual([]);
    expect(data.notifiedReminderIds).toEqual(['x']);
    const back = restoreTodoItems(data, removed);
    expect(order(back)).toEqual(['p', 'a', 'b', 'x']);
    for (const id of ['p', 'a', 'b']) expect(get(back, id)).toBe(get(before, id));
    expect(back.noteTodoLinks).toEqual(before.noteTodoLinks);
    expect([...back.notifiedReminderIds].sort()).toEqual([...before.notifiedReminderIds].sort());
    // A second undo adds nothing twice.
    expect(restoreTodoItems(back, removed)).toBe(back);
  });

  it('a sub-task added while the question was open is not deleted', () => {
    const asked = ['p', 'a', 'b'];
    const d = removeTodoItems(addSubTodoItem(family(), 'p', 'late', 'late'), asked).data;
    expect(d.todoItems.map((x) => x.id).sort()).toEqual(['late', 'x']);
  });

  it('undo after the list is gone puts the tasks into the first list', () => {
    const { data, removed } = removeTodoItems(family(), ['p', 'a']);
    const back = restoreTodoItems(removeTodoGroup(data, 'work'), removed);
    expect([get(back, 'p').groupId, parentOf(back, 'a')]).toEqual(['home', 'p']);
  });

  it('undo never puts tasks into an archived list while another is in use', () => {
    const d = base([task('p', { groupId: 'gone' })], {
      todoGroups: [{ id: 'old', name: 'Old', sortOrder: 0, createdAt: t, archived: true }, { id: 'home', name: 'Home', sortOrder: 1, createdAt: t }],
    });
    const { data, removed } = removeTodoItems(d, ['p']);
    expect(get(restoreTodoItems(data, removed), 'p').groupId).toBe('home');
  });

  it('clear closed keeps a closed parent that still has an open sub-task', () => {
    const closed = (id: string) => task(id, { status: 'done', done: true });
    const d = base([closed('p'), task('a', { parentId: 'p' }), { ...closed('b'), parentId: 'p' }, closed('q'), { ...closed('c'), parentId: 'q' }]);
    expect(clearCompletedInGroup(d, 'work').todoItems.map((x) => x.id)).toEqual(['p', 'a']);
  });

  it('deleting a list keeps the groups together in the other one', () => {
    const d = removeTodoGroup(family(), 'work');
    expect(d.todoItems).toHaveLength(4);
    expect([parentOf(d, 'a'), parentOf(d, 'b')]).toEqual(['p', 'p']);
  });

  it('the tasks of a deleted list stand together after those of the other one, in their old order', () => {
    // Both lists count from 0. The records themselves are in no particular order.
    const d = base([
      task('b', { parentId: 'p', sortOrder: 20 }), task('h3', { groupId: 'home', sortOrder: 20 }), task('p', { sortOrder: 0 }),
      task('h1', { groupId: 'home', sortOrder: 0 }), task('x', { sortOrder: 5 }), task('h2', { groupId: 'home', sortOrder: 10, parentId: 'h1' }),
      task('a', { parentId: 'p', sortOrder: 10, archived: true }), task('y'),
    ]);
    const was = order(d);
    const after = removeTodoGroup(d, 'work');
    expect(order(after, 'home')).toEqual(['h1', 'h2', 'h3', 'p', 'a', 'b', 'y', 'x']);
    expect(order(after, 'home').filter((id) => was.includes(id)).filter((id) => !['a', 'b'].includes(id))).toEqual(was.filter((id) => !['a', 'b'].includes(id)));
    // Only the list and the place change.
    for (const t of d.todoItems) expect({ ...get(after, t.id), groupId: t.groupId, sortOrder: t.sortOrder }).toEqual({ ...t, sortOrder: t.sortOrder });
  });

  it('the tasks of a deleted list go to one in use, not to an archived one', () => {
    const d = base([task('p')], {
      todoGroups: [
        { id: 'old', name: 'Old', sortOrder: 0, createdAt: t, archived: true },
        { id: 'work', name: 'Work', sortOrder: 1, createdAt: t },
        { id: 'home', name: 'Home', sortOrder: 2, createdAt: t },
      ],
    });
    expect(get(removeTodoGroup(d, 'work'), 'p').groupId).toBe('home');
    const onlyOld = { ...d, todoGroups: d.todoGroups.slice(0, 2) };
    expect(get(removeTodoGroup(onlyOld, 'work'), 'p').groupId).toBe('old');
  });
});
