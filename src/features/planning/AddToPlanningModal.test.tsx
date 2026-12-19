import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TodoGroup, TodoItem } from '../../model';
import { AddToPlanningModal } from './AddToPlanningModal';

const item = (id: string, title: string, over: Partial<TodoItem> = {}): TodoItem =>
  ({ id, groupId: 'g1', title, status: 'todo', done: false, createdAt: '2026-01-01', updatedAt: '2026-01-01', dueAt: '2026-03-01T09:00:00.000Z', ...over }) as TodoItem;

const groups: TodoGroup[] = [
  { id: 'g1', name: 'Work', sortOrder: 1, createdAt: '2026-01-01' },
  { id: 'g2', name: 'Home', sortOrder: 2, createdAt: '2026-01-01' },
];

const candidates = [
  item('a', 'Write report', { bodyPlainText: 'include the Q3 numbers', body: '', bodyFormat: 'markdown' }),
  item('b', 'Call vendor', { body: 'ask about the **invoice** delay', bodyFormat: 'markdown' }),
  item('c', 'Book travel', { groupId: 'g2', dueAt: '2026-03-02T09:00:00.000Z' }),
];

function mount(over: { hubCount?: number; atCapacity?: boolean } = {}) {
  const onAddMany = vi.fn();
  render(
    <MemoryRouter>
      <AddToPlanningModal
        candidates={candidates}
        groups={groups}
        hubCount={over.hubCount ?? 0}
        atCapacity={over.atCapacity ?? false}
        onAddMany={onAddMany}
        onClose={vi.fn()}
      />
    </MemoryRouter>,
  );
  return onAddMany;
}
const rowBox = (title: string) =>
  screen.getByText(title).closest('label')!.querySelector('input[type="checkbox"]') as HTMLInputElement;
const confirmBtn = () => screen.getByRole('button', { name: /^Add / });
afterEach(cleanup);

describe('AddToPlanningModal', () => {
  it('shows one tight row per task with its list, due date and title', () => {
    mount();
    expect(document.querySelectorAll('.planning-add-dialog__row').length).toBe(3);
    expect(document.querySelectorAll('.planning-add-dialog__list').length).toBe(1);
    const row = screen.getByText('Book travel').closest('label')!;
    expect(row.textContent).toContain('Home');
    expect(row.querySelector('.planning-task-meta__due')).toBeTruthy();
  });

  it('searches the title and the details of a task', () => {
    mount();
    const box = screen.getByPlaceholderText(/Search/);
    fireEvent.change(box, { target: { value: 'q3 numbers' } });
    expect(screen.getByText('Write report')).toBeTruthy();
    expect(screen.queryByText('Call vendor')).toBeNull();
    fireEvent.change(box, { target: { value: 'invoice' } });
    expect(screen.getByText('Call vendor')).toBeTruthy();
    expect(screen.queryByText('Write report')).toBeNull();
  });

  it('select all ticks every visible task and adds them in one go', () => {
    const onAddMany = mount();
    fireEvent.click(screen.getByLabelText(/Select all \(3\)/));
    expect(screen.getByText('3 selected')).toBeTruthy();
    fireEvent.click(confirmBtn());
    expect(onAddMany).toHaveBeenCalledWith(['b', 'a', 'c'], 'unsorted');
  });

  it('keeps a ticked task that a later search hides, and says so', () => {
    const onAddMany = mount();
    fireEvent.click(rowBox('Write report'));
    fireEvent.change(screen.getByPlaceholderText(/Search/), { target: { value: 'travel' } });
    fireEvent.click(rowBox('Book travel'));
    expect(screen.getByText(/1 hidden by search or filter/)).toBeTruthy();
    fireEvent.click(confirmBtn());
    expect(onAddMany).toHaveBeenCalledWith(['a', 'c'], 'unsorted');
  });

  it('shift-click selects a range', () => {
    const onAddMany = mount();
    // Rows sort by due date, then title: Call vendor, Write report, Book travel.
    fireEvent.click(rowBox('Call vendor'));
    fireEvent.click(rowBox('Book travel'), { shiftKey: true });
    fireEvent.click(confirmBtn());
    expect(onAddMany.mock.calls[0]![0]).toHaveLength(3);
  });

  it('filters by list', () => {
    mount();
    fireEvent.change(screen.getByLabelText('Filter by list'), { target: { value: 'g2' } });
    expect(screen.getByText('Book travel')).toBeTruthy();
    expect(screen.queryByText('Write report')).toBeNull();
  });

  it('adds straight into the chosen quadrant', () => {
    const onAddMany = mount();
    fireEvent.click(rowBox('Call vendor'));
    fireEvent.change(screen.getByLabelText('Add to quadrant'), { target: { value: 'do' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 task to Do first' }));
    expect(onAddMany).toHaveBeenCalledWith(['b'], 'do');
  });

  it('warns before the hub cap and adds only what fits', () => {
    const onAddMany = mount({ hubCount: 19 });
    fireEvent.click(screen.getByLabelText(/Select all/));
    expect(screen.getByText(/only the first 1 will be added/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add first 1 task' }));
    expect(onAddMany).toHaveBeenCalledWith(['b'], 'unsorted');
  });

  it('Ctrl+Enter adds the selection', () => {
    const onAddMany = mount();
    fireEvent.click(rowBox('Call vendor'));
    fireEvent.keyDown(screen.getByPlaceholderText(/Search/), { key: 'Enter', ctrlKey: true });
    expect(onAddMany).toHaveBeenCalledWith(['b'], 'unsorted');
  });
});
