import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TodoGroup, TodoItem } from '../../model';
import { PlanningMatrixBoard } from './PlanningMatrixBoard';

/** The Planning board's "How to" button and the Eisenhower matrix guide it opens. */

const AT = '2026-10-24T10:00:00.000Z';
const groups: TodoGroup[] = [{ id: 'g1', name: 'Work', sortOrder: 1, createdAt: AT }];
const item = (title: string): TodoItem =>
  ({ id: `id-${title}`, groupId: 'g1', title, status: 'todo', done: false, sortOrder: 1, createdAt: AT, updatedAt: AT, planInHub: true }) as TodoItem;

const noopHandlers = {
  onToggleFocus: () => {},
  onRemoveFromHub: () => {},
  onToggleComplete: () => {},
  onStatusChange: () => {},
  onMove: () => {},
  onPreview: () => {},
  onRename: () => {},
};

function mount() {
  render(
    <MemoryRouter>
      <PlanningMatrixBoard
        hubItems={[item('a')]}
        groups={groups}
        focusIds={new Set()}
        handlers={noopHandlers}
        onPlace={() => {}}
        onMoveMany={() => {}}
        onRemoveMany={() => {}}
        userId="user-1"
      />
    </MemoryRouter>,
  );
}

/** Stubs matchMedia so the board's narrow query (max-width: 1100px) matches or not. */
function stubWidth(narrow: boolean) {
  vi.stubGlobal('matchMedia', () => ({
    matches: narrow,
    media: '(max-width: 1100px)',
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

const howTo = () => screen.getByRole('button', { name: 'How to' });

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('Planning board: How to guide', () => {
  it.each([
    ['wide', false],
    ['narrow', true],
  ])('shows the How to button on %s windows', (_label, narrow) => {
    stubWidth(narrow);
    mount();
    expect(howTo()).toBeTruthy();
    // Layout is the one header action that narrow windows hide.
    expect(screen.queryByRole('button', { name: 'Board layout' }) === null).toBe(narrow);
  });

  it('opens the guide with the four quadrants and closes on Escape, giving focus back to the button', () => {
    mount();
    expect(screen.queryByRole('dialog')).toBeNull();
    const button = howTo();
    act(() => button.focus());
    fireEvent.click(button);

    const dialog = screen.getByRole('dialog', { name: 'How the Eisenhower matrix works' });
    // The dialog title is an h2, so the quadrant titles come right under it as h3.
    for (const name of ['Do first', 'Schedule', 'Delegate', 'Eliminate']) {
      expect(within(dialog).getByRole('heading', { name, level: 3 })).toBeTruthy();
    }
    expect(within(dialog).getByText('Important and urgent')).toBeTruthy();
    expect(within(dialog).getByText('Unsorted')).toBeTruthy();
    expect(within(dialog).getByRole('heading', { name: 'Using this page' })).toBeTruthy();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it('claims Undo only for card moves and removals, and box arranging only for wide windows', () => {
    mount();
    fireEvent.click(howTo());
    const tips = within(screen.getByRole('dialog'))
      .getAllByRole('listitem')
      .map((li) => li.textContent ?? '');

    // Moving or resizing a box works only above 1100px, where the boxes sit on the grid.
    const arrange = tips.filter((t) => /resize/.test(t));
    expect(arrange).toHaveLength(1);
    expect(arrange[0]).toMatch(/^On wide windows, drag a box by its header/);

    // The card tip claims Undo only for moving a card to another box, Remove and Clear (marking a
    // card done or cancelled also takes it out of Planning, with no Undo). Classify with AI offers
    // its own Undo, so only the card tip is checked here. Box moves and Layout changes have none.
    const cardUndo = tips.filter((t) => /card to the wrong box/.test(t));
    expect(cardUndo).toHaveLength(1);
    expect(cardUndo[0]).toMatch(/Moved a card to the wrong box, or pressed Remove or Clear by mistake\? Press Undo/);
    expect(cardUndo[0]).not.toMatch(/removed one from Planning/);
    expect(cardUndo[0]).toMatch(/Moving or resizing a box and the Layout menu have no Undo/);
  });

  it('closes from its Got it button', () => {
    mount();
    fireEvent.click(howTo());
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Got it' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
