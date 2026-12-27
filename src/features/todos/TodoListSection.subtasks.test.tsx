import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfirmProvider } from '../../components/ui/ConfirmProvider';
import type { TodoGroup, TodoItem } from '../../model';
import { clearClosedQuestion, TodoListSection, type TodoListSectionProps } from './TodoListSection';

vi.mock('../../components/ui/RichTextEditor', () => ({ RichTextEditor: () => null }));

const TS = '2026-01-01T00:00:00.000Z';
const group: TodoGroup = { id: 'g1', name: 'Inbox', sortOrder: 0, createdAt: TS } as TodoGroup;
const task = (id: string, sortOrder: number, over: Partial<TodoItem> = {}): TodoItem => ({
  id,
  groupId: 'g1',
  title: `Task ${id}`,
  status: 'todo',
  done: false,
  sortOrder,
  createdAt: TS,
  updatedAt: TS,
  ...over,
});
const noop = () => {};
function props(list: TodoItem[], over: Partial<TodoListSectionProps> = {}): TodoListSectionProps {
  const actions: TodoListSectionProps['actions'] = {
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
    setTodoParent: noop,
    addSubTodoItem: noop,
    onMoveUnder: noop,
    onAddExisting: noop,
    onOpenTask: noop,
  };
  return {
    group,
    sectionIndex: 0,
    list,
    allItems: list,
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
    draft: '',
    onDraftChange: noop,
    addingOpen: false,
    onAddingOpenChange: noop,
    allGroupsSorted: [group],
    noteTitleById: new Map(),
    noteOptions: [],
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
    closedParents: new Set(),
    onParentOpenChange: noop,
    actions,
    ...over,
  };
}
const ui = (p: TodoListSectionProps) => (
  <ConfirmProvider>
    <TodoListSection {...p} />
  </ConfirmProvider>
);
const rowIds = (c: HTMLElement) => Array.from(c.querySelectorAll<HTMLElement>('[data-todo-id]')).map((el) => el.dataset.todoId);

const family = () => [
  task('p', 0),
  task('a', 10, { parentId: 'p' }),
  task('b', 20, { parentId: 'p', status: 'done', done: true }),
  task('q', 30),
];

afterEach(cleanup);

describe('sub-tasks in a list', () => {
  it('nest one level in under their parent, in a list named after it', () => {
    const { container } = render(ui(props(family())));
    const group = screen.getByRole('list', { name: 'Sub-tasks of Task p' });
    expect(Array.from(group.querySelectorAll<HTMLElement>(':scope > li')).map((li) => li.dataset.todoId)).toEqual(['a', 'b']);
    expect(container.querySelectorAll('.todos-row--sub')).toHaveLength(2);
    expect(rowIds(container)).toEqual(['p', 'a', 'b', 'q']);
  });

  it('the arrow closes and opens the group through the stored state', () => {
    const onParentOpenChange = vi.fn();
    const { container, rerender } = render(ui(props(family(), { onParentOpenChange })));
    fireEvent.click(screen.getByRole('button', { name: 'Hide sub-tasks of Task p' }));
    expect(onParentOpenChange).toHaveBeenCalledWith('p', false);
    rerender(ui(props(family(), { onParentOpenChange, closedParents: new Set(['p']) })));
    expect(rowIds(container)).toEqual(['p', 'q']);
    expect(screen.getByRole('button', { name: /1 of 2 sub-tasks of Task p done/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show sub-tasks of Task p' }));
    expect(onParentOpenChange).toHaveBeenLastCalledWith('p', true);
  });

  it('a focus link to a sub-task of a closed group opens it for good', () => {
    const onParentOpenChange = vi.fn();
    const { container } = render(
      ui(props(family(), { onParentOpenChange, closedParents: new Set(['p']), focusedTaskId: 'a' })),
    );
    expect(rowIds(container)).toContain('a');
    expect(onParentOpenChange).toHaveBeenCalledWith('p', true);
  });

  it('when every sub-task is done, offers to close the parent and never closes it by itself', () => {
    const updateTodoItem = vi.fn();
    const items = family().map((t) => (t.id === 'a' ? { ...t, status: 'done' as const, done: true } : t));
    const base = props(items);
    render(ui({ ...base, actions: { ...base.actions, updateTodoItem } }));
    expect(screen.getByText('All 2 sub-tasks are done.')).toBeTruthy();
    expect(updateTodoItem).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Mark this task done' }));
    expect(updateTodoItem).toHaveBeenCalledWith('p', { status: 'done' });
  });

  it('"+ Add sub-task": Enter adds and stays open for the next, Escape closes', () => {
    const addSubTodoItem = vi.fn();
    const base = props(family());
    render(ui({ ...base, actions: { ...base.actions, addSubTodoItem } }));
    fireEvent.click(screen.getByText('Add sub-task'));
    const input = screen.getByRole('textbox', { name: 'New sub-task of Task p' });
    fireEvent.change(input, { target: { value: 'Write tests' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(addSubTodoItem).toHaveBeenCalledWith('p', 'Write tests');
    const again = screen.getByRole('textbox', { name: 'New sub-task of Task p' }) as HTMLInputElement;
    expect(again.value).toBe('');
    // Words that were not added wait for the next time.
    fireEvent.change(again, { target: { value: 'Half a title' } });
    fireEvent.keyDown(again, { key: 'Escape' });
    expect(screen.queryByRole('textbox', { name: 'New sub-task of Task p' })).toBeNull();
    fireEvent.click(screen.getByText('Add sub-task'));
    expect((screen.getByRole('textbox', { name: 'New sub-task of Task p' }) as HTMLInputElement).value).toBe('Half a title');
  });

  it('a sub-task that could not be added keeps its words in the field', () => {
    const base = props(family());
    render(ui({ ...base, actions: { ...base.actions, addSubTodoItem: () => false } }));
    fireEvent.click(screen.getByText('Add sub-task'));
    const input = screen.getByRole('textbox', { name: 'New sub-task of Task p' }) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Write tests' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(input.value).toBe('Write tests');
  });

  it('progressive mounting counts a parent with its group as one row and keeps every task reachable', () => {
    const items: TodoItem[] = [];
    for (let i = 0; i < 6; i += 1) {
      items.push(task(`p${i}`, i * 100));
      items.push(task(`p${i}s`, i * 100 + 1, { parentId: `p${i}` }));
    }
    const { container } = render(ui(props(items, { progressive: { initial: 2, step: 2 } })));
    expect(rowIds(container)).toEqual(['p0', 'p0s', 'p1', 'p1s']);
    fireEvent.click(screen.getByRole('button', { name: /Show 2 more tasks/ }));
    expect(rowIds(container)).toEqual(['p0', 'p0s', 'p1', 'p1s', 'p2', 'p2s', 'p3', 'p3s']);
  });

  it('header counts every task once', () => {
    render(ui(props(family(), { closedParents: new Set(['p']) })));
    expect(screen.getByTitle('Open · Total').textContent).toMatch(/^3\s*\/ 4/);
  });

  it('dropping on the middle of a top-level row makes the dragged task its sub-task', () => {
    // jsdom has no DragEvent; a MouseEvent one carries the pointer position.
    const win = window as unknown as { DragEvent?: unknown };
    const had = win.DragEvent;
    win.DragEvent = class extends MouseEvent {};
    try {
      dropIntoParent();
    } finally {
      win.DragEvent = had;
    }
  });
});

function dropIntoParent() {
  const setTodoParent = vi.fn();
  const items = family();
  const base = props(items, { dragItemId: 'q' });
  const { container } = render(ui({ ...base, actions: { ...base.actions, setTodoParent } }));
  const row = container.querySelector<HTMLElement>('[data-todo-id="p"]')!;
  row.getBoundingClientRect = () => ({ top: 0, height: 40, left: 0, width: 100, right: 100, bottom: 40, x: 0, y: 0, toJSON: noop });
  fireEvent.dragStart(container.querySelector('[data-todo-id="q"] .todos-row__handle')!, {
    dataTransfer: { effectAllowed: '', dropEffect: '', setData: noop, setDragImage: noop },
  });
  fireEvent.drop(row, { clientY: 20, dataTransfer: { dropEffect: '' } });
  expect(setTodoParent).toHaveBeenCalledWith(['q'], 'p', undefined);
}

describe('unsaved words of a sub-task being edited', () => {
  const title = () => screen.getByLabelText('Task title') as HTMLInputElement;
  const edit = (text: string) => {
    fireEvent.doubleClick(screen.getByText('Task a'));
    fireEvent.change(title(), { target: { value: text } });
  };
  function Page({ patch, start }: { patch: (id: string, p: unknown) => void; start?: Partial<TodoListSectionProps> }) {
    const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
    const [hideDone, setHideDone] = useState(false);
    const [list, setList] = useState(family);
    const base = props(list, start);
    return (
      <>
        <button type="button" onClick={() => setHideDone((v) => !v)}>hide done</button>
        <button type="button" onClick={() => setList((l) => l.map((t) => (t.id === 'p' ? { ...t, status: 'done', done: true } : t)))}>finish parent</button>
        {ui({
          ...base,
          hideDone,
          closedParents: closed,
          onParentOpenChange: (id, open) => setClosed(open ? new Set() : new Set([id])),
          actions: { ...base.actions, updateTodoItem: patch },
        })}
      </>
    );
  }

  it('closing the group keeps only the row being edited, until the edit ends', () => {
    const patch = vi.fn();
    const { container } = render(<Page patch={patch} />);
    edit('Half written');
    fireEvent.click(screen.getByRole('button', { name: 'Hide sub-tasks of Task p' }));
    expect(rowIds(container)).toEqual(['p', 'a', 'q']);
    expect(title().value).toBe('Half written');
    expect(screen.queryByText('Add sub-task')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(patch).toHaveBeenCalledWith('a', { title: 'Half written' });
    expect(rowIds(container)).toEqual(['p', 'q']);
  });

  it('when the parent stops being shown, the row moves out with its words; Cancel still drops them', () => {
    const patch = vi.fn();
    const { container } = render(<Page patch={patch} />);
    edit('Half written');
    fireEvent.click(screen.getByText('hide done'));
    fireEvent.click(screen.getByText('finish parent'));
    expect(rowIds(container)).toEqual(['a', 'q']);
    expect(title().value).toBe('Half written');
    fireEvent.click(screen.getByText('hide done'));
    expect(title().value).toBe('Half written');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByText('hide done'));
    expect(screen.queryByLabelText('Task title')).toBeNull();
    expect(patch).not.toHaveBeenCalled();
  });

  it('a row that left the page does not come back in edit mode later', async () => {
    const view = render(<Page patch={noop} />);
    edit('Half written');
    view.unmount();
    await new Promise((r) => setTimeout(r, 5));
    render(<Page patch={noop} />);
    expect(screen.queryByLabelText('Task title')).toBeNull();
  });
});

describe('the field for a new task', () => {
  function Page({ actions, start }: { actions: Partial<TodoListSectionProps['actions']>; start: TodoItem[] }) {
    const [list, setList] = useState(start);
    const [draft, setDraft] = useState('');
    const [open, setOpen] = useState(true);
    const base = props(list, { draft, onDraftChange: setDraft, addingOpen: open, onAddingOpenChange: setOpen });
    return ui({
      ...base,
      actions: {
        ...base.actions,
        // As the store does it: a new task goes to the top.
        addTodoItem: (_g, title, extra) =>
          setList((l) => [task(extra!.id!, Math.min(0, ...l.map((t) => t.sortOrder ?? 0)) - 1, { title }), ...l]),
        ...actions,
      },
    });
  }
  const field = () => screen.queryByRole('textbox', { name: 'New task in Inbox' }) as HTMLInputElement | null;
  const add = (title: string, init: object = {}) => {
    fireEvent.change(field()!, { target: { value: title } });
    fireEvent.keyDown(field()!, { key: 'Enter', ...init });
  };

  it('stays open and empty after Enter, and a run of tasks keeps the order it was typed in', () => {
    const reorderTodoItem = vi.fn();
    const { container } = render(<Page actions={{ reorderTodoItem }} start={[task('old', 5)]} />);
    add('One');
    expect(field()!.value).toBe('');
    expect(reorderTodoItem).not.toHaveBeenCalled();
    const one = rowIds(container)[0]!;
    add('Two');
    const two = rowIds(container)[0]!;
    // Two goes right behind One: before the task that follows it.
    expect(reorderTodoItem).toHaveBeenCalledWith(two, 'g1', 'old');
    expect(one).not.toBe(two);
  });

  it('⇧ Enter opens the new task on its details', () => {
    render(<Page actions={{}} start={[]} />);
    add('One', { shiftKey: true });
    expect((screen.getByLabelText('Task title') as HTMLInputElement).value).toBe('One');
    expect(field()).toBeNull();
  });

  it('Escape closes it, gives focus back to +, and the words wait there', () => {
    render(<Page actions={{}} start={[]} />);
    fireEvent.change(field()!, { target: { value: 'Half a title' } });
    fireEvent.keyDown(field()!, { key: 'Escape' });
    expect(field()).toBeNull();
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Add task to Inbox');
    fireEvent.click(document.activeElement!);
    expect(field()!.value).toBe('Half a title');
  });

  it('a task that could not be added keeps its words in the field', () => {
    render(<Page actions={{ addTodoItem: () => false }} start={[]} />);
    add('One');
    expect(field()!.value).toBe('One');
  });
});

describe('"Clear closed" says what it clears', () => {
  it('counts sub-tasks and says when closed parents stay because of open sub-tasks', () => {
    const items = [
      task('p', 0, { status: 'done', done: true }),
      task('a', 10, { parentId: 'p' }),
      task('r', 20),
      task('r1', 21, { parentId: 'r', status: 'done', done: true }),
      task('x', 30, { status: 'cancelled' }),
    ];
    const clearable = items.filter((t) => t.id === 'r1' || t.id === 'x');
    const q = clearClosedQuestion('Inbox', clearable, items, 'g1');
    expect(q.description).toBe(
      "2 done or cancelled tasks will be removed from this list, 1 of them a sub-task. This can't be undone. 1 closed task stays because it has open sub-tasks.",
    );
  });

  it('the menu count is what is cleared, not every closed task', () => {
    const items = [task('p', 0, { status: 'done', done: true }), task('a', 10, { parentId: 'p' }), task('x', 30, { status: 'done', done: true })];
    render(ui(props(items)));
    expect(screen.getByRole('button', { name: 'Clear closed (1)' })).toBeTruthy();
  });
});
