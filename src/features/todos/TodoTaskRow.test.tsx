import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TodoGroup, TodoItem } from '../../model';
import { isTodoEditorBusy } from '../../lib/todoEditorBusy';
import { TodoTaskRow, todoDropPlacement, todoEditPatch, type TodoTaskRowProps } from './TodoTaskRow';

// The real editor is heavy; a textarea stands in for it.
vi.mock('../../components/ui/RichTextEditor', () => ({
  RichTextEditor: ({ value, onChange, editable }: { value?: string; onChange?: (p: unknown) => void; editable?: boolean }) =>
    editable === false ? (
      <div data-testid="body-preview">{value}</div>
    ) : (
      <textarea
        aria-label="Details"
        defaultValue={value}
        onChange={(e) => onChange?.({ markdown: e.target.value, format: 'markdown', plainText: e.target.value })}
      />
    ),
}));

const TS = '2026-01-01T00:00:00.000Z';
const group: TodoGroup = { id: 'g1', name: 'Inbox', sortOrder: 0, createdAt: TS } as TodoGroup;
const item = (over: Partial<TodoItem> = {}): TodoItem => ({
  id: 't1',
  groupId: 'g1',
  title: 'Write release notes',
  status: 'todo',
  done: false,
  priority: 'high',
  body: 'first body',
  bodyFormat: 'markdown',
  bodyPlainText: 'first body',
  sortOrder: 0,
  createdAt: TS,
  updatedAt: TS,
  ...over,
});
const noop = () => {};
const props = (over: Partial<TodoTaskRowProps> = {}): TodoTaskRowProps => ({
  item: item(),
  group,
  groups: [group],
  compact: false,
  aiEnabled: false,
  allowDrag: false,
  isDragSrc: false,
  isDropTgt: false,
  attachmentUserId: 'u',
  onAskAI: noop,
  onBreakDown: noop,
  onPatch: noop,
  onToggle: noop,
  onRemove: noop,
  onDragStart: noop,
  onDragOver: noop,
  onDrop: noop,
  onDragEnd: noop,
  ...over,
});
const ui = (p: TodoTaskRowProps) => (
  <ul>
    <TodoTaskRow {...p} />
  </ul>
);

afterEach(cleanup);

describe('existing bug: "No priority" clears the priority', () => {
  it('sends an empty priority, which the store reads as clear (undefined would mean keep)', () => {
    const onPatch = vi.fn();
    render(ui(props({ onPatch })));
    fireEvent.click(screen.getByTitle(/Priority: high/));
    fireEvent.click(screen.getByRole('menuitem', { name: 'No priority' }));
    expect(onPatch).toHaveBeenCalledWith('t1', { priority: '' });
  });
});

describe('existing bug: Save writes only what was changed since editing began', () => {
  it('a body changed meanwhile is not put back by a Save that only touched the title', () => {
    const onPatch = vi.fn();
    const { rerender } = render(ui(props({ onPatch })));
    fireEvent.doubleClick(screen.getByText('Write release notes'));
    expect(isTodoEditorBusy('t1')).toBe(true);
    // Somebody else changes the body while the row is open.
    rerender(ui(props({ onPatch, item: item({ body: 'changed elsewhere', bodyPlainText: 'changed elsewhere' }) })));
    fireEvent.change(screen.getByLabelText('Task title'), { target: { value: 'Write the release notes' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onPatch).toHaveBeenCalledTimes(1);
    expect(onPatch).toHaveBeenCalledWith('t1', { title: 'Write the release notes' });
    expect(isTodoEditorBusy('t1')).toBe(false);
  });

  it('todoEditPatch compares with the task as it was when editing began', () => {
    const base = item();
    expect(todoEditPatch(base, 'Write release notes', { body: 'first body', bodyFormat: 'markdown', bodyPlainText: 'first body' })).toEqual({});
    expect(
      todoEditPatch(base, ' Write release notes ', { body: 'new body', bodyFormat: 'markdown', bodyPlainText: 'new body' }),
    ).toMatchObject({ body: 'new body' });
  });

  it('Cancel ends the busy mark too', () => {
    render(ui(props()));
    fireEvent.doubleClick(screen.getByText('Write release notes'));
    expect(isTodoEditorBusy('t1')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(isTodoEditorBusy('t1')).toBe(false);
  });
});

describe('a parent row', () => {
  const progress = { done: 2, total: 5, open: 3, nextDueAt: '2026-02-03T10:00:00.000Z' };

  it('has an arrow with aria-expanded that toggles the group, and a pill that does the same', () => {
    const onToggleGroup = vi.fn();
    render(ui(props({ progress, groupOpen: false, onToggleGroup, subtaskCount: 5 })));
    const arrow = screen.getByRole('button', { name: 'Show sub-tasks of Write release notes' });
    expect(arrow.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(arrow);
    fireEvent.click(screen.getByRole('button', { name: /2 of 5 sub-tasks of Write release notes done/ }));
    expect(onToggleGroup).toHaveBeenCalledTimes(2);
    expect(screen.getByText(/^Next:/)).toBeTruthy();
  });

  it('a plain top-level row keeps an empty arrow slot; a sub-task row has none', () => {
    const { container, rerender } = render(ui(props()));
    expect(container.querySelector('.todos-row__arrow')).not.toBeNull();
    expect(container.querySelector('.todos-row__arrow-btn')).toBeNull();
    rerender(ui(props({ level: 'sub' })));
    expect(container.querySelector('.todos-row__arrow')).toBeNull();
    expect(container.querySelector('.todos-row--sub')).not.toBeNull();
  });

  it('the delete of a parent asks at once (in the page dialog), never by the two-click confirm', () => {
    const onRemove = vi.fn();
    render(ui(props({ progress, subtaskCount: 5, onRemove })));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onRemove).toHaveBeenCalledWith('t1');
  });

  it('a task without sub-tasks keeps the two-click confirm', () => {
    const onRemove = vi.fn();
    render(ui(props({ onRemove })));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onRemove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Click again to confirm delete' }));
    expect(onRemove).toHaveBeenCalledWith('t1');
  });
});

describe('each task keeps its own description', () => {
  it('the Description chip toggles the body, independent of the group arrow', () => {
    const onToggleGroup = vi.fn();
    render(ui(props({ progress: { done: 0, total: 1, open: 1 }, onToggleGroup, groupOpen: true })));
    const chip = screen.getByRole('button', { name: /Description/ });
    expect(chip.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(chip);
    expect(chip.getAttribute('aria-expanded')).toBe('true');
    expect(onToggleGroup).not.toHaveBeenCalled();
  });

  it('a task without a description has no chip', () => {
    render(ui(props({ item: item({ body: '', bodyPlainText: '' }) })));
    expect(screen.queryByRole('button', { name: /Description/ })).toBeNull();
  });

  it('a sub-task shown on its own names its parent and goes there', () => {
    const onOpenParent = vi.fn();
    render(ui(props({ parentTag: { id: 'p1', title: 'Payment screen' }, onOpenParent })));
    fireEvent.click(screen.getByRole('button', { name: 'Sub-task of Payment screen. Go to it' }));
    expect(onOpenParent).toHaveBeenCalledWith('p1');
  });
});

describe('the row menu', () => {
  it('offers sub-task actions by kind and works from the keyboard', () => {
    const onMoveUnder = vi.fn();
    const onMakeSeparate = vi.fn();
    const { rerender } = render(ui(props({ menu: { onMoveUnder, onMakeSeparate, onAddSubtask: noop, onAddExisting: noop } })));
    fireEvent.click(screen.getByRole('button', { name: 'More actions for Write release notes' }));
    const items = screen.getAllByRole('menuitem').map((m) => m.textContent);
    expect(items).toEqual(['Add sub-task', 'Add existing tasks…', 'Move under…']);
    expect(document.activeElement?.textContent).toBe('Add sub-task');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(document.activeElement?.textContent).toBe('Move under…');
    fireEvent.click(document.activeElement!);
    expect(onMoveUnder).toHaveBeenCalledWith('t1');

    rerender(ui(props({ level: 'sub', menu: { onMoveUnder, onMakeSeparate, onAddSubtask: noop } })));
    fireEvent.click(screen.getByRole('button', { name: 'More actions for Write release notes' }));
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Move under…', 'Make it a separate task']);
    fireEvent.keyDown(screen.getAllByRole('menuitem')[0]!, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('a parent cannot be moved under another task', () => {
    render(ui(props({ subtaskCount: 2, progress: { done: 0, total: 2, open: 2 }, menu: { onMoveUnder: noop, onAddSubtask: noop } })));
    fireEvent.click(screen.getByRole('button', { name: 'More actions for Write release notes' }));
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Add sub-task']);
  });
});

describe('drop placement', () => {
  const rect = { top: 100, height: 40 };
  it('quarters at the edges reorder, the middle half nests when it may', () => {
    expect(todoDropPlacement(105, rect, true)).toBe('before');
    expect(todoDropPlacement(115, rect, true)).toBe('into');
    expect(todoDropPlacement(125, rect, true)).toBe('into');
    expect(todoDropPlacement(135, rect, true)).toBe('after');
    expect(todoDropPlacement(115, rect, false)).toBe('before');
    expect(todoDropPlacement(125, rect, false)).toBe('after');
  });
});
