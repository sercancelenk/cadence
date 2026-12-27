import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TodoGroup, TodoItem } from '../../model';
import { PlanningMatrixBoard } from './PlanningMatrixBoard';
import { PlanningTreeContext, planningTreeInfo } from './planningTree';

afterEach(cleanup);

const AT = '2026-10-24T10:00:00.000Z';
const groups: TodoGroup[] = [{ id: 'g1', name: 'Work', sortOrder: 1, createdAt: AT }];
const item = (n: number, over: Partial<TodoItem> = {}): TodoItem =>
  ({ id: `id-${n}`, groupId: 'g1', title: `Task ${n}`, status: 'todo', done: false, sortOrder: n, createdAt: AT, updatedAt: AT, planInHub: true, planOrder: n, ...over }) as TodoItem;
const handlers = {
  onToggleFocus: () => {},
  onRemoveFromHub: () => {},
  onToggleComplete: () => {},
  onStatusChange: () => {},
  onMove: vi.fn(),
  onPreview: () => {},
  onRename: () => {},
};

function mount(hubItems: TodoItem[], all: TodoItem[] = hubItems) {
  const onMoveMany = vi.fn();
  const onRemoveMany = vi.fn();
  render(
    <MemoryRouter>
      <PlanningTreeContext.Provider value={planningTreeInfo(all, hubItems)}>
        <PlanningMatrixBoard
          hubItems={hubItems}
          groups={groups}
          focusIds={new Set()}
          handlers={handlers}
          onPlace={() => {}}
          onMoveMany={onMoveMany}
          onRemoveMany={onRemoveMany}
        />
      </PlanningTreeContext.Provider>
    </MemoryRouter>,
  );
  return { onMoveMany, onRemoveMany };
}
const cards = (box: string) => screen.getByRole('region', { name: `${box} quadrant` }).querySelectorAll('[data-planning-card]');

describe('Planning with 500 tasks', () => {
  const DO = { planImportant: true, planUrgent: true };
  const many = () => Array.from({ length: 500 }, (_, i) => (i < 250 ? item(i, DO) : item(i)));

  it('mounts 50 cards per box first and 50 more per click; the count says all', () => {
    mount(many());
    const box = screen.getByRole('region', { name: 'Do first quadrant' });
    expect(cards('Do first')).toHaveLength(50);
    expect(box.querySelector('.planning-quadrant__count')!.textContent).toBe('250');
    fireEvent.click(screen.getByRole('button', { name: 'Show 50 more tasks in Do first, 200 not shown' }));
    expect(cards('Do first')).toHaveLength(100);
  });

  it('select all, bulk move and Clear act on every task, mounted or not', () => {
    const { onMoveMany, onRemoveMany } = mount(many());
    expect(cards('Unsorted')).toHaveLength(50);
    fireEvent.click(screen.getByLabelText('Select all'));
    expect(screen.getByText('250 selected')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Delegate' }));
    expect(onMoveMany.mock.calls[0]![0]).toHaveLength(250);
    fireEvent.click(screen.getByRole('region', { name: 'Do first quadrant' }).querySelector('.planning-quadrant__clear')!);
    expect(onRemoveMany.mock.calls[0]![0]).toHaveLength(250);
  });
});

describe('sub-tasks on Planning cards', () => {
  it('a parent card shows its progress, a sub-task card names its parent', () => {
    const all = [
      item(1, { title: 'Payment screen' }),
      item(2, { title: 'Card form', parentId: 'id-1', status: 'done', done: true, planInHub: false }),
      item(3, { title: 'Tests', parentId: 'id-1' }),
    ];
    mount([all[0]!, all[2]!], all);
    expect(screen.getByRole('img', { name: '1 of 2 sub-tasks of Payment screen done' })).toBeTruthy();
    const sub = document.querySelector('[data-planning-title="Tests"]')!;
    expect(sub.textContent).toContain('Sub-task of Payment screen');
  });
});
