import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TodoGroup, TodoItem } from '../../model';
import type { PlanningQuadrant } from '../../lib/planningMatrix';
import {
  movePlanningBox,
  planningBoardLayoutKey,
  planningPresetLayout,
  serialisePlanningBoardLayout,
  type PlanningBoxes,
} from '../../lib/planningBoardLayout';
import { PlanningMatrixBoard } from './PlanningMatrixBoard';

/**
 * Box layout of the Planning board without a pointer: the keyboard grip (move with the
 * arrows, resize with Shift and the arrows), the Layout menu's presets and reset, per-user
 * persistence and the stacked layout of narrow windows. Pointer moves and resizes are in
 * PlanningMatrixBoard.drag.test.tsx.
 */

const AT = '2026-10-24T10:00:00.000Z';
const USER = 'user-1';
const KEY = planningBoardLayoutKey(USER);
const groups: TodoGroup[] = [{ id: 'g1', name: 'Work', sortOrder: 1, createdAt: AT }];
const item = (title: string, over: Partial<TodoItem> = {}): TodoItem =>
  ({ id: `id-${title}`, groupId: 'g1', title, status: 'todo', done: false, sortOrder: 1, createdAt: AT, updatedAt: AT, planInHub: true, ...over }) as TodoItem;

const noopHandlers = {
  onToggleFocus: () => {},
  onRemoveFromHub: () => {},
  onToggleComplete: () => {},
  onStatusChange: () => {},
  onMove: () => {},
  onPreview: () => {},
  onRename: () => {},
};

function mount(userId = USER) {
  const onPlace = vi.fn();
  render(
    <MemoryRouter>
      <PlanningMatrixBoard
        hubItems={[item('a')]}
        groups={groups}
        focusIds={new Set()}
        handlers={noopHandlers}
        onPlace={onPlace}
        onMoveMany={() => {}}
        onRemoveMany={() => {}}
        userId={userId}
      />
    </MemoryRouter>,
  );
  return { onPlace };
}

const section = (q: PlanningQuadrant) => document.querySelector<HTMLElement>(`section[data-quadrant="${q}"]`)!;
function placement(q: PlanningQuadrant): [string, string] {
  const style = section(q).style;
  return [style.getPropertyValue('--plan-col'), style.getPropertyValue('--plan-row')];
}
const storedBoxes = (userId = USER) => {
  const raw = localStorage.getItem(planningBoardLayoutKey(userId));
  return raw ? (JSON.parse(raw) as { boxes: PlanningBoxes }).boxes : null;
};
const layoutNote = () => document.querySelector('.planning-matrix__layout-note')!.textContent ?? '';
const grip = (title: string) => screen.getByRole('button', { name: `Move or resize ${title} box` });
const press = (el: HTMLElement, key: string, shiftKey = false) => fireEvent.keyDown(el, { key, shiftKey });
const domOrder = () => [...document.querySelectorAll('section[data-quadrant]')].map((el) => el.getAttribute('data-quadrant'));
const pickUp = (title: string) => {
  const g = grip(title);
  act(() => g.focus());
  press(g, ' ');
  return g;
};

/** Stubs matchMedia so the board's narrow query (max-width: 1100px) matches or not. */
function stubWidth(narrow: boolean) {
  const listeners = new Set<() => void>();
  const mq = {
    get matches() {
      return narrow;
    },
    media: '(max-width: 1100px)',
    addEventListener: (_: string, fn: () => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
  };
  vi.stubGlobal('matchMedia', () => mq);
  return (next: boolean) => {
    narrow = next;
    act(() => listeners.forEach((fn) => fn()));
  };
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('Planning board layout: defaults', () => {
  it('draws the classic layout on the 12-column grid, with a grip and three resize handles per box', () => {
    mount();
    expect(placement('do')).toEqual(['1 / span 4', '1 / span 9']);
    expect(placement('schedule')).toEqual(['5 / span 4', '1 / span 9']);
    expect(placement('delegate')).toEqual(['1 / span 4', '10 / span 9']);
    expect(placement('eliminate')).toEqual(['5 / span 4', '10 / span 9']);
    expect(placement('unsorted')).toEqual(['9 / span 4', '1 / span 18']);
    // Reading order: top to bottom, then left to right.
    expect(domOrder()).toEqual(['do', 'schedule', 'unsorted', 'delegate', 'eliminate']);
    expect(document.querySelectorAll('.planning-resize')).toHaveLength(15);
    expect(grip('Do first').getAttribute('aria-describedby')).toBe('planning-box-drag-help');
    // No splitters any more, and nothing stored for the default.
    expect(screen.queryAllByRole('separator')).toHaveLength(0);
    expect(storedBoxes()).toBeNull();
  });

  it('unreadable or old stored layouts fall back to the default without crashing', () => {
    localStorage.setItem(KEY, '{"v":2,"boxes":{"do":');
    mount();
    expect(placement('do')).toEqual(['1 / span 4', '1 / span 9']);
    cleanup();
    // The unreleased v1 key is not read.
    localStorage.setItem(`cadence.planning.boardLayout.v1:${USER}`, JSON.stringify({ v: 1, slots: ['unsorted', 'schedule', 'delegate', 'eliminate', 'do'] }));
    mount();
    expect(placement('unsorted')).toEqual(['9 / span 4', '1 / span 18']);
  });
});

describe('Planning board layout: keyboard', () => {
  it('Space picks up, arrows move one cell (others make room), Enter drops, saves and keeps focus', () => {
    const { onPlace } = mount();
    const g = pickUp('Do first');
    expect(g.getAttribute('aria-pressed')).toBe('true');
    expect(layoutNote()).toContain('Picked up Do first box: column 1, row 1, 4 columns wide, 9 rows tall.');
    expect(section('do').classList.contains('planning-quadrant--resizing')).toBe(true);
    // Lifted is the pointer's look (a box following the pointer), not the keyboard's.
    expect(section('do').classList.contains('planning-quadrant--lifted')).toBe(false);

    press(g, 'ArrowRight');
    expect(placement('do')).toEqual(['2 / span 4', '1 / span 9']);
    expect(layoutNote()).toBe('Do first: column 2, row 1, 4 columns wide, 9 rows tall.');
    // Schedule (overlapped) went down; nothing is stored yet.
    expect(placement('schedule')[1]).toBe('10 / span 9');
    expect(storedBoxes()).toBeNull();
    press(g, 'ArrowLeft');
    expect(placement('schedule')).toEqual(['5 / span 4', '1 / span 9']);
    // Down skips rows that change nothing: one press takes it under Delegate.
    press(g, 'ArrowDown');
    expect(placement('do')).toEqual(['1 / span 4', '10 / span 9']);
    expect(placement('delegate')).toEqual(['1 / span 4', '1 / span 9']);
    press(g, 'Enter');

    expect(storedBoxes()?.do).toEqual({ x: 0, y: 9, w: 4, h: 9 });
    expect(layoutNote()).toContain('Do first box placed: column 1, row 10, 4 columns wide, 9 rows tall.');
    expect(document.activeElement).toBe(grip('Do first'));
    expect(grip('Do first').getAttribute('aria-pressed')).toBe('false');
    // The stored order is the new reading order.
    expect(domOrder()).toEqual(['delegate', 'schedule', 'unsorted', 'do', 'eliminate']);
    expect(onPlace).not.toHaveBeenCalled();
  });

  it('Shift and the arrows resize; the limits are announced', () => {
    mount();
    const g = pickUp('Schedule');
    press(g, 'ArrowRight', true);
    press(g, 'ArrowDown', true);
    expect(placement('schedule')).toEqual(['5 / span 5', '1 / span 10']);
    expect(layoutNote()).toBe('Schedule: column 5, row 1, 5 columns wide, 10 rows tall.');
    // Unsorted, overlapped by the wider box, went down.
    expect(placement('unsorted')[1]).toBe('11 / span 18');
    for (let i = 0; i < 6; i++) press(g, 'ArrowLeft', true);
    expect(placement('schedule')[0]).toBe('5 / span 3');
    expect(layoutNote()).toBe('Schedule box cannot get any narrower.');
    press(g, ' ');
    expect(storedBoxes()?.schedule).toEqual({ x: 4, y: 0, w: 3, h: 10 });

    const u = pickUp('Unsorted');
    press(u, 'ArrowRight');
    expect(layoutNote()).toBe('Unsorted box cannot move further that way.');
  });

  it('Escape cancels, leaving the grip cancels, and dropping in place stores nothing', () => {
    mount();
    const g = pickUp('Delegate');
    press(g, 'ArrowRight');
    expect(placement('delegate')[0]).toBe('2 / span 4');
    press(g, 'Escape');
    expect(placement('delegate')).toEqual(['1 / span 4', '10 / span 9']);
    expect(layoutNote()).toContain('Cancelled. Delegate box stays where it was.');

    press(g, ' ');
    press(g, 'ArrowRight');
    act(() => g.blur());
    expect(placement('delegate')).toEqual(['1 / span 4', '10 / span 9']);
    expect(g.getAttribute('aria-pressed')).toBe('false');

    act(() => g.focus());
    press(g, ' ');
    press(g, 'ArrowRight');
    press(g, 'ArrowLeft');
    press(g, 'Enter');
    expect(layoutNote()).toContain('Dropped in place.');
    expect(storedBoxes()).toBeNull();
  });

  it('a folded box: Shift+Up/Down say it is folded and change nothing; notes give the drawn size', () => {
    localStorage.setItem('cadence.planning.eliminateCollapsed', '1');
    mount();
    const g = pickUp('Eliminate');
    expect(layoutNote()).toContain('Picked up Eliminate box: column 5, row 10, 4 columns wide, folded.');
    press(g, 'ArrowDown', true);
    expect(layoutNote()).toBe('Eliminate box is folded: expand it to change its height.');
    expect(placement('eliminate')).toEqual(['5 / span 4', '10 / span 2']);
    press(g, 'ArrowUp', true);
    expect(layoutNote()).toBe('Eliminate box is folded: expand it to change its height.');
    press(g, 'ArrowRight', true);
    expect(layoutNote()).toBe('Eliminate: column 5, row 10, 5 columns wide, folded.');
    expect(placement('eliminate')).toEqual(['5 / span 5', '10 / span 2']);
    press(g, 'Enter');
    expect(storedBoxes()?.eliminate).toEqual({ x: 4, y: 9, w: 5, h: 9 });
  });

  it('a held Space/Enter (auto-repeat) does not drop the box it just picked up', () => {
    mount();
    const g = pickUp('Do first');
    fireEvent.keyDown(g, { key: ' ', repeat: true });
    fireEvent.keyDown(g, { key: 'Enter', repeat: true });
    expect(g.getAttribute('aria-pressed')).toBe('true');
  });

  it('a screen-reader click (detail 0) picks up and drops like Space; a mouse click does nothing', () => {
    mount();
    const g = grip('Do first');
    act(() => g.focus());
    fireEvent.click(g, { detail: 1 });
    expect(g.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(g, { detail: 0 });
    expect(g.getAttribute('aria-pressed')).toBe('true');
    press(g, 'ArrowRight');
    fireEvent.click(grip('Do first'), { detail: 0 });
    expect(storedBoxes()?.do.x).toBe(1);
  });

  it("Space's own synthetic click after the key does not toggle the move a second time", () => {
    vi.useFakeTimers();
    try {
      mount();
      const g = pickUp('Do first');
      fireEvent.keyUp(g, { key: ' ' });
      fireEvent.click(g, { detail: 0 });
      expect(g.getAttribute('aria-pressed')).toBe('true');
      act(() => vi.runAllTimers());
      fireEvent.click(g, { detail: 0 });
      expect(g.getAttribute('aria-pressed')).toBe('false');
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the moved box in view', () => {
    const scroll = vi.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scroll;
    try {
      mount();
      const g = pickUp('Do first');
      press(g, 'ArrowDown');
      expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
      expect(scroll.mock.contexts.at(-1)).toBe(section('do'));
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });
});

describe('Planning board layout: Layout menu', () => {
  const openMenu = () => fireEvent.click(screen.getByRole('button', { name: 'Board layout' }));

  it('2 per row, 3 per row, Classic, and Reset layout; the current preset is checked', () => {
    mount();
    openMenu();
    expect(screen.getByRole('menuitemradio', { name: 'Classic: 2×2 + side column' }).getAttribute('aria-checked')).toBe('true');
    expect((screen.getByRole('menuitem', { name: 'Reset layout' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('menuitemradio', { name: '2 per row' }));
    expect(placement('do')).toEqual(['1 / span 6', '1 / span 9']);
    expect(placement('unsorted')).toEqual(['1 / span 12', '19 / span 9']);
    expect(storedBoxes()).toEqual(planningPresetLayout('two').boxes);
    expect(layoutNote()).toBe('Boxes arranged: 2 per row.');

    openMenu();
    fireEvent.click(screen.getByRole('menuitemradio', { name: '3 per row' }));
    expect(placement('delegate')).toEqual(['9 / span 4', '1 / span 9']);
    expect(domOrder()).toEqual(['do', 'schedule', 'delegate', 'eliminate', 'unsorted']);

    openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Reset layout' }));
    expect(placement('unsorted')).toEqual(['9 / span 4', '1 / span 18']);
    expect(storedBoxes()).toBeNull();
    expect(layoutNote()).toBe('Board layout reset to the default.');
  });
});

describe('Planning board layout: persistence', () => {
  it('reads the layout of the signed-in user only', () => {
    localStorage.setItem(planningBoardLayoutKey('someone-else'), serialisePlanningBoardLayout(planningPresetLayout('three')));
    mount();
    expect(placement('delegate')).toEqual(['1 / span 4', '10 / span 9']);
  });

  it('round-trips through storage across a remount', () => {
    mount();
    const g = pickUp('Unsorted');
    press(g, 'ArrowLeft', true);
    press(g, 'Enter');
    cleanup();
    mount();
    expect(placement('unsorted')).toEqual(['9 / span 3', '1 / span 18']);
    expect(storedBoxes()?.unsorted).toEqual({ x: 8, y: 0, w: 3, h: 18 });
  });

  it('without a user id the layout works in memory and nothing is stored', () => {
    mount('');
    const g = pickUp('Do first');
    press(g, 'ArrowRight');
    press(g, 'Enter');
    expect(placement('do')[0]).toBe('2 / span 4');
    expect(localStorage.length).toBe(0);
  });
});

describe('Planning board layout: narrow windows', () => {
  it('stacks the boxes in reading order with no grip or handles, and keeps the saved layout', () => {
    const saved = movePlanningBox(planningPresetLayout('three'), 'unsorted', 0, 0);
    localStorage.setItem(KEY, serialisePlanningBoardLayout(saved));
    const setNarrow = stubWidth(true);
    mount();
    // Unsorted (8 wide) took the top left, pushing Do first and Schedule under it.
    expect(domOrder()).toEqual(['unsorted', 'delegate', 'do', 'schedule', 'eliminate']);
    expect(screen.queryByRole('button', { name: /Move or resize/ })).toBeNull();
    expect(document.querySelector('.planning-resize')).toBeNull();
    expect(document.querySelector('.planning-quadrant__head--draggable')).toBeNull();
    // Stacked boxes follow only the layout's reading order, not its columns or sizes, so its menu is not
    // drawn (nor focusable) here.
    expect(screen.queryByRole('button', { name: 'Board layout' })).toBeNull();
    expect(storedBoxes()).toEqual(saved.boxes);

    // Wide again: the saved sizes are used, and the grip and the Layout menu are back.
    setNarrow(false);
    expect(grip('Unsorted')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Board layout' })).toBeTruthy();
    expect(placement('unsorted')).toEqual(['1 / span 8', '1 / span 9']);
  });

  it('a box picked up with the keyboard is put back when the window turns narrow', () => {
    const setNarrow = stubWidth(false);
    mount();
    const g = pickUp('Do first');
    press(g, 'ArrowRight');
    setNarrow(true);
    expect(layoutNote()).toBe('Cancelled. Do first box stays where it was: the window is too narrow to arrange boxes.');
    setNarrow(false);
    expect(placement('do')).toEqual(['1 / span 4', '1 / span 9']);
    expect(storedBoxes()).toBeNull();
  });
});

describe('Card menus inside a scrolling box', () => {
  /** Stubs the card list's top at 100px and every menu's top at `menuTop`. */
  function stubMenuGeometry(menuTop: number) {
    const original = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      const top = this.getAttribute('role') === 'menu' ? menuTop : this.classList.contains('planning-quadrant__list') ? 100 : 0;
      return { x: 0, y: top, top, left: 0, right: 200, bottom: top + 100, width: 200, height: 100, toJSON: () => ({}) } as DOMRect;
    };
    return () => {
      Element.prototype.getBoundingClientRect = original;
    };
  }

  it('opens downwards when the list would cut it off above, upwards otherwise', () => {
    const restore = stubMenuGeometry(40);
    try {
      mount();
      fireEvent.click(screen.getByRole('button', { name: 'Move' }));
      expect(screen.getByRole('menu', { name: 'Move to a quadrant' }).classList.contains('planning-card__menu--down')).toBe(true);
    } finally {
      restore();
    }
    cleanup();
    const restoreBelow = stubMenuGeometry(160);
    try {
      mount();
      fireEvent.click(screen.getByRole('button', { name: 'Move' }));
      expect(screen.getByRole('menu', { name: 'Move to a quadrant' }).classList.contains('planning-card__menu--down')).toBe(false);
    } finally {
      restoreBelow();
    }
  });
});
