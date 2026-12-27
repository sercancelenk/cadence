import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as core from '../../core/actions';
import { normalizeData, type AppData, type TodoItem } from '../../core/model';
import { useTodoSubtaskFlows } from './useTodoSubtaskFlows';

/** A small store over the real reducers, standing in for the provider. */
const store = vi.hoisted(() => ({ data: null as unknown as AppData }));
const toasts = vi.hoisted(() => ({ shown: [] as Array<{ title: string; action?: { label: string; onClick: () => void } }> }));

vi.mock('../../AppDataContext', () => {
  const update = (fn: (d: AppData) => AppData) => {
    store.data = fn(store.data);
    return true;
  };
  return {
    useAppDataActions: () => ({
      getLatestSnapshot: () => store.data,
      updateTodoItem: (id: string, patch: Parameters<typeof core.updateTodoWithSubtasks>[2]) =>
        update((d) => core.updateTodoWithSubtasks(d, id, patch)),
      toggleTodoItem: (id: string) => update((d) => core.toggleTodoItem(d, id)),
      removeTodoItem: (id: string) => update((d) => core.removeTodoItem(d, id)),
      reorderTodoItem: (id: string, g: string, before: string | null) => update((d) => core.reorderTodoItem(d, id, g, before)),
      setTodoStatusWithSubtasks: (id: string, s: TodoItem['status']) => update((d) => core.setTodoStatusWithSubtasks(d, id, s)),
      setTodoParent: (ids: readonly string[], parentId: string | null) => {
        const before = store.data;
        const moved: string[] = [];
        for (const id of ids) {
          const next = core.setTodoParent(store.data, id, parentId);
          if (next !== store.data) moved.push(id);
          store.data = next;
        }
        return moved.length ? { before: core.todoPlaces(before.todoItems, moved), after: core.todoPlaces(store.data.todoItems, moved) } : null;
      },
      restoreTodoPlaces: (move: { before: never[]; after: never[] }) => update((d) => core.restoreTodoPlaces(d, move.before, move.after)),
      removeTodoItems: (ids: readonly string[]) => {
        const r = core.removeTodoItems(store.data, ids);
        store.data = r.data;
        return r.removed.items.length ? r.removed : null;
      },
      restoreTodoItems: (removed: core.RemovedTodos) => update((d) => core.restoreTodoItems(d, removed)),
      addSubTodoItem: (parentId: string, title: string) => {
        const id = `new-${title}`;
        const next = core.addSubTodoItem(store.data, parentId, id, title);
        const added = next !== store.data;
        store.data = next;
        return added ? id : null;
      },
    }),
  };
});
vi.mock('../../components/ui/Toast', () => ({
  useToast: () => ({
    show: (t: { title: string; action?: { label: string; onClick: () => void } }) => {
      toasts.shown.push(t);
      return 'id';
    },
    showWarning: (title: string) => toasts.shown.push({ title }),
    showSuccess: (title: string) => toasts.shown.push({ title }),
  }),
}));

const TS = '2026-01-01T00:00:00.000Z';
const task = (id: string, sortOrder: number, over: Partial<TodoItem> = {}): TodoItem => ({
  id,
  groupId: 'g1',
  title: id.toUpperCase(),
  status: 'todo',
  done: false,
  sortOrder,
  createdAt: TS,
  updatedAt: TS,
  ...over,
});
const groups = [
  { id: 'g1', name: 'Work', sortOrder: 0, createdAt: TS },
  { id: 'g2', name: 'Home', sortOrder: 1, createdAt: TS },
];
const seed = (items: TodoItem[]) => normalizeData({ ...normalizeData(null), todoGroups: groups, todoItems: items });

let flows: ReturnType<typeof useTodoSubtaskFlows>['actions'];
function Harness() {
  const r = useTodoSubtaskFlows(groups);
  flows = r.actions;
  return <>{r.dialogs}</>;
}
const ids = () => store.data.todoItems.map((t) => t.id).sort();
const byId = (id: string) => store.data.todoItems.find((t) => t.id === id);
const lastToast = () => toasts.shown[toasts.shown.length - 1]!;

beforeEach(() => {
  toasts.shown = [];
  store.data = seed([
    task('p', 0),
    task('a', 10, { parentId: 'p' }),
    task('b', 20, { parentId: 'p', status: 'done', done: true }),
    task('c', 30, { parentId: 'p' }),
    task('q', 40),
    task('h', 0, { groupId: 'g2' }),
  ]);
});
afterEach(cleanup);

describe('deleting a parent', () => {
  it('asks in a dialog with Cancel focused, naming how many go and how many are open', () => {
    render(<Harness />);
    act(() => flows.remove('p'));
    expect(screen.getByRole('heading', { name: 'Delete “P”?' })).toBeTruthy();
    expect(screen.getByText(/It has 3 sub-tasks, 2 of them still open/)).toBeTruthy();
    expect(document.activeElement?.textContent).toBe('Cancel');
    expect(ids()).toContain('p');
  });

  it('Escape and Cancel delete nothing', () => {
    render(<Harness />);
    act(() => flows.remove('p'));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    act(() => flows.remove('p'));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(ids()).toEqual(['a', 'b', 'c', 'h', 'p', 'q']);
  });

  it('"Delete with N sub-tasks" deletes exactly the ids shown, and Undo puts them back', () => {
    render(<Harness />);
    act(() => flows.remove('p'));
    // A sub-task that arrives after the question was asked is not part of it.
    store.data = core.addSubTodoItem(store.data, 'p', 'late', 'Late');
    fireEvent.click(screen.getByRole('button', { name: 'Delete with 3 sub-tasks' }));
    expect(ids()).toEqual(['h', 'late', 'q']);
    expect(lastToast().title).toBe('Deleted “P” and 3 sub-tasks');
    act(() => lastToast().action!.onClick());
    expect(ids()).toEqual(['a', 'b', 'c', 'h', 'late', 'p', 'q']);
    expect(byId('a')!.parentId).toBe('p');
  });

  it('"Delete only this task" keeps the sub-tasks as tasks', () => {
    render(<Harness />);
    act(() => flows.remove('p'));
    fireEvent.click(screen.getByRole('button', { name: 'Delete only this task' }));
    expect(ids()).toEqual(['a', 'b', 'c', 'h', 'q']);
  });

  it('a task without sub-tasks is deleted at once (its row asked twice)', () => {
    render(<Harness />);
    act(() => flows.remove('q'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(ids()).not.toContain('q');
  });
});

describe('closing a parent with open sub-tasks', () => {
  it('"Finish those too" closes the open ones; "Only this one" only the parent', async () => {
    render(<Harness />);
    let pending: Promise<void> | undefined;
    act(() => {
      pending = Promise.resolve(flows.toggle('p'));
    });
    expect(screen.getByRole('heading', { name: 'Finish the sub-tasks too?' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Finish those too' }));
    await act(async () => pending);
    expect(['p', 'a', 'c'].map((id) => byId(id)!.status)).toEqual(['done', 'done', 'done']);

    store.data = seed([task('p', 0), task('a', 10, { parentId: 'p' })]);
    act(() => {
      pending = Promise.resolve(flows.patch('p', { status: 'cancelled' }));
    });
    expect(screen.getByRole('heading', { name: 'Cancel the sub-tasks too?' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Only this one' }));
    await act(async () => pending);
    expect(byId('p')!.status).toBe('cancelled');
    expect(byId('a')!.status).toBe('todo');
  });

  it('backing out changes nothing', async () => {
    render(<Harness />);
    let pending: Promise<void> | undefined;
    act(() => {
      pending = Promise.resolve(flows.toggle('p'));
    });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await act(async () => pending);
    expect(byId('p')!.status).toBe('todo');
  });
});

describe('moving tasks under a parent', () => {
  it('from another list says where it went, and Undo takes it back', () => {
    render(<Harness />);
    act(() => flows.setTodoParent(['h'], 'p'));
    expect(byId('h')).toMatchObject({ groupId: 'g1', parentId: 'p' });
    expect(lastToast().title).toBe('Moved to Work');
    act(() => lastToast().action!.onClick());
    expect(byId('h')).toMatchObject({ groupId: 'g2', parentId: undefined });
  });

  it('"Make it a separate task" and its Undo', () => {
    render(<Harness />);
    act(() => flows.setTodoParent(['a'], null));
    expect(byId('a')!.parentId).toBeUndefined();
    expect(lastToast().title).toBe('Made a separate task');
    act(() => lastToast().action!.onClick());
    expect(byId('a')!.parentId).toBe('p');
  });

  it('"Add existing tasks…" lists open tasks that may become sub-tasks, its own list first', () => {
    store.data = seed([...store.data.todoItems, task('x', 50, { status: 'done', done: true }), task('s', 60), task('s1', 70, { parentId: 's' })]);
    render(<Harness />);
    act(() => flows.openAddExisting('p'));
    const boxes = screen.getAllByRole('checkbox').map((b) => b.parentElement!.textContent);
    // Not: p itself, its sub-tasks, the done x, the parent s, the sub-task s1 of another parent... s1 may move.
    expect(boxes).toEqual(['Q', 'S1', 'H']);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Q' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'H' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add 2 tasks' }));
    expect(byId('q')!.parentId).toBe('p');
    expect(byId('h')).toMatchObject({ parentId: 'p', groupId: 'g1' });
  });

  it('"Move under…" is usable from the keyboard and offers other lists', () => {
    render(<Harness />);
    act(() => flows.openMoveUnder('q'));
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Search tasks' }));
    expect(screen.getAllByRole('button', { name: /^(P|H)$/ }).map((b) => b.textContent)).toEqual(['P', 'H']);
    fireEvent.click(screen.getByRole('button', { name: 'H' }));
    expect(byId('q')).toMatchObject({ parentId: 'h', groupId: 'g2' });
    expect(lastToast().title).toBe('Moved to Home');
  });
});

describe('archiving a parent', () => {
  it('takes its sub-tasks along with one stamp and Undo brings exactly those back', async () => {
    store.data = seed([...store.data.todoItems.filter((t) => t.id !== 'c'), task('c', 30, { parentId: 'p', archived: true, archivedAt: '2025-12-01T00:00:00.000Z' })]);
    render(<Harness />);
    await act(async () => flows.patch('p', { archived: true }));
    expect(['p', 'a', 'b'].map((id) => byId(id)!.archived)).toEqual([true, true, true]);
    expect(lastToast().title).toBe('Archived “P” and 2 sub-tasks');
    act(() => lastToast().action!.onClick());
    expect(['p', 'a', 'b'].map((id) => byId(id)!.archived === true)).toEqual([false, false, false]);
    // Archived before, on its own: it stays archived.
    expect(byId('c')!.archived).toBe(true);
  });
});
