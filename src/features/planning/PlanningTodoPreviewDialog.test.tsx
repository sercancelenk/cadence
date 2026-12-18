import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfirmProvider } from '../../components/ui/ConfirmProvider';
import { updateTodoItem } from '../../core/actions';
import { emptyData, type AppData, type TodoItem } from '../../model';
import {
  draftFromItem,
  isoToLocalInput,
  localInputToIso,
  planningTodoPatchFromDraft,
  PlanningTodoPreviewDialog,
  type PlanningTodoPatch,
} from './PlanningTodoPreviewDialog';

afterEach(cleanup);

const base = {
  id: 'a',
  groupId: 'g1',
  title: 'Write report',
  status: 'todo',
  done: false,
  dueAt: '2026-03-01T09:00:27.123Z',
  priority: 'high',
  body: 'keep me',
  bodyFormat: 'markdown',
  createdAt: '2026-01-01',
  updatedAt: '2026-01-01',
} as TodoItem;

describe('planningTodoPatchFromDraft', () => {
  it('writes nothing when nothing changed (due seconds and body kept)', () => {
    expect(planningTodoPatchFromDraft(base, draftFromItem(base))).toEqual({});
  });

  it('writes only the fields the user changed', () => {
    const d = { ...draftFromItem(base), title: '  New title ', priority: '' as const, groupId: 'g2' };
    expect(planningTodoPatchFromDraft(base, d)).toEqual({ title: 'New title', priority: '', groupId: 'g2' });
  });

  it('never saves an empty title', () => {
    expect(planningTodoPatchFromDraft(base, { ...draftFromItem(base), title: '   ' })).toEqual({});
  });

  it('clears and sets the due date', () => {
    expect(planningTodoPatchFromDraft(base, { ...draftFromItem(base), due: '' })).toEqual({ dueAt: '' });
    const p = planningTodoPatchFromDraft(base, { ...draftFromItem(base), due: '2026-04-02T10:30' });
    expect(isoToLocalInput(p.dueAt)).toBe('2026-04-02T10:30');
  });

  it('round-trips local input values', () => {
    expect(isoToLocalInput(localInputToIso('2026-12-18T22:05'))).toBe('2026-12-18T22:05');
    expect(localInputToIso('')).toBeUndefined();
    expect(isoToLocalInput('not a date')).toBe('');
  });
});

describe('saving a cleared due date and priority', () => {
  const stored = (patch: PlanningTodoPatch): TodoItem => {
    const data: AppData = {
      ...emptyData(),
      todoGroups: [{ id: 'g1', name: 'Work', sortOrder: 1, createdAt: '2026-01-01' }],
      todoItems: [base],
    };
    const next = updateTodoItem(data, base.id, patch);
    return next.todoItems.find((t) => t.id === base.id)!;
  };

  it('actually clears them in the stored task', () => {
    const patch = planningTodoPatchFromDraft(base, { ...draftFromItem(base), due: '', priority: '' });
    const saved = stored(patch);
    expect(saved.dueAt).toBeUndefined();
    expect(saved.priority).toBeUndefined();
    expect(saved.title).toBe(base.title);
    expect(saved.body).toBe('keep me');
  });

  it('keeps them when untouched', () => {
    const saved = stored(planningTodoPatchFromDraft(base, { ...draftFromItem(base), title: 'Renamed' }));
    expect(saved.dueAt).toBe(base.dueAt);
    expect(saved.priority).toBe('high');
    expect(saved.title).toBe('Renamed');
  });
});

describe('PlanningTodoPreviewDialog', () => {
  function mount(item: TodoItem = base) {
    const onSave = vi.fn((_patch: PlanningTodoPatch) => true);
    const onClose = vi.fn();
    const ui = (it: TodoItem) => (
      <MemoryRouter>
        <ConfirmProvider>
          <PlanningTodoPreviewDialog item={it} groups={[]} onSave={onSave} onClose={onClose} />
        </ConfirmProvider>
      </MemoryRouter>
    );
    const view = render(ui(item));
    return { onSave, onClose, rerender: (it: TodoItem) => view.rerender(ui(it)) };
  }
  const titleInput = () => screen.getByRole('textbox', { name: 'Title' });
  const editDialog = () => screen.getByRole('dialog', { name: 'Edit task' });
  const escape = () => fireEvent.keyDown(window, { key: 'Escape' });

  it('saves only what the user changed, not the item as it is now', () => {
    const { onSave, rerender } = mount();
    fireEvent.change(titleInput(), { target: { value: 'Mine' } });
    // Someone else changes the priority while the dialog is open.
    rerender({ ...base, priority: 'low', updatedAt: '2026-01-02' });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenCalledWith({ title: 'Mine' });
  });

  it('closes on Escape and on the backdrop when nothing changed', () => {
    const first = mount();
    escape();
    expect(first.onClose).toHaveBeenCalledTimes(1);
    cleanup();
    const second = mount();
    fireEvent.click(editDialog());
    expect(second.onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps unsaved edits on a backdrop click', () => {
    const { onClose } = mount();
    fireEvent.change(titleInput(), { target: { value: 'Unsaved' } });
    fireEvent.click(editDialog());
    expect(onClose).not.toHaveBeenCalled();
    expect(titleInput()).toHaveProperty('value', 'Unsaved');
  });

  it('asks before Escape discards edits, and keeps them on Keep editing or a second Escape', async () => {
    const { onClose } = mount();
    fireEvent.change(titleInput(), { target: { value: 'Unsaved' } });
    escape();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Discard your changes?' })).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    });
    expect(screen.queryByRole('dialog', { name: 'Discard your changes?' })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(titleInput()).toHaveProperty('value', 'Unsaved');

    // Escape on the question itself answers "keep", and never stacks a second question.
    escape();
    expect(screen.getByRole('dialog', { name: 'Discard your changes?' })).toBeTruthy();
    await act(async () => {
      escape();
      // Let the confirm queue flush (it runs on the next animation frame).
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(screen.queryByRole('dialog', { name: 'Discard your changes?' })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('Cancel with edits closes only after Discard', async () => {
    const { onClose, onSave } = mount();
    fireEvent.change(titleInput(), { target: { value: 'Unsaved' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSave).not.toHaveBeenCalled();
  });
});
