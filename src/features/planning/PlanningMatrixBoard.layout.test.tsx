import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TodoGroup, TodoItem } from '../../model';
import type { PlanningQuadrant } from '../../lib/planningMatrix';
import {
  PLANNING_ROW_MIN_HEIGHT,
  defaultPlanningBoardLayout,
  planningBoardLayoutKey,
  serialisePlanningBoardLayout,
  type PlanningBoardLayout,
} from '../../lib/planningBoardLayout';
import { PlanningMatrixBoard } from './PlanningMatrixBoard';

/**
 * Box layout of the Planning board: resize bars (keyboard and pointer), swapping boxes,
 * per-user persistence and reset. jsdom has no layout, so sizes that the board measures
 * come from a `getBoundingClientRect` stub where a test needs them.
 */

const AT = '2026-10-24T10:00:00.000Z';
const USER = 'user-1';
const KEY = planningBoardLayoutKey(USER);
const groups: TodoGroup[] = [{ id: 'g1', name: 'Work', sortOrder: 1, createdAt: AT }];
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

function mount(hubItems: TodoItem[] = [item('a')], userId = USER) {
  const onPlace = vi.fn();
  const view = render(
    <MemoryRouter>
      <PlanningMatrixBoard
        hubItems={hubItems}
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
  return { onPlace, ...view };
}

const stored = (): PlanningBoardLayout | null => {
  const raw = localStorage.getItem(KEY);
  return raw ? (JSON.parse(raw) as PlanningBoardLayout) : null;
};
const store = (patch: Partial<PlanningBoardLayout>) =>
  localStorage.setItem(KEY, serialisePlanningBoardLayout({ ...defaultPlanningBoardLayout(), ...patch }));

const box = (q: PlanningQuadrant) => document.querySelector<HTMLElement>(`section[data-quadrant="${q}"]`)!;
/** Which slot a box is drawn in: 0..3 grid, 4 side column. */
const slotOf = (q: PlanningQuadrant) => {
  const el = box(q);
  if (el.classList.contains('planning-matrix__side')) return 4;
  const m = /planning-matrix__slot--(\d)/.exec(el.className);
  return m ? Number(m[1]) : -1;
};
const layoutNote = () => document.querySelector('.planning-matrix__layout-note')!;
const separator = (name: string | RegExp) => screen.getByRole('separator', { name });
const gridVar = (name: string) =>
  document.querySelector<HTMLElement>('.planning-matrix__grid')!.style.getPropertyValue(name);
const layoutVar = (name: string) =>
  document.querySelector<HTMLElement>('.planning-matrix__layout')!.style.getPropertyValue(name);

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('Planning board layout: defaults', () => {
  it('draws the original layout with four resize bars', () => {
    mount();
    expect((['do', 'schedule', 'delegate', 'eliminate', 'unsorted'] as const).map(slotOf)).toEqual([0, 1, 2, 3, 4]);
    expect(screen.getAllByRole('separator')).toHaveLength(4);
    const col = separator('Resize grid columns');
    expect(col.getAttribute('aria-orientation')).toBe('vertical');
    expect(col.getAttribute('aria-valuenow')).toBe('50');
    expect(col.getAttribute('tabindex')).toBe('0');
    const top = separator('Resize top row');
    expect(top.getAttribute('aria-orientation')).toBe('horizontal');
    expect(top.hasAttribute('aria-valuenow')).toBe(false);
    expect(top.getAttribute('aria-valuetext')).toBe('Fits content');
    expect(gridVar('--plan-grid-rows')).toBe('auto 12px auto 12px');
    expect(layoutVar('--plan-layout-cols')).toBe('minmax(0, 1fr) 12px minmax(260px, 320px)');
    expect(stored()).toBeNull();
  });

  it('unreadable stored layout falls back to the default without crashing', () => {
    localStorage.setItem(KEY, '{"v":1,"slots":["do","do"');
    mount();
    expect(slotOf('unsorted')).toBe(4);
    localStorage.setItem(KEY, JSON.stringify({ v: 99, slots: ['unsorted', 'schedule', 'delegate', 'eliminate', 'do'] }));
    cleanup();
    mount();
    expect(slotOf('do')).toBe(0);
  });
});

describe('Planning board layout: keyboard resizing', () => {
  it('arrow keys, Shift, Home/End and Enter on the column bar, saved per user', () => {
    mount();
    const col = separator('Resize grid columns');
    fireEvent.keyDown(col, { key: 'ArrowRight' });
    expect(col.getAttribute('aria-valuenow')).toBe('52');
    fireEvent.keyDown(col, { key: 'ArrowLeft', shiftKey: true });
    expect(col.getAttribute('aria-valuenow')).toBe('42');
    expect(stored()?.colSplit).toBeCloseTo(0.42);
    expect(gridVar('--plan-grid-cols')).toBe('minmax(0, 420fr) 12px minmax(0, 580fr)');
    fireEvent.keyDown(col, { key: 'Home' });
    expect(col.getAttribute('aria-valuenow')).toBe('15');
    fireEvent.keyDown(col, { key: 'End' });
    expect(col.getAttribute('aria-valuenow')).toBe('85');
    // Up/Down do nothing on a vertical bar.
    fireEvent.keyDown(col, { key: 'ArrowUp' });
    expect(col.getAttribute('aria-valuenow')).toBe('85');
    fireEvent.keyDown(col, { key: 'Enter' });
    expect(col.getAttribute('aria-valuenow')).toBe('50');
    // Back at the default: nothing left to store.
    expect(stored()).toBeNull();
  });

  it('row bars start from the content height, clamp at the minimum, and double-click resets', () => {
    mount();
    const top = separator('Resize top row');
    fireEvent.keyDown(top, { key: 'ArrowDown' });
    expect(top.getAttribute('aria-valuenow')).toBe(String(PLANNING_ROW_MIN_HEIGHT + 16));
    fireEvent.keyDown(top, { key: 'ArrowUp', shiftKey: true });
    expect(top.getAttribute('aria-valuenow')).toBe(String(PLANNING_ROW_MIN_HEIGHT));
    expect(gridVar('--plan-grid-rows')).toBe(`${PLANNING_ROW_MIN_HEIGHT}px 12px auto 12px`);
    expect(box('do').className).toContain('planning-matrix__slot--fixed');
    expect(box('delegate').className).not.toContain('planning-matrix__slot--fixed');

    const bottom = separator('Resize bottom row');
    fireEvent.keyDown(bottom, { key: 'End' });
    expect(bottom.getAttribute('aria-valuenow')).toBe('1600');
    expect(stored()?.rows).toEqual([PLANNING_ROW_MIN_HEIGHT, 1600]);

    fireEvent.doubleClick(top);
    expect(top.hasAttribute('aria-valuenow')).toBe(false);
    expect(stored()?.rows).toEqual([null, 1600]);
  });

  it('the side bar: moving it towards the side column narrows it; the minimum is 240px', () => {
    mount();
    const side = separator(/Resize side column/);
    expect(side.getAttribute('aria-label')).toBe('Resize side column (Unsorted)');
    fireEvent.keyDown(side, { key: 'ArrowLeft' });
    expect(side.getAttribute('aria-valuenow')).toBe('336');
    expect(layoutVar('--plan-layout-cols')).toBe('minmax(0, 1fr) 12px minmax(240px, 336px)');
    fireEvent.keyDown(side, { key: 'ArrowRight', shiftKey: true });
    expect(side.getAttribute('aria-valuenow')).toBe('272');
    fireEvent.keyDown(side, { key: 'Home' });
    expect(side.getAttribute('aria-valuenow')).toBe('240');
    fireEvent.keyDown(side, { key: 'Enter' });
    expect(side.hasAttribute('aria-valuenow')).toBe(false);
    expect(side.getAttribute('aria-valuetext')).toBe('Default width');
  });
});

/** Fixed sizes for the boxes (and the layout) so pointer drags have something to measure. */
function stubRects(rects: Partial<Record<PlanningQuadrant | 'layout', { x: number; y: number; w: number; h: number }>>) {
  const original = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const q = this.matches('section[data-quadrant]') ? (this.getAttribute('data-quadrant') as PlanningQuadrant) : null;
    const r = q ? rects[q] : this.classList.contains('planning-matrix__layout') ? rects.layout : undefined;
    if (!r) return original.call(this);
    return { x: r.x, y: r.y, width: r.w, height: r.h, top: r.y, left: r.x, right: r.x + r.w, bottom: r.y + r.h, toJSON: () => ({}) } as DOMRect;
  };
  return () => {
    Element.prototype.getBoundingClientRect = original;
  };
}

function pointerEvent(type: string, x: number, y: number) {
  const ev = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons: type === 'pointerup' ? 0 : 1 });
  Object.defineProperty(ev, 'isPrimary', { value: true });
  Object.defineProperty(ev, 'pointerId', { value: 1 });
  Object.defineProperty(ev, 'pointerType', { value: 'mouse' });
  return ev;
}
const pointer = (type: string, target: EventTarget, x: number, y: number) =>
  act(() => {
    target.dispatchEvent(pointerEvent(type, x, y));
  });

describe('Planning board layout: pointer resizing', () => {
  let restore: (() => void) | null = null;
  afterEach(() => restore?.());

  it('drags the column bar; stores only on release; keeps each column at least 240px', () => {
    restore = stubRects({ do: { x: 0, y: 0, w: 300, h: 200 }, schedule: { x: 312, y: 0, w: 300, h: 200 } });
    mount();
    const col = separator('Resize grid columns');
    pointer('pointerdown', col, 306, 100);
    pointer('pointermove', window, 366, 100);
    expect(col.getAttribute('aria-valuenow')).toBe('60');
    expect(stored()).toBeNull();
    expect(document.body.classList.contains('planning-resizing')).toBe(true);
    pointer('pointerup', window, 366, 100);
    expect(stored()?.colSplit).toBeCloseTo(0.6);
    expect(document.body.classList.contains('planning-resizing')).toBe(false);

    // 600px of columns: a column cannot go below 240px (40%).
    pointer('pointerdown', col, 366, 100);
    pointer('pointermove', window, 0, 100);
    pointer('pointerup', window, 0, 100);
    expect(col.getAttribute('aria-valuenow')).toBe('40');
  });

  it('Escape during a drag puts the size back and stores nothing', () => {
    restore = stubRects({ do: { x: 0, y: 0, w: 300, h: 180 }, schedule: { x: 312, y: 0, w: 300, h: 220 } });
    mount();
    const top = separator('Resize top row');
    pointer('pointerdown', top, 100, 226);
    pointer('pointermove', window, 100, 326);
    // Starts from the taller box of the row.
    expect(top.getAttribute('aria-valuenow')).toBe('320');
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(top.hasAttribute('aria-valuenow')).toBe(false);
    pointer('pointermove', window, 100, 500);
    expect(top.hasAttribute('aria-valuenow')).toBe(false);
    expect(stored()).toBeNull();
  });

  it('the side bar leaves the grid room for two 240px columns', () => {
    restore = stubRects({ layout: { x: 0, y: 0, w: 1100, h: 600 }, unsorted: { x: 780, y: 0, w: 320, h: 600 } });
    mount();
    const side = separator(/Resize side column/);
    pointer('pointerdown', side, 774, 100);
    pointer('pointermove', window, 0, 100);
    pointer('pointerup', window, 0, 100);
    // 1100 - 12 - (240 * 2 + 12) = 596
    expect(side.getAttribute('aria-valuenow')).toBe('596');
    expect(stored()?.sideWidth).toBe(596);
  });
});

describe('Planning board layout: rearranging boxes', () => {
  it('swaps a quadrant with the side column from the box menu, announces it and keeps focus', () => {
    mount([item('a'), item('b', { planImportant: true, planUrgent: true })]);
    fireEvent.click(screen.getByRole('button', { name: 'Move Do first box' }));
    const menu = screen.getByRole('menu', { name: /Move the Do first box/ });
    expect(within(menu).getAllByRole('menuitem').map((b) => b.textContent)).toEqual([
      'Swap with Scheduletop right',
      'Swap with Delegatebottom left',
      'Swap with Eliminatebottom right',
      'Swap with Unsortedside column',
    ]);
    fireEvent.click(within(menu).getByRole('menuitem', { name: /Swap with Unsorted/ }));

    expect(slotOf('do')).toBe(4);
    expect(slotOf('unsorted')).toBe(0);
    expect(layoutNote().textContent).toContain('Do first moved to side column. Unsorted moved to top left.');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Move Do first box' }));
    expect(stored()?.slots).toEqual(['unsorted', 'schedule', 'delegate', 'eliminate', 'do']);
    // Cards travel with their box; the Unsorted toolbar too.
    expect(within(box('do')).getByText('b')).toBeTruthy();
    expect(within(box('unsorted')).getByRole('toolbar', { name: 'Unsorted selection' })).toBeTruthy();
    expect(separator(/Resize side column/).getAttribute('aria-label')).toBe('Resize side column (Do first)');
  });

  it('puts the side column on the left and back, and Reset layout restores everything', () => {
    store({ slots: ['schedule', 'do', 'delegate', 'eliminate', 'unsorted'], colSplit: 0.7, rows: [300, null], sideWidth: 400 });
    mount();
    expect(slotOf('schedule')).toBe(0);

    const layoutMenu = () => screen.getByRole('button', { name: 'Board layout' });
    fireEvent.click(layoutMenu());
    fireEvent.click(screen.getByRole('menuitem', { name: 'Side column on the left' }));
    const children = [...document.querySelector('.planning-matrix__layout')!.children];
    expect(children[0]).toBe(box('unsorted'));
    expect(children[2].classList.contains('planning-matrix__grid')).toBe(true);
    expect(layoutVar('--plan-layout-cols')).toBe('minmax(240px, 400px) 12px minmax(0, 1fr)');
    expect(layoutNote().textContent).toContain('Side column moved to the left.');

    fireEvent.click(layoutMenu());
    fireEvent.click(screen.getByRole('menuitem', { name: 'Reset layout' }));
    expect((['do', 'schedule', 'delegate', 'eliminate', 'unsorted'] as const).map(slotOf)).toEqual([0, 1, 2, 3, 4]);
    expect(stored()).toBeNull();
    fireEvent.click(layoutMenu());
    expect((screen.getByRole('menuitem', { name: 'Reset layout' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('Planning board layout: persistence', () => {
  it('reads the layout of the signed-in user only', () => {
    store({ slots: ['unsorted', 'schedule', 'delegate', 'eliminate', 'do'], side: 'start' });
    mount([item('a')], USER);
    expect(slotOf('do')).toBe(4);
    cleanup();
    mount([item('a')], 'someone-else');
    expect(slotOf('do')).toBe(0);
  });

  it('round-trips through storage across a remount', () => {
    mount();
    fireEvent.keyDown(separator('Resize grid columns'), { key: 'ArrowRight', shiftKey: true });
    fireEvent.click(screen.getByRole('button', { name: 'Move Eliminate box' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Swap with Do first/ }));
    cleanup();
    mount();
    expect(slotOf('eliminate')).toBe(0);
    expect(slotOf('do')).toBe(3);
    expect(separator('Resize grid columns').getAttribute('aria-valuenow')).toBe('60');
  });

  it('without a user id the layout works in memory and nothing is stored', () => {
    mount([item('a')], '');
    fireEvent.keyDown(separator('Resize grid columns'), { key: 'ArrowRight' });
    expect(separator('Resize grid columns').getAttribute('aria-valuenow')).toBe('52');
    expect(localStorage.length).toBe(0);
  });
});
