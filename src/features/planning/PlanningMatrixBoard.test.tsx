import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TodoGroup, TodoItem } from '../../model';
import { PlanningMatrixBoard } from './PlanningMatrixBoard';

afterEach(cleanup);

const AT = '2026-10-24T10:00:00.000Z';
const groups: TodoGroup[] = [{ id: 'g1', name: 'Work', sortOrder: 1, createdAt: AT }];
const item = (id: string, over: Partial<TodoItem> = {}): TodoItem =>
  ({ id, groupId: 'g1', title: id, status: 'todo', done: false, sortOrder: 1, createdAt: AT, updatedAt: AT, planInHub: true, ...over }) as TodoItem;

const noopHandlers = {
  onToggleFocus: () => {},
  onRemoveFromHub: () => {},
  onToggleComplete: () => {},
  onStatusChange: () => {},
  onMove: () => {},
  onPreview: () => {},
  onRename: () => {},
};

function board(hubItems: TodoItem[], onClassifyWithAi?: () => void, aiNeedsSetup = false) {
  render(
    <MemoryRouter>
    <PlanningMatrixBoard
      hubItems={hubItems}
      groups={groups}
      focusIds={new Set()}
      handlers={noopHandlers}
      onPlace={() => {}}
      onMoveMany={() => {}}
      onRemoveMany={() => {}}
      onClassifyWithAi={onClassifyWithAi}
      aiNeedsSetup={aiNeedsSetup}
    />
    </MemoryRouter>,
  );
}

describe('PlanningMatrixBoard AI entry', () => {
  it('offers "Classify with AI" only when AI is on and some task is unsorted', () => {
    const onClassify = vi.fn();
    board([item('a'), item('b', { planImportant: true, planUrgent: false })], onClassify);
    fireEvent.click(screen.getByRole('button', { name: /Classify with AI/ }));
    expect(onClassify).toHaveBeenCalledTimes(1);
  });

  it('is absent without the handler', () => {
    board([item('a')]);
    expect(screen.queryByRole('button', { name: /Classify with AI/ })).toBeNull();
  });

  it('stays visible but disabled, and says why, when every task is already sorted or the hub is empty', () => {
    const onClassify = vi.fn();
    board([item('a', { planImportant: true, planUrgent: true })], onClassify);
    const sorted = screen.getByRole('button', { name: /Classify with AI/ }) as HTMLButtonElement;
    expect(sorted.disabled).toBe(true);
    expect(sorted.title).toMatch(/already sorted/i);
    fireEvent.click(sorted);
    expect(onClassify).not.toHaveBeenCalled();
    cleanup();
    board([], onClassify);
    const empty = screen.getByRole('button', { name: /Classify with AI/ }) as HTMLButtonElement;
    expect(empty.disabled).toBe(true);
    expect(empty.title).toMatch(/add tasks/i);
  });

  it('points to the AI settings when AI is on but no connection is set up', () => {
    board([item('a')], undefined, true);
    const link = screen.getByRole('link', { name: /Set up AI/ });
    expect(link.getAttribute('href')).toBe('/settings#ai');
    expect(screen.queryByRole('button', { name: /Classify with AI/ })).toBeNull();
  });
});

describe('PlanningMatrixBoard interactions', () => {
  function mountBoard(hubItems: TodoItem[], over: Partial<Record<string, unknown>> = {}) {
    const handlers = { ...noopHandlers, onMove: vi.fn(), onPreview: vi.fn(), onRename: vi.fn() };
    const onMoveMany = vi.fn();
    const onRemoveMany = vi.fn();
    render(
      <MemoryRouter>
        <PlanningMatrixBoard
          hubItems={hubItems}
          groups={groups}
          focusIds={new Set()}
          handlers={handlers}
          onPlace={() => {}}
          onMoveMany={onMoveMany}
          onRemoveMany={onRemoveMany}
          {...over}
        />
      </MemoryRouter>,
    );
    return { handlers, onMoveMany, onRemoveMany };
  }
  const card = (title: string) => document.querySelector(`[data-planning-card="${title}"]`) as HTMLElement;

  it('keys 1–4 on a focused card move it; 0 sends it back to Unsorted', () => {
    const { handlers } = mountBoard([item('a'), item('b', { planImportant: true, planUrgent: true })]);
    fireEvent.keyDown(card('a'), { key: '2' });
    expect(handlers.onMove).toHaveBeenCalledWith('a', 'schedule');
    fireEvent.keyDown(card('b'), { key: '0' });
    expect(handlers.onMove).toHaveBeenCalledWith('b', 'unsorted');
    fireEvent.keyDown(card('b'), { key: '1' });
    expect(handlers.onMove).toHaveBeenCalledTimes(2);
  });

  it('selects several Unsorted cards and moves them together', () => {
    const { onMoveMany } = mountBoard([item('a'), item('b'), item('c')]);
    fireEvent.click(screen.getByLabelText('Select "a"'));
    fireEvent.click(screen.getByLabelText('Select "c"'), { shiftKey: true });
    expect(screen.getByText('3 selected')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Delegate' }));
    expect(onMoveMany).toHaveBeenCalledWith(['a', 'b', 'c'], 'delegate');
  });

  it('a key on a selected card moves the whole selection', () => {
    const { onMoveMany, handlers } = mountBoard([item('a'), item('b')]);
    fireEvent.click(screen.getByLabelText('Select all'));
    fireEvent.keyDown(card('a'), { key: '1' });
    expect(onMoveMany).toHaveBeenCalledWith(['a', 'b'], 'do');
    expect(handlers.onMove).not.toHaveBeenCalled();
  });

  it('Clear on a quadrant takes all its tasks out of Planning', () => {
    const DO = { planImportant: true, planUrgent: true };
    const { onRemoveMany } = mountBoard([item('a', DO), item('b', DO), item('c')]);
    const doFirst = screen.getByRole('region', { name: 'Do first quadrant' });
    fireEvent.click(doFirst.querySelector('.planning-quadrant__clear')!);
    expect(onRemoveMany).toHaveBeenCalledWith(['a', 'b']);
  });

  it('folds Eliminate and remembers it', () => {
    window.localStorage.removeItem('cadence.planning.eliminateCollapsed');
    mountBoard([item('e', { planImportant: false, planUrgent: false })]);
    expect(card('e')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Collapse Eliminate' }));
    expect(card('e')).toBeNull();
    expect(window.localStorage.getItem('cadence.planning.eliminateCollapsed')).toBe('1');
    cleanup();
    mountBoard([item('e', { planImportant: false, planUrgent: false })]);
    expect(card('e')).toBeNull();
    window.localStorage.removeItem('cadence.planning.eliminateCollapsed');
  });

  it('cards in the user order inside a quadrant', () => {
    mountBoard([item('x', { planOrder: 2 }), item('y', { planOrder: 1 }), item('z')]);
    const titles = [...document.querySelectorAll('.planning-matrix__unsorted [data-planning-card]')].map((el) =>
      el.getAttribute('data-planning-card'),
    );
    expect(titles).toEqual(['y', 'x', 'z']);
  });

  it('only the handle starts a drag; menus and Remove are plain buttons', () => {
    mountBoard([item('a')]);
    const handle = screen.getByRole('button', { name: 'Drag "a" to reorder or move' });
    expect(handle.getAttribute('aria-roledescription')).toBe('sortable');
    expect(card('a').getAttribute('draggable')).toBeNull();
  });

  it('shows Assign only on Delegate cards when there are people', () => {
    const delegates = [{ id: 'p1', name: 'Ayşe' }];
    const handlers = { ...noopHandlers, onDelegate: vi.fn() };
    render(
      <MemoryRouter>
        <PlanningMatrixBoard
          hubItems={[item('d', { planImportant: false, planUrgent: true }), item('u')]}
          groups={groups}
          focusIds={new Set()}
          handlers={handlers}
          onPlace={() => {}}
          onMoveMany={() => {}}
          onRemoveMany={() => {}}
          delegates={delegates}
        />
      </MemoryRouter>,
    );
    expect(screen.getAllByRole('button', { name: 'Assign' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Assign' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Ayşe/ }));
    expect(handlers.onDelegate).toHaveBeenCalledWith('d', 'p1');
  });
});

describe('PlanningTaskCard title', () => {
  it('a single click opens the editor; a double click renames in place', () => {
    vi.useFakeTimers();
    try {
      const handlers = { ...noopHandlers, onPreview: vi.fn(), onRename: vi.fn() };
      render(
        <MemoryRouter>
          <PlanningMatrixBoard hubItems={[item('a')]} groups={groups} focusIds={new Set()} handlers={handlers} onPlace={() => {}} onMoveMany={() => {}} onRemoveMany={() => {}} />
        </MemoryRouter>,
      );
      const title = screen.getByRole('button', { name: 'a' });
      fireEvent.click(title, { detail: 1 });
      vi.advanceTimersByTime(300);
      expect(handlers.onPreview).toHaveBeenCalledWith('a');

      fireEvent.click(title, { detail: 1 });
      fireEvent.click(title, { detail: 2 });
      fireEvent.doubleClick(title);
      vi.advanceTimersByTime(300);
      expect(handlers.onPreview).toHaveBeenCalledTimes(1);
      const input = screen.getByLabelText('Task title');
      fireEvent.change(input, { target: { value: 'Renamed' } });
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(handlers.onRename).toHaveBeenCalledWith('a', 'Renamed');
    } finally {
      vi.useRealTimers();
    }
  });

  it('Escape cancels a rename and an empty title is never saved', () => {
    const handlers = { ...noopHandlers, onRename: vi.fn() };
    render(
      <MemoryRouter>
        <PlanningMatrixBoard hubItems={[item('a')]} groups={groups} focusIds={new Set()} handlers={handlers} onPlace={() => {}} onMoveMany={() => {}} onRemoveMany={() => {}} />
      </MemoryRouter>,
    );
    fireEvent.doubleClick(screen.getByRole('button', { name: 'a' }));
    const input = screen.getByLabelText('Task title');
    fireEvent.change(input, { target: { value: 'Nope' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(handlers.onRename).not.toHaveBeenCalled();
    fireEvent.doubleClick(screen.getByRole('button', { name: 'a' }));
    fireEvent.change(screen.getByLabelText('Task title'), { target: { value: '   ' } });
    fireEvent.blur(screen.getByLabelText('Task title'));
    expect(handlers.onRename).not.toHaveBeenCalled();
  });
});
