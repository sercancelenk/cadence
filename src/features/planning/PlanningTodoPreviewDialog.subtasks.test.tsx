import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfirmProvider } from '../../components/ui/ConfirmProvider';
import { isTodoEditorBusy } from '../../lib/todoEditorBusy';
import type { TodoItem } from '../../model';
import { PlanningTodoPreviewDialog, type PlanningTodoPreviewDialogProps } from './PlanningTodoPreviewDialog';

vi.mock('../../components/ui/RichTextEditor', () => ({ RichTextEditor: () => <div /> }));

afterEach(cleanup);

const task = (id: string, over: Partial<TodoItem> = {}) =>
  ({ id, groupId: 'g1', title: `Task ${id}`, status: 'todo', done: false, createdAt: '2026-01-01', updatedAt: '2026-01-01', ...over }) as TodoItem;
const groups = [{ id: 'g1', name: 'Work', sortOrder: 0, createdAt: '2026-01-01' }];

function open(over: Partial<PlanningTodoPreviewDialogProps>) {
  const onSave = vi.fn(() => true);
  const onClose = vi.fn();
  render(
    <MemoryRouter>
      <ConfirmProvider>
        <PlanningTodoPreviewDialog item={task('p')} groups={groups} onSave={onSave} onClose={onClose} {...over} />
      </ConfirmProvider>
    </MemoryRouter>,
  );
  return { onSave, onClose };
}

describe('the edit dialog of a parent', () => {
  it('lists its sub-tasks, changes their status and adds one at once', () => {
    const onSubtaskStatus = vi.fn();
    const onAddSubtask = vi.fn();
    open({ subtasks: [task('a'), task('b', { status: 'done', done: true })], onSubtaskStatus, onAddSubtask });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Mark done: Task a' }));
    expect(onSubtaskStatus).toHaveBeenCalledWith('a', 'done');
    fireEvent.change(screen.getByLabelText('Status of Task b'), { target: { value: 'todo' } });
    expect(onSubtaskStatus).toHaveBeenLastCalledWith('b', 'todo');
    fireEvent.change(screen.getByRole('textbox', { name: 'New sub-task title' }), { target: { value: 'Write tests' } });
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'New sub-task title' }), { key: 'Enter' });
    expect(onAddSubtask).toHaveBeenCalledWith('Write tests');
  });

  it('closing it with open sub-tasks asks what happens to them before Save', () => {
    const { onSave } = open({ subtasks: [task('a')], onSubtaskStatus: () => {} });
    fireEvent.change(screen.getByRole('combobox', { name: 'Status' }), { target: { value: 'done' } });
    const save = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: 'Finish those too' }));
    fireEvent.click(save);
    expect(onSave).toHaveBeenCalledWith({ status: 'done' }, { withSubtasks: true });
  });

  it('marks the task busy while open', () => {
    const view = open({});
    expect(isTodoEditorBusy('p')).toBe(true);
    cleanup();
    expect(isTodoEditorBusy('p')).toBe(false);
    void view;
  });
});

describe('the edit dialog of a sub-task', () => {
  it('names the parent and switches to it', () => {
    const onOpenTask = vi.fn();
    const { onClose } = open({ item: task('a', { parentId: 'p' }), parent: { id: 'p', title: 'Payment screen' }, onOpenTask });
    expect(screen.queryByText('Sub-tasks')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '↳ Payment screen' }));
    expect(onClose).toHaveBeenCalled();
    expect(onOpenTask).toHaveBeenCalledWith('p');
  });
});
