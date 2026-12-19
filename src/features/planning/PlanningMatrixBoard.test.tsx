import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TodoGroup, TodoItem } from '../../model';
import { PlanningMatrixBoard } from './PlanningMatrixBoard';

afterEach(cleanup);

const AT = '2026-10-24T10:00:00.000Z';
const groups: TodoGroup[] = [{ id: 'g1', name: 'Work', sortOrder: 1, createdAt: AT }];
/** Ids differ from titles on purpose, like real uuids, so a locator that mixes them up fails here. */
const idOf = (title: string) => `id-${title}`;
const item = (title: string, over: Partial<TodoItem> = {}): TodoItem =>
  ({ id: idOf(title), groupId: 'g1', title, status: 'todo', done: false, sortOrder: 1, createdAt: AT, updatedAt: AT, planInHub: true, ...over }) as TodoItem;

const noopHandlers = {
  onToggleFocus: () => {},
  onRemoveFromHub: () => {},
  onToggleComplete: () => {},
  onStatusChange: () => {},
  onMove: () => {},
  onPreview: () => {},
  onRename: () => {},
};

function board(hubItems: TodoItem[], onClassifyWithAi?: () => void, aiNeedsSetup = false, focusPanel?: ReactNode) {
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
      focusPanel={focusPanel}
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

  it('keeps the header actions (Set up AI, Layout) together in one group', () => {
    board([item('a')], undefined, true);
    const actions = screen.getByRole('link', { name: /Set up AI/ }).parentElement as HTMLElement;
    expect(actions.className).toBe('planning-matrix__actions');
    expect(within(actions).getByRole('button', { name: 'Board layout' })).toBeTruthy();
  });

  it('draws every header action with the same action class, so they share height and alignment', () => {
    board([item('a')], undefined, true);
    const setUp = screen.getByRole('link', { name: /Set up AI/ });
    const layout = screen.getByRole('button', { name: 'Board layout' });
    for (const el of [setUp, layout]) {
      expect(el.classList.contains('btn')).toBe(true);
      expect(el.classList.contains('btn--ghost')).toBe(true);
      expect(el.classList.contains('planning-matrix__action')).toBe(true);
    }
    cleanup();
    board([item('a')], () => {});
    expect(screen.getByRole('button', { name: /Classify with AI/ }).classList.contains('planning-matrix__action')).toBe(true);
  });
});

describe('PlanningMatrixBoard focus panel slot', () => {
  const FOLLOWING = Node.DOCUMENT_POSITION_FOLLOWING;

  it('puts the header first, then the focus panel, then a divider, then the boxes', () => {
    board([item('a')], undefined, true, <section aria-label="Today focus">focus</section>);
    const head = document.querySelector('.planning-matrix__head') as HTMLElement;
    const focus = screen.getByRole('region', { name: 'Today focus' });
    const divider = document.querySelector('.planning-matrix__divider') as HTMLElement;
    const boxes = document.querySelector('.planning-dashboard') as HTMLElement;
    expect(head.compareDocumentPosition(focus) & FOLLOWING).toBeTruthy();
    expect(focus.compareDocumentPosition(divider) & FOLLOWING).toBeTruthy();
    expect(divider.compareDocumentPosition(boxes) & FOLLOWING).toBeTruthy();
    // The Layout menu stays in the header, above the focus panel.
    expect(head.contains(screen.getByRole('button', { name: 'Board layout' }))).toBe(true);
    // The divider is decoration only.
    expect(divider.getAttribute('aria-hidden')).toBe('true');
  });

  it('draws no divider without a focus panel', () => {
    board([item('a')]);
    expect(document.querySelector('.planning-matrix__divider')).toBeNull();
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
  const card = (title: string) => document.querySelector(`[data-planning-title="${title}"]`) as HTMLElement;

  it('marks each card with its id and its title in separate attributes', () => {
    mountBoard([item('a')]);
    const el = card('a');
    expect(el).toBeTruthy();
    expect(el.getAttribute('data-planning-card')).toBe(idOf('a'));
    expect(el.getAttribute('data-planning-title')).toBe('a');
  });

  it('keys 1–4 on a focused card move it; 0 sends it back to Unsorted', () => {
    const { handlers } = mountBoard([item('a'), item('b', { planImportant: true, planUrgent: true })]);
    fireEvent.keyDown(card('a'), { key: '2' });
    expect(handlers.onMove).toHaveBeenCalledWith(idOf('a'), 'schedule');
    fireEvent.keyDown(card('b'), { key: '0' });
    expect(handlers.onMove).toHaveBeenCalledWith(idOf('b'), 'unsorted');
    fireEvent.keyDown(card('b'), { key: '1' });
    expect(handlers.onMove).toHaveBeenCalledTimes(2);
  });

  it('selects several Unsorted cards and moves them together', () => {
    const { onMoveMany } = mountBoard([item('a'), item('b'), item('c')]);
    fireEvent.click(screen.getByLabelText('Select "a"'));
    fireEvent.click(screen.getByLabelText('Select "c"'), { shiftKey: true });
    expect(screen.getByText('3 selected')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Delegate' }));
    expect(onMoveMany).toHaveBeenCalledWith(['a', 'b', 'c'].map(idOf), 'delegate');
  });

  it('a key on a selected card moves the whole selection', () => {
    const { onMoveMany, handlers } = mountBoard([item('a'), item('b')]);
    fireEvent.click(screen.getByLabelText('Select all'));
    fireEvent.keyDown(card('a'), { key: '1' });
    expect(onMoveMany).toHaveBeenCalledWith(['a', 'b'].map(idOf), 'do');
    expect(handlers.onMove).not.toHaveBeenCalled();
  });

  it('Clear on a quadrant takes all its tasks out of Planning', () => {
    const DO = { planImportant: true, planUrgent: true };
    const { onRemoveMany } = mountBoard([item('a', DO), item('b', DO), item('c')]);
    const doFirst = screen.getByRole('region', { name: 'Do first quadrant' });
    fireEvent.click(doFirst.querySelector('.planning-quadrant__clear')!);
    expect(onRemoveMany).toHaveBeenCalledWith(['a', 'b'].map(idOf));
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

  it('a folded Eliminate does not point aria-controls at a list that is not there', () => {
    window.localStorage.removeItem('cadence.planning.eliminateCollapsed');
    mountBoard([item('e', { planImportant: false, planUrgent: false })]);
    const expanded = screen.getByRole('button', { name: 'Collapse Eliminate' });
    const listId = expanded.getAttribute('aria-controls');
    expect(listId && document.getElementById(listId)).toBeTruthy();
    fireEvent.click(expanded);
    const folded = screen.getByRole('button', { name: 'Expand Eliminate' });
    const controls = folded.getAttribute('aria-controls');
    expect(controls === null || document.getElementById(controls) !== null).toBe(true);
    window.localStorage.removeItem('cadence.planning.eliminateCollapsed');
  });

  it('cards in the user order inside a quadrant', () => {
    mountBoard([item('x', { planOrder: 2 }), item('y', { planOrder: 1 }), item('z')]);
    const titles = [...document.querySelectorAll('[data-quadrant="unsorted"] [data-planning-title]')].map((el) =>
      el.getAttribute('data-planning-title'),
    );
    expect(titles).toEqual(['y', 'x', 'z']);
  });

  it('the grip keeps the sortable role for keyboard drag; the card is not a native HTML5 draggable', () => {
    mountBoard([item('a')]);
    const handle = screen.getByRole('button', { name: 'Drag "a" to reorder or move' });
    expect(handle.getAttribute('aria-roledescription')).toBe('sortable');
    expect(card('a').getAttribute('aria-roledescription')).toBeNull();
    expect(card('a').getAttribute('draggable')).toBeNull();
  });

  it('an Unsorted card has one checkbox, for selection; done sits in the labelled status menu', () => {
    const handlers = { ...noopHandlers, onToggleComplete: vi.fn(), onStatusChange: vi.fn() };
    mountBoard([item('a')], { handlers });
    const el = card('a');
    const boxes = within(el).getAllByRole('checkbox');
    expect(boxes).toHaveLength(1);
    expect(boxes[0].getAttribute('aria-label')).toBe('Select "a"');
    expect(boxes[0].tagName).toBe('INPUT');
    expect(within(el).queryByRole('checkbox', { name: /done/i })).toBeNull();
    expect(el.querySelector('.planning-card__check')).toBeNull();

    // Ticking the box selects; it never completes the task.
    fireEvent.click(boxes[0]);
    expect(screen.getByText('1 selected')).toBeTruthy();
    expect(handlers.onToggleComplete).not.toHaveBeenCalled();
    expect(handlers.onStatusChange).not.toHaveBeenCalled();

    // Done is a named choice in the status menu.
    fireEvent.click(within(el).getByRole('button', { name: 'Status: To do' }));
    fireEvent.click(within(el).getByRole('menuitem', { name: 'Done' }));
    expect(handlers.onStatusChange).toHaveBeenCalledWith(idOf('a'), 'done');
  });

  it('Space on a focused Unsorted card toggles its selection', () => {
    mountBoard([item('a'), item('b')]);
    fireEvent.keyDown(card('a'), { key: ' ' });
    expect(screen.getByText('1 selected')).toBeTruthy();
    expect((screen.getByLabelText('Select "a"') as HTMLInputElement).checked).toBe(true);
    fireEvent.keyDown(card('a'), { key: ' ' });
    expect(screen.getByText('Select all')).toBeTruthy();
  });

  it('a quadrant card keeps its labelled done box and has no select box', () => {
    const handlers = { ...noopHandlers, onToggleComplete: vi.fn() };
    mountBoard([item('d', { planImportant: true, planUrgent: true })], { handlers });
    const el = card('d');
    const boxes = within(el).getAllByRole('checkbox');
    expect(boxes).toHaveLength(1);
    expect(boxes[0].getAttribute('aria-label')).toBe('Mark "d" done');
    expect(within(el).queryByLabelText('Select "d"')).toBeNull();
    fireEvent.click(boxes[0]);
    expect(handlers.onToggleComplete).toHaveBeenCalledWith(idOf('d'));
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
    expect(handlers.onDelegate).toHaveBeenCalledWith(idOf('d'), 'p1');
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
      expect(handlers.onPreview).toHaveBeenCalledWith(idOf('a'));

      fireEvent.click(title, { detail: 1 });
      fireEvent.click(title, { detail: 2 });
      fireEvent.doubleClick(title);
      vi.advanceTimersByTime(300);
      expect(handlers.onPreview).toHaveBeenCalledTimes(1);
      const input = screen.getByLabelText('Task title');
      fireEvent.change(input, { target: { value: 'Renamed' } });
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(handlers.onRename).toHaveBeenCalledWith(idOf('a'), 'Renamed');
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

  it('typing a digit in the rename box edits the title and does not move the card', () => {
    const handlers = { ...noopHandlers, onMove: vi.fn(), onRename: vi.fn() };
    render(
      <MemoryRouter>
        <PlanningMatrixBoard hubItems={[item('a')]} groups={groups} focusIds={new Set()} handlers={handlers} onPlace={() => {}} onMoveMany={() => {}} onRemoveMany={() => {}} />
      </MemoryRouter>,
    );
    fireEvent.doubleClick(screen.getByRole('button', { name: 'a' }));
    const input = screen.getByLabelText('Task title');
    for (const key of ['1', '2', '0']) fireEvent.keyDown(input, { key });
    expect(handlers.onMove).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: 'a1' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(handlers.onRename).toHaveBeenCalledWith(idOf('a'), 'a1');
    expect(handlers.onMove).not.toHaveBeenCalled();
  });
});
