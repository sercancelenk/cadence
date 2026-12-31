import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TodoGroup, TodoItem } from '../../model';
import { isTodoEditorBusy } from '../../lib/todoEditorBusy';
import { TodoTaskRow, todoDropPlacement, type TodoTaskRowProps } from './TodoTaskRow';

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

it.each(['top', 'sub'] as const)('the line under the title of a %s task says the priority: it is said nowhere else', (level) => {
  for (const [priority, word] of [['urgent', 'Urgent'], ['high', 'High'], ['normal', 'Normal'], ['low', 'Low']] as const) {
    const { container, unmount } = render(ui(props({ level, item: item({ priority, body: '', bodyPlainText: '' }) })));
    const said = container.querySelector(`.todos-row__sub .todos-row__value--${priority}`)!;
    expect(said.textContent).toBe(word);
    expect(said.querySelector('svg')).toBeTruthy();
    unmount();
  }
});

describe('existing bug: "No priority" clears the priority', () => {
  it('sends an empty priority, which the store reads as clear (undefined would mean keep)', () => {
    const onPatch = vi.fn();
    render(ui(props({ onPatch })));
    fireEvent.click(screen.getByTitle(/Priority: high/));
    expect(document.activeElement?.textContent).toBe('High');
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'No priority' }));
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

  it('only a parent has an arrow, and it takes no room: the circle comes first in every row', () => {
    const { container, rerender } = render(ui(props()));
    expect(container.querySelector('.todos-row__arrow-btn')).toBeNull();
    expect(container.querySelector('.todos-row')!.firstElementChild!.className).toContain('todos-row__check');
    rerender(ui(props({ level: 'sub', progress, onToggleGroup: noop })));
    expect(container.querySelector('.todos-row__arrow-btn')).toBeNull();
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

const groups = [group, { ...group, id: 'g2', name: 'Home' }];
const menuTexts = () => screen.getAllByRole('menuitem').map((m) => m.textContent);
const openMore = () => fireEvent.click(screen.getByRole('button', { name: 'More actions for Write release notes' }));

describe('the row menu', () => {
  it('offers sub-task actions by kind and works from the keyboard', () => {
    const onMoveUnder = vi.fn();
    const menu = { onMoveUnder, onMakeSeparate: noop, onAddSubtask: noop, onAddExisting: noop };
    const { rerender } = render(ui(props({ menu })));
    openMore();
    expect(menuTexts()).toEqual(expect.arrayContaining(['Add sub-taskA', 'Move under…', 'Add existing tasks…', 'Archive']));
    expect(menuTexts()).not.toContain('Make it a separate task');
    expect(document.activeElement?.textContent).toBe('EditE');
    fireEvent.keyDown(document.activeElement!, { key: 'm' });
    expect(document.activeElement?.textContent).toBe('Mon 9am');
    fireEvent.keyDown(document.activeElement!, { key: 'm' });
    expect(document.activeElement?.textContent).toBe('Move under…');
    fireEvent.click(document.activeElement!);
    expect(onMoveUnder).toHaveBeenCalledWith('t1');
    expect(screen.queryByRole('menu')).toBeNull();

    rerender(ui(props({ level: 'sub', item: item({ parentId: 'p' }), menu, groups })));
    openMore();
    expect(menuTexts()).toEqual(expect.arrayContaining(['Move under…', 'Make it a separate task']));
    // A sub-task stays in its parent's list.
    expect(menuTexts()).not.toContain('Add existing tasks…');
    expect(screen.queryByRole('menuitem', { name: /Move to list/ })).toBeNull();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('a parent cannot be moved under another task', () => {
    render(ui(props({ subtaskCount: 2, progress: { done: 0, total: 2, open: 2 }, menu: { onMoveUnder: noop, onAddSubtask: noop } })));
    openMore();
    expect(menuTexts()).not.toContain('Move under…');
  });

  it('a line of chips is one stop for ↑ and ↓, and ← → move inside it', () => {
    const onPatch = vi.fn();
    render(ui(props({ onPatch })));
    openMore();
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    // The line of priorities is entered at the one that is set.
    expect(document.activeElement?.textContent).toBe('High');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    fireEvent.click(document.activeElement!);
    expect(onPatch).toHaveBeenCalledWith('t1', { priority: 'normal' });
  });

  it('moves the task to another list', () => {
    const onPatch = vi.fn();
    render(ui(props({ onPatch, groups })));
    openMore();
    fireEvent.click(screen.getByRole('menuitem', { name: /Move to list/ }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Home' }));
    expect(onPatch).toHaveBeenCalledWith('t1', { groupId: 'g2' });
  });

  it('delete in the menu asks a second time too', () => {
    const onRemove = vi.fn();
    render(ui(props({ onRemove })));
    openMore();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    expect(onRemove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Press again to delete' }));
    expect(onRemove).toHaveBeenCalledWith('t1');
  });

  it('every action of the row is in the menu as well, for the widths and screens where its button is hidden', () => {
    render(ui(props({ aiEnabled: true, groups, menu: { onAddSubtask: noop, onMoveUnder: noop, onAddExisting: noop }, onLinkNote: noop })));
    openMore();
    const texts = menuTexts();
    for (const name of ['Edit', 'Pick…', 'Add sub-task', 'Link a note…', 'Move to list', 'Ask AI', 'Break into steps', 'Archive', 'Delete']) {
      expect(texts.some((t) => t?.startsWith(name)), name).toBe(true);
    }
    // Each button and its line go by a matching pair of width classes (todoLevels.test.ts holds what the pairs do).
    const pair = { wide: 'medium', medium: 'narrow', edit: 'touch' } as const;
    for (const [action, line] of [
      ['edit', 'Edit'],
      ['priority', 'Priority'],
      ['status', 'Status'],
      ['subtask', 'Add sub-task'],
      ['note', 'Link a note…'],
      ['delete', 'Delete'],
    ] as const) {
      const button = document.querySelector(`[data-row-action="${action}"]`)!;
      const width = /todos-row__action-(wide|medium|edit)/.exec(button.closest('[class*="todos-row__action-"]')!.className)![1] as keyof typeof pair;
      const found = Array.from(document.querySelectorAll('.todos-row__menu [class*="todos-only-"]')).find((el) => el.textContent?.startsWith(line));
      expect(found?.className, action).toContain(`todos-only-${pair[width]}`);
    }
    expect(screen.getByRole('group', { name: 'Status' }).querySelectorAll('[role="menuitemradio"]')).toHaveLength(4);
    expect(screen.getByRole('group', { name: 'Priority' }).querySelectorAll('[role="menuitemradio"]')).toHaveLength(4);
  });
});

describe('keys on the title', () => {
  const title = () => screen.getByText('Write release notes');
  const press = (key: string, init: object = {}) => fireEvent.keyDown(document.activeElement!, { key, ...init });

  it('E and F2 open the editor, P and S their menus, A adds a sub-task, L links a note', () => {
    const onAddSubtask = vi.fn();
    render(ui(props({ menu: { onAddSubtask }, onLinkNote: noop, noteOptions: [] })));
    title().focus();
    press('p');
    expect(screen.getByRole('menu', { name: 'Priority' })).toBeTruthy();
    press('Escape');
    expect(document.activeElement).toBe(title());
    press('s');
    expect(screen.getByRole('menu', { name: 'Status' })).toBeTruthy();
    press('Escape');
    press('a');
    expect(onAddSubtask).toHaveBeenCalledWith('t1');
    press('F2');
    expect(screen.getByLabelText('Task title')).toBeTruthy();
    press('Escape');
    press('l');
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('a sub-task adds beside itself, under the same parent', () => {
    const onAddSubtask = vi.fn();
    render(ui(props({ level: 'sub', item: item({ parentId: 'p9' }), menu: { onAddSubtask } })));
    title().focus();
    press('a');
    expect(onAddSubtask).toHaveBeenCalledWith('p9');
  });

  it('Delete arms the button, a second press deletes; a letter with ⌘ or during composition does nothing', () => {
    const onRemove = vi.fn();
    render(ui(props({ onRemove })));
    title().focus();
    press('e', { metaKey: true });
    press('e', { isComposing: true });
    expect(screen.queryByLabelText('Task title')).toBeNull();
    press('Delete');
    expect(onRemove).not.toHaveBeenCalled();
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Click again to confirm delete');
    press('Delete');
    expect(onRemove).toHaveBeenCalledWith('t1');
  });

  it('a held Delete or Backspace only arms the button, and a held E types nothing into the editor', () => {
    for (const key of ['Delete', 'Backspace']) {
      const onRemove = vi.fn();
      render(ui(props({ onRemove })));
      title().focus();
      press(key);
      for (let i = 0; i < 20; i += 1) press(key, { repeat: true });
      expect(onRemove, key).not.toHaveBeenCalled();
      // A held Enter would click the armed button again and again.
      expect(press('Enter', { repeat: true }), key).toBe(false);
      cleanup();
    }
    render(ui(props()));
    title().focus();
    press('e', { repeat: true });
    expect(screen.queryByLabelText('Task title')).toBeNull();
  });

  it('an archived task has no priority or status to open', () => {
    render(ui(props({ item: item({ archived: true }) })));
    title().focus();
    press('p');
    press('s');
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('focus goes to the next row when an action takes the row away', async () => {
    const List = () => {
      const [gone, setGone] = useState(false);
      return (
        <>
          {gone ? null : <TodoTaskRow {...props({ onPatch: () => setGone(true) })} />}
          <TodoTaskRow {...props({ item: item({ id: 't2', title: 'Call the plumber' }) })} />
        </>
      );
    };
    render(<ul><List /></ul>);
    title().focus();
    fireEvent.click(screen.getByRole('button', { name: 'More actions for Write release notes' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Archive' }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByText('Call the plumber')));
  });

  it('→ enters the actions, arrows move inside, Escape goes back to the title', () => {
    render(ui(props()));
    title().focus();
    press('ArrowRight');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Edit Write release notes');
    press('ArrowRight');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Priority: high');
    press('End');
    expect(document.activeElement?.className).toContain('todos-row__date-trigger');
    press('Escape');
    expect(document.activeElement).toBe(title());
  });

  it('the actions are one stop for Tab', () => {
    render(ui(props({ menu: { onAddSubtask: noop }, onLinkNote: noop })));
    const stops = within(screen.getByRole('toolbar')).getAllByRole('button').filter((b) => b.tabIndex === 0);
    expect(stops).toHaveLength(1);
  });
});

describe('what the second line shows', () => {
  it('nothing for a plain task: no empty prompts', () => {
    const { container } = render(ui(props({ item: item({ priority: undefined, body: '', bodyPlainText: '' }) })));
    expect(container.querySelector('.todos-row__sub')).toBeNull();
  });
  it('an overdue date says so', () => {
    render(ui(props({ item: item({ dueAt: '2020-01-02T10:00:00.000Z' }) })));
    expect(screen.getByText(/^Overdue · /)).toBeTruthy();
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
