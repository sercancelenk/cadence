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
    for (const name of ['Do first', 'Schedule', 'Delegate', 'Eliminate']) {
      expect(within(dialog).getByRole('heading', { name })).toBeTruthy();
    }
    expect(within(dialog).getByText('Important and urgent')).toBeTruthy();
    expect(within(dialog).getByText('Unsorted')).toBeTruthy();
    expect(within(dialog).getByRole('heading', { name: 'Using this page' })).toBeTruthy();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it('closes from its Got it button', () => {
    mount();
    fireEvent.click(howTo());
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Got it' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
