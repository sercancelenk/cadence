import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfirmProvider } from '../../components/ui/ConfirmProvider';
import type { TodoGroup, TodoItem } from '../../model';
import { TodoListSection, type TodoListSectionProps } from './TodoListSection';
import { TodoTaskRow } from './TodoTaskRow';

const datetime = vi.hoisted(() => ({ formatDateShortCalls: 0 }));
vi.mock('../../lib/datetime', async (orig) => {
  const actual = await orig<typeof import('../../lib/datetime')>();
  return {
    ...actual,
    formatDateShort: (...args: Parameters<typeof actual.formatDateShort>) => {
      datetime.formatDateShortCalls += 1;
      return actual.formatDateShort(...args);
    },
  };
});

const pickerSpy = vi.hoisted(() => ({ calls: 0 }));
vi.mock('./todoNoteLinks', async (orig) => {
  const actual = await orig<typeof import('./todoNoteLinks')>();
  return {
    ...actual,
    availableNoteOptions: (...args: Parameters<typeof actual.availableNoteOptions>) => {
      pickerSpy.calls += 1;
      return actual.availableNoteOptions(...args);
    },
  };
});

const TS = '2026-01-01T00:00:00.000Z';
const group: TodoGroup = { id: 'g1', name: 'Inbox', sortOrder: 0, createdAt: TS } as TodoGroup;
const todo = (i: number, over: Partial<TodoItem> = {}): TodoItem => ({
  id: `t${i}`,
  groupId: 'g1',
  title: `Task ${i}`,
  status: 'todo',
  done: false,
  sortOrder: i,
  createdAt: TS,
  updatedAt: TS,
  ...over,
});
const todos = (n: number) => Array.from({ length: n }, (_, i) => todo(i));

const noop = () => {};
function sectionProps(list: TodoItem[], over: Partial<TodoListSectionProps> = {}): TodoListSectionProps {
  return {
    group,
    sectionIndex: 0,
    list,
    searchQuery: '',
    statusFilter: 'all',
    hideDone: false,
    itemsViewMode: 'active',
    sortMode: 'manual',
    compact: false,
    aiEnabled: false,
    focusedTaskId: null,
    sectionOpenMap: {},
    onSectionOpenChange: noop,
    draft: { title: '', body: { body: '', bodyFormat: 'markdown', bodyPlainText: '' } } as never,
    onDraftChange: noop,
    addingOpen: false,
    onAddingOpenChange: noop,
    allGroupsSorted: [group],
    groupById: new Map([[group.id, group]]),
    noteTitleById: new Map([
      ['n1', 'Note one'],
      ['n2', 'Note two'],
    ]),
    noteOptions: [
      { id: 'n1', label: 'Note one' },
      { id: 'n2', label: 'Note two' },
    ],
    linksByTodo: new Map(),
    progressive: { initial: 10, step: 10 },
    attachmentUserId: 'u',
    totalGroupCount: 1,
    isGroupDragSrc: false,
    isGroupDropTgt: false,
    dragGroupId: null,
    onGroupDragStart: noop,
    onGroupDragEnd: noop,
    onGroupDropTarget: noop,
    dragItemId: null,
    dropItemTargetId: null,
    onItemDragStart: noop,
    onItemDragOver: noop,
    onItemDragEnd: noop,
    actions: {
      addTodoItem: noop,
      updateTodoItem: noop,
      toggleTodoItem: noop,
      removeTodoItem: noop,
      reorderTodoItem: noop,
      updateTodoGroup: noop,
      updateTodoGroupPriority: noop,
      moveTodoGroup: noop,
      removeTodoGroup: noop,
      clearCompletedInGroup: noop,
      markAllCompleteInGroup: noop,
      reorderTodoGroup: noop,
      onOpenSourceNote: noop,
      onLinkNote: noop,
      onUnlinkNote: noop,
      onAskAI: noop,
      onBreakDown: noop,
    },
    ...over,
  };
}

function ui(props: TodoListSectionProps) {
  return (
    <ConfirmProvider>
      <TodoListSection {...props} />
    </ConfirmProvider>
  );
}
const rowIds = (c: HTMLElement) =>
  Array.from(c.querySelectorAll<HTMLElement>('[data-todo-id]')).map((el) => el.dataset.todoId);

afterEach(cleanup);
beforeEach(() => {
  datetime.formatDateShortCalls = 0;
  pickerSpy.calls = 0;
});

describe('TodoListSection rendering cost', () => {
  it('re-renders only the changed row when one todo changes', () => {
    const list = todos(8);
    const props = sectionProps(list);
    const { rerender } = render(ui(props));
    datetime.formatDateShortCalls = 0;
    // One task is toggled: a new object for that task, same objects for the rest.
    const next = list.map((t) => (t.id === 't2' ? { ...t, status: 'done' as const, done: true } : t));
    rerender(ui({ ...props, list: next }));
    // formatDateShort runs once per rendered row.
    expect(datetime.formatDateShortCalls).toBe(1);
  });

  it('does not re-render rows when only unrelated section state changes', () => {
    const list = todos(8);
    const props = sectionProps(list);
    const { rerender } = render(ui(props));
    datetime.formatDateShortCalls = 0;
    rerender(ui({ ...props, addingOpen: false, actions: { ...props.actions } }));
    expect(datetime.formatDateShortCalls).toBe(0);
  });

  it('builds link picker options only for a row whose picker is open', () => {
    render(ui(sectionProps(todos(5))));
    expect(pickerSpy.calls).toBe(0);
    fireEvent.click(screen.getAllByRole('button', { name: 'Link note' })[0]!);
    expect(pickerSpy.calls).toBeGreaterThan(0);
    const afterOpen = pickerSpy.calls;
    expect(afterOpen).toBeLessThanOrEqual(2); // one row, StrictMode-free render
  });
});

describe('TodoListSection progressive mounting', () => {
  it('mounts an initial slice but counts the full list', () => {
    const { container } = render(ui(sectionProps(todos(100))));
    expect(rowIds(container)).toHaveLength(10);
    expect(container.querySelector('.todos-section__counts')?.textContent).toContain('100 / 100');
    expect(screen.getByRole('button', { name: /Show 10 more tasks/ })).toBeTruthy();
  });

  it('searches the full list, not the mounted slice', () => {
    const { container } = render(ui(sectionProps(todos(100), { searchQuery: 'Task 87' })));
    expect(rowIds(container)).toEqual(['t87']);
  });

  it('applies the status filter and hide-done to the full list', () => {
    const list = todos(100).map((t, i) => (i >= 60 ? { ...t, status: 'done' as const, done: true } : t));
    const { container, rerender } = render(ui(sectionProps(list, { statusFilter: 'done' })));
    expect(rowIds(container)).toHaveLength(10);
    expect(container.querySelector('.todos-section__counts')?.textContent).toContain('60 / 100');
    rerender(ui(sectionProps(list.slice(60), { hideDone: true })));
    expect(container.textContent).toContain('40 closed tasks hidden.');
  });

  it('loads more rows with the button and moves focus to the first new row', () => {
    const { container } = render(ui(sectionProps(todos(100))));
    fireEvent.click(screen.getByRole('button', { name: /Show 10 more tasks/ }));
    expect(rowIds(container)).toHaveLength(20);
    expect(document.activeElement).toBe(
      container.querySelector('[data-todo-id="t10"] .todos-row__check'),
    );
  });

  it('mounts a focused / deep-linked task that is beyond the slice', () => {
    const { container } = render(ui(sectionProps(todos(100), { focusedTaskId: 't85' })));
    expect(container.querySelector('[data-todo-id="t85"]')).not.toBeNull();
  });

  it('never unmounts a mounted row, and keeps its unsaved draft', () => {
    const list = todos(100);
    const props = sectionProps(list);
    const { container, rerender } = render(ui(props));
    const row = container.querySelector<HTMLElement>('[data-todo-id="t3"]')!;
    // Start editing t3 and type a draft.
    fireEvent.doubleClick(screen.getByText('Task 3'));
    const input = row.querySelector<HTMLInputElement>('.todos-row__title-input')!;
    fireEvent.change(input, { target: { value: 'My unsaved draft' } });
    // t3 is completed elsewhere and moves behind every open task, far past the slice.
    const next = list.map((t) => (t.id === 't3' ? { ...t, status: 'done' as const, done: true } : t));
    rerender(ui({ ...props, list: next }));
    expect(container.querySelector<HTMLElement>('[data-todo-id="t3"]')).toBe(row);
    expect(
      container.querySelector<HTMLInputElement>('[data-todo-id="t3"] .todos-row__title-input')?.value,
    ).toBe('My unsaved draft');
  });
});

describe('TodoListSection scroll sentinel', () => {
  type IoCallback = (entries: Array<{ isIntersecting: boolean }>) => void;
  const observers: Array<{ cb: IoCallback; disconnected: boolean }> = [];

  beforeEach(() => {
    observers.length = 0;
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        private readonly rec: { cb: IoCallback; disconnected: boolean };
        constructor(cb: IoCallback) {
          this.rec = { cb, disconnected: false };
          observers.push(this.rec);
        }
        observe() {}
        disconnect() {
          this.rec.disconnected = true;
        }
      },
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  const live = () => observers.filter((o) => !o.disconnected);

  it('loads more when scrolled near, without moving focus away from where the user is typing', () => {
    const { container } = render(
      <>
        <input aria-label="Search tasks" />
        {ui(sectionProps(todos(100)))}
      </>,
    );
    const search = screen.getByLabelText('Search tasks');
    search.focus();
    expect(live()).toHaveLength(1);
    act(() => live()[0]!.cb([{ isIntersecting: true }]));
    expect(rowIds(container)).toHaveLength(20);
    expect(document.activeElement).toBe(search);
  });

  it('does not re-create the observer on a render that changes nothing it needs', () => {
    const props = sectionProps(todos(100));
    const { rerender } = render(ui(props));
    const created = observers.length;
    rerender(ui({ ...props, addingOpen: false }));
    rerender(ui({ ...props, compact: true }));
    expect(observers.length).toBe(created);
    expect(live()).toHaveLength(1);
  });

  it('disconnects the observer when the list unmounts', () => {
    const { unmount } = render(ui(sectionProps(todos(100))));
    unmount();
    expect(live()).toHaveLength(0);
  });
});

describe('TodoListSection reorder across the "show more" boundary', () => {
  const dataTransfer = () => ({
    effectAllowed: '',
    dropEffect: '',
    setData: () => {},
    setDragImage: () => {},
  });

  it('places a task dropped below the last mounted row before the first unmounted one, not at the end', () => {
    const reorderTodoItem = vi.fn();
    const base = sectionProps(todos(10), { progressive: { initial: 3, step: 3 } });
    let dragItemId: string | null = null;
    const props = (): TodoListSectionProps => ({
      ...base,
      dragItemId,
      onItemDragStart: (id) => {
        dragItemId = id;
      },
      actions: { ...base.actions, reorderTodoItem },
    });
    const { container, rerender } = render(ui(props()));
    expect(rowIds(container)).toEqual(['t0', 't1', 't2']);
    fireEvent.dragStart(container.querySelector('[data-todo-id="t0"] .todos-row__handle')!, {
      dataTransfer: dataTransfer(),
    });
    rerender(ui(props()));
    // jsdom rects are all zero, so any positive clientY resolves to "after".
    fireEvent.drop(container.querySelector('[data-todo-id="t2"]')!, {
      clientY: 10,
      dataTransfer: dataTransfer(),
    });
    // t3 is not mounted; the order still comes from the whole group.
    expect(reorderTodoItem).toHaveBeenCalledWith('t0', 'g1', 't3');
  });

  it('reorders against the whole group when dropping on a row mounted after "show more"', () => {
    const reorderTodoItem = vi.fn();
    const base = sectionProps(todos(10), { progressive: { initial: 3, step: 3 } });
    const { container } = render(
      ui({ ...base, actions: { ...base.actions, reorderTodoItem } }),
    );
    fireEvent.click(screen.getByRole('button', { name: /Show 3 more tasks/ }));
    expect(rowIds(container)).toEqual(['t0', 't1', 't2', 't3', 't4', 't5']);
    fireEvent.dragStart(container.querySelector('[data-todo-id="t5"] .todos-row__handle')!, {
      dataTransfer: dataTransfer(),
    });
    fireEvent.drop(container.querySelector('[data-todo-id="t1"]')!, {
      clientY: 10,
      dataTransfer: dataTransfer(),
    });
    expect(reorderTodoItem).toHaveBeenCalledWith('t5', 'g1', 't2');
  });
});

describe('TodoTaskRow is memoized', () => {
  it('is a memo component', () => {
    expect((TodoTaskRow as unknown as { $$typeof: symbol }).$$typeof.toString()).toContain('memo');
  });
});
