import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TodoGroup, TodoItem } from '../../model';
import type { PlanningQuadrant } from '../../lib/planningMatrix';
import { defaultPlanningBoardLayout, planningBoardLayoutKey, serialisePlanningBoardLayout } from '../../lib/planningBoardLayout';
import { PlanningMatrixBoard } from './PlanningMatrixBoard';

/**
 * Pointer drags through dnd-kit in jsdom. jsdom has no layout, so `getBoundingClientRect`
 * is replaced by a small fixed layout: four quadrants in a 2x2 grid with the Unsorted column
 * to their right (as on a wide window), and each card a 50px row inside its quadrant.
 * This checks the board's drag logic (sensor, collision detection, live preview and the
 * final placement), not real browser layout.
 */

const AT = '2026-10-24T10:00:00.000Z';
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

type Box = { x: number; y: number; w: number; h: number };
const SECTIONS: Record<PlanningQuadrant, Box> = {
  do: { x: 0, y: 0, w: 300, h: 200 },
  schedule: { x: 310, y: 0, w: 300, h: 200 },
  delegate: { x: 0, y: 210, w: 300, h: 200 },
  eliminate: { x: 310, y: 210, w: 300, h: 200 },
  unsorted: { x: 620, y: 0, w: 300, h: 420 },
};
/** The geometry in use; a test that rearranges the boxes swaps in its own. */
let current: Record<PlanningQuadrant, Box> = SECTIONS;
const CARD_TOP = 60;
const CARD_H = 50;
const CARD_GAP = 8;

function toRect({ x, y, w, h }: Box): DOMRect {
  return { x, y, width: w, height: h, top: y, left: x, right: x + w, bottom: y + h, toJSON: () => ({}) } as DOMRect;
}

function layoutOf(el: Element): Box {
  const section = el.closest('section[data-quadrant]');
  const q = section?.getAttribute('data-quadrant') as PlanningQuadrant | undefined;
  const li = el.closest('li.planning-quadrant__item');
  if (section && q && el === section) return current[q];
  if (section && q && li) {
    const s = current[q];
    const index = [...section.querySelectorAll('li.planning-quadrant__item')].indexOf(li);
    const row = { x: s.x + 10, y: s.y + CARD_TOP + index * (CARD_H + CARD_GAP), w: s.w - 20, h: CARD_H };
    if (el.classList.contains('planning-card__handle')) return { x: row.x + 6, y: row.y + 6, w: 16, h: 16 };
    return row;
  }
  // The drag overlay and anything else: a card-sized box at the origin.
  return { x: 0, y: 0, w: 280, h: CARD_H };
}

let restoreRect: (() => void) | null = null;
beforeEach(() => {
  const original = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function (this: Element) {
    return toRect(layoutOf(this));
  };
  restoreRect = () => {
    Element.prototype.getBoundingClientRect = original;
  };
});
afterEach(() => {
  cleanup();
  restoreRect?.();
  current = SECTIONS;
  localStorage.clear();
});

function pointerEvent(type: string, x: number, y: number, pointerType = 'mouse') {
  const ev = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons: type === 'pointerup' ? 0 : 1 });
  Object.defineProperty(ev, 'isPrimary', { value: true });
  Object.defineProperty(ev, 'pointerId', { value: 1 });
  Object.defineProperty(ev, 'pointerType', { value: pointerType });
  return ev;
}

/** One event, with React (and dnd-kit's effects) fully caught up afterwards. */
function pointer(type: string, target: EventTarget, x: number, y: number, pointerType = 'mouse') {
  act(() => {
    target.dispatchEvent(pointerEvent(type, x, y, pointerType));
  });
}

/** One touch event at (x, y), with React caught up afterwards. */
function touch(type: 'touchStart' | 'touchMove' | 'touchEnd', target: EventTarget, x: number, y: number) {
  const point = { clientX: x, clientY: y, pageX: x, pageY: y, identifier: 0, target };
  const touches = type === 'touchEnd' ? [] : [point];
  act(() => {
    fireEvent[type](target as Element, { touches, changedTouches: [point] });
  });
}

/** dnd-kit renders the overlay copy of the card only once a drag has started. */
const dragOverlay = () => document.querySelector('.planning-card--overlay');
const cardOf = (title: string) => document.querySelector(`[data-planning-title="${title}"]:not(.planning-card--overlay)`) as HTMLElement;

const centre = (b: Box) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

/**
 * Presses `grab` (the handle unless given), moves past the 5px activation distance, then
 * walks to `to` in steps.
 */
function drag(title: string, to: { x: number; y: number }, steps = 12, grab?: Element) {
  const source = grab ?? screen.getByRole('button', { name: `Drag "${title}" to reorder or move` });
  const from = centre(layoutOf(source));
  pointer('pointerdown', source, from.x, from.y);
  pointer('pointermove', document, from.x + 8, from.y + 8);
  for (let i = 1; i <= steps; i++) {
    pointer('pointermove', document, from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps);
  }
  pointer('pointerup', document, to.x, to.y);
}

function mount(hubItems: TodoItem[], handlerOverrides: Partial<typeof noopHandlers> = {}, userId?: string) {
  const onPlace = vi.fn();
  const onRemoveMany = vi.fn();
  const handlers = { ...noopHandlers, ...handlerOverrides };
  render(
    <MemoryRouter>
      <PlanningMatrixBoard
        hubItems={hubItems}
        groups={groups}
        focusIds={new Set()}
        handlers={handlers}
        onPlace={onPlace}
        onMoveMany={() => {}}
        onRemoveMany={onRemoveMany}
        userId={userId}
      />
    </MemoryRouter>,
  );
  return { onPlace, onRemoveMany };
}

describe('PlanningMatrixBoard pointer drag (jsdom layout stub)', () => {
  it('drags an Unsorted card by its handle into an empty Do first, crossing Schedule on the way', () => {
    const { onPlace } = mount([item('a'), item('b'), item('c')]);
    drag('a', centre(SECTIONS.do));
    expect(onPlace).toHaveBeenCalledTimes(1);
    expect(onPlace).toHaveBeenCalledWith(idOf('a'), 'do', 0);
  });

  it('jumping straight into the middle of Do first and releasing there drops it', () => {
    const { onPlace } = mount([item('a')]);
    drag('a', centre(SECTIONS.do), 1);
    expect(onPlace).toHaveBeenCalledWith(idOf('a'), 'do', 0);
  });

  it('a release that comes before React has rendered the last move still lands where the preview was', () => {
    const { onPlace } = mount([item('a')]);
    const handle = screen.getByRole('button', { name: 'Drag "a" to reorder or move' });
    const from = centre(layoutOf(handle));
    pointer('pointerdown', handle, from.x, from.y);
    pointer('pointermove', document, from.x + 8, from.y + 8);
    const schedule = centre(SECTIONS.schedule);
    pointer('pointermove', document, schedule.x, schedule.y);
    pointer('pointermove', document, schedule.x - 10, schedule.y);
    // The last move (into Do first) and the release arrive in one task, as a fast flick can.
    const target = centre(SECTIONS.do);
    act(() => {
      document.dispatchEvent(pointerEvent('pointermove', target.x, target.y));
      document.dispatchEvent(pointerEvent('pointerup', target.x, target.y));
    });
    // dnd-kit only knows the last rendered "over" (Schedule), so that is where it goes;
    // what matters is that the drop is not lost.
    expect(onPlace).toHaveBeenCalledTimes(1);
    expect(onPlace.mock.calls[0][0]).toBe(idOf('a'));
  });

  it('reorders inside a quadrant: dropping on the top half of the first card puts it first', () => {
    const DO = { planImportant: true, planUrgent: true };
    const { onPlace } = mount([item('a', { ...DO, planOrder: 1 }), item('b', { ...DO, planOrder: 2 })]);
    const s = SECTIONS.do;
    drag('b', { x: s.x + 50, y: s.y + CARD_TOP + 4 });
    expect(onPlace).toHaveBeenCalledWith(idOf('b'), 'do', 0);
  });

  it('a drop outside every quadrant places nothing', () => {
    const { onPlace } = mount([item('a')]);
    drag('a', { x: 2000, y: 2000 });
    expect(onPlace).not.toHaveBeenCalled();
  });

  it('still drags across boxes after the user swapped Do first into the side column', () => {
    localStorage.setItem(
      planningBoardLayoutKey('u1'),
      serialisePlanningBoardLayout({
        ...defaultPlanningBoardLayout(),
        slots: ['unsorted', 'schedule', 'delegate', 'eliminate', 'do'],
      }),
    );
    // Drawn where the swapped layout puts them: Unsorted top left, Do first in the side column.
    current = { ...SECTIONS, unsorted: SECTIONS.do, do: SECTIONS.unsorted };
    const DO = { planImportant: true, planUrgent: true };
    const { onPlace } = mount([item('a'), item('b'), item('d', DO)], {}, 'u1');
    expect(document.querySelector('section[data-quadrant="do"]')?.classList.contains('planning-matrix__side')).toBe(true);
    drag('a', { x: current.do.x + 50, y: current.do.y + CARD_TOP + CARD_H + 20 });
    expect(onPlace).toHaveBeenCalledTimes(1);
    expect(onPlace).toHaveBeenCalledWith(idOf('a'), 'do', 1);
    onPlace.mockClear();
    // And back from the side column into a grid quadrant.
    drag('d', { x: current.schedule.x + 150, y: current.schedule.y + 100 });
    expect(onPlace).toHaveBeenCalledWith(idOf('d'), 'schedule', 0);
  });

  it('dragging a resize bar resizes the board and never picks up a card', () => {
    const { onPlace } = mount([item('a'), item('b')]);
    const bar = screen.getByRole('separator', { name: 'Resize grid columns' });
    const before = bar.getAttribute('aria-valuenow');
    pointer('pointerdown', bar, 300, 100);
    for (let i = 1; i <= 6; i++) pointer('pointermove', window, 300 + i * 10, 100);
    expect(dragOverlay()).toBeNull();
    pointer('pointerup', window, 360, 100);
    expect(onPlace).not.toHaveBeenCalled();
    expect(bar.getAttribute('aria-valuenow')).not.toBe(before);
  });

  it('drags a card by its body, not only by the handle', () => {
    const { onPlace } = mount([item('a'), item('b')]);
    drag('a', centre(SECTIONS.do), 12, cardOf('a').querySelector('.planning-card__list-name') ?? undefined);
    expect(onPlace).toHaveBeenCalledTimes(1);
    expect(onPlace).toHaveBeenCalledWith(idOf('a'), 'do', 0);
  });

  it('drags a card by its title text too, and the release does not open the editor', () => {
    vi.useFakeTimers();
    try {
      const onPreview = vi.fn();
      const { onPlace } = mount([item('a')], { onPreview });
      const title = screen.getByRole('button', { name: 'a' });
      drag('a', centre(SECTIONS.do), 12, title);
      // A browser fires a click after the release when it lands on the same element;
      // dnd-kit swallows clicks right after a drag ends.
      act(() => {
        title.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
      });
      act(() => {
        vi.advanceTimersByTime(400);
      });
      expect(onPlace).toHaveBeenCalledWith(idOf('a'), 'do', 0);
      expect(onPreview).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('PlanningMatrixBoard whole-card drag: clicks stay clicks', () => {
  /** A press with a little hand jitter (under the 5px activation distance), then a click. */
  function press(el: Element, jitter = 3) {
    const at = centre(layoutOf(el));
    pointer('pointerdown', el, at.x, at.y);
    pointer('pointermove', document, at.x + jitter, at.y);
    expect(dragOverlay(), 'a press under the activation distance must not start a drag').toBeNull();
    pointer('pointerup', document, at.x + jitter, at.y);
    fireEvent.click(el, { detail: 1 });
  }

  it('the star toggles focus and does not drag', () => {
    const onToggleFocus = vi.fn();
    const { onPlace } = mount([item('a')], { onToggleFocus });
    press(screen.getByRole('button', { name: 'Add to today focus' }));
    expect(onToggleFocus).toHaveBeenCalledWith(idOf('a'));
    expect(onPlace).not.toHaveBeenCalled();
  });

  it('the done box toggles completion and does not drag', () => {
    const DO = { planImportant: true, planUrgent: true };
    const onToggleComplete = vi.fn();
    const { onPlace } = mount([item('a', DO)], { onToggleComplete });
    press(screen.getByRole('checkbox', { name: 'Mark "a" done' }));
    expect(onToggleComplete).toHaveBeenCalledWith(idOf('a'));
    expect(onPlace).not.toHaveBeenCalled();
  });

  it('a single click on the title opens the editor', () => {
    vi.useFakeTimers();
    try {
      const onPreview = vi.fn();
      mount([item('a')], { onPreview });
      press(screen.getByRole('button', { name: 'a' }));
      act(() => {
        vi.advanceTimersByTime(400);
      });
      expect(onPreview).toHaveBeenCalledWith(idOf('a'));
    } finally {
      vi.useRealTimers();
    }
  });

  it('the select box never starts a drag, even when the pointer slides off it', () => {
    const { onPlace } = mount([item('a'), item('b')]);
    const box = screen.getByRole('checkbox', { name: 'Select "a"' });
    const at = centre(layoutOf(box));
    pointer('pointerdown', box, at.x, at.y);
    pointer('pointermove', document, at.x + 40, at.y + 40);
    expect(dragOverlay()).toBeNull();
    pointer('pointerup', document, at.x + 40, at.y + 40);
    fireEvent.click(box, { shiftKey: false });
    expect((box as HTMLInputElement).checked).toBe(true);
    expect(onPlace).not.toHaveBeenCalled();
  });

  it('selecting text in the rename box does not drag the card', () => {
    const onRename = vi.fn();
    const { onPlace } = mount([item('a')], { onRename });
    fireEvent.doubleClick(screen.getByRole('button', { name: 'a' }));
    const input = screen.getByLabelText('Task title') as HTMLInputElement;
    const at = centre(layoutOf(input));
    pointer('pointerdown', input, at.x, at.y);
    pointer('pointermove', document, at.x + 60, at.y);
    pointer('pointermove', document, centre(SECTIONS.do).x, centre(SECTIONS.do).y);
    expect(dragOverlay()).toBeNull();
    pointer('pointerup', document, centre(SECTIONS.do).x, centre(SECTIONS.do).y);
    expect(onPlace).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Task title')).toBe(input);
  });

  it('a touch on the card body is left to the delayed touch sensor, so the list can still scroll', () => {
    const { onPlace } = mount([item('a')]);
    const body = cardOf('a').querySelector('.planning-card__list-name') as Element;
    const at = centre(layoutOf(body));
    pointer('pointerdown', body, at.x, at.y, 'touch');
    pointer('pointermove', document, at.x, at.y + 40, 'touch');
    expect(dragOverlay()).toBeNull();
    pointer('pointerup', document, at.x, at.y + 40, 'touch');
    expect(onPlace).not.toHaveBeenCalled();
  });

  it('a touch held past the long-press delay on the star still toggles it and starts no drag', () => {
    vi.useFakeTimers();
    try {
      const onToggleFocus = vi.fn();
      const { onPlace } = mount([item('a')], { onToggleFocus });
      const star = screen.getByRole('button', { name: 'Add to today focus' });
      const at = centre(layoutOf(star));
      touch('touchStart', star, at.x, at.y);
      act(() => {
        vi.advanceTimersByTime(200);
      });
      expect(dragOverlay(), 'a long tap on a card button must not pick the card up').toBeNull();
      touch('touchEnd', star, at.x, at.y);
      fireEvent.click(star, { detail: 1 });
      expect(onToggleFocus).toHaveBeenCalledWith(idOf('a'));
      expect(onPlace).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('the drag overlay keeps the look of the quadrant the card came from', () => {
    mount([item('a')]);
    const source = screen.getByRole('button', { name: 'Drag "a" to reorder or move' });
    const from = centre(layoutOf(source));
    const to = centre(SECTIONS.do);
    pointer('pointerdown', source, from.x, from.y);
    pointer('pointermove', document, from.x + 8, from.y + 8);
    for (let i = 1; i <= 8; i++) {
      pointer('pointermove', document, from.x + ((to.x - from.x) * i) / 8, from.y + ((to.y - from.y) * i) / 8);
    }
    const overlay = dragOverlay();
    expect(overlay).not.toBeNull();
    expect(document.querySelector('section[data-quadrant="do"] [data-planning-title="a"]'), 'the preview did not reach Do first').not.toBeNull();
    expect(overlay?.querySelector('[role="checkbox"][aria-label^="Mark"]'), 'the overlay grew a done box mid-drag').toBeNull();
    pointer('pointerup', document, to.x, to.y);
  });

  it('a long press on the card body still starts a touch drag', () => {
    vi.useFakeTimers();
    try {
      mount([item('a')]);
      const body = cardOf('a').querySelector('.planning-card__list-name') as Element;
      const at = centre(layoutOf(body));
      touch('touchStart', body, at.x, at.y);
      expect(dragOverlay()).toBeNull();
      act(() => {
        vi.advanceTimersByTime(200);
      });
      expect(dragOverlay(), 'the long press did not pick the card up').not.toBeNull();
      touch('touchEnd', body, at.x, at.y);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keyboard drag still starts from the handle and Escape cancels it', async () => {
    const { onPlace } = mount([item('a')]);
    const handle = screen.getByRole('button', { name: 'Drag "a" to reorder or move' });
    act(() => {
      handle.focus();
    });
    fireEvent.keyDown(handle, { key: ' ', code: 'Space' });
    expect(cardOf('a').classList.contains('planning-card--dragging')).toBe(true);
    // dnd-kit's keyboard sensor starts listening for keys one task after it picks the card up.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    fireEvent.keyDown(document, { key: 'Escape', code: 'Escape' });
    // The overlay copy lingers for the drop animation; the source card is the reliable signal.
    expect(cardOf('a').classList.contains('planning-card--dragging')).toBe(false);
    expect(onPlace).not.toHaveBeenCalled();
  });

  it('a key on the focused card itself still runs the card shortcut, not a drag', () => {
    const onMove = vi.fn();
    mount([item('a')], { onMove });
    const el = cardOf('a');
    act(() => {
      el.focus();
    });
    fireEvent.keyDown(el, { key: ' ', code: 'Space' });
    expect(dragOverlay()).toBeNull();
    fireEvent.keyDown(el, { key: '2', code: 'Digit2' });
    expect(onMove).toHaveBeenCalledWith(idOf('a'), 'schedule');
  });
});

// ---- Rearranging boxes by dragging their header --------------------------------

const BOXES: PlanningQuadrant[] = ['do', 'schedule', 'delegate', 'eliminate', 'unsorted'];
const section = (q: PlanningQuadrant) => document.querySelector<HTMLElement>(`section[data-quadrant="${q}"]`)!;
const header = (q: PlanningQuadrant) => section(q).querySelector<HTMLElement>('.planning-quadrant__head')!;
/** Which slot a box is drawn in: 0..3 grid, 4 side column. */
const slotOf = (q: PlanningQuadrant) => {
  const el = section(q);
  if (el.classList.contains('planning-matrix__side')) return 4;
  const m = /planning-matrix__slot--(\d)/.exec(el.className);
  return m ? Number(m[1]) : -1;
};
const slots = () => BOXES.map(slotOf);
const storedSlots = (userId: string) => {
  const raw = localStorage.getItem(planningBoardLayoutKey(userId));
  return raw ? (JSON.parse(raw) as { slots: PlanningQuadrant[] }).slots : null;
};
const boxGhost = () => document.querySelector('.planning-box-ghost');
const layoutNote = () => document.querySelector('.planning-matrix__layout-note')!.textContent ?? '';
const lifted = (q: PlanningQuadrant) => section(q).classList.contains('planning-quadrant--lifted');
const swapTarget = (q: PlanningQuadrant) => section(q).classList.contains('planning-quadrant--swap-target');

/** Presses on box `q`'s header (near its top left) and walks to `to`; `release: false` keeps holding. */
function dragBox(q: PlanningQuadrant, to: { x: number; y: number }, { grab, release = true }: { grab?: Element; release?: boolean } = {}) {
  const from = { x: current[q].x + 40, y: current[q].y + 20 };
  pointer('pointerdown', grab ?? header(q), from.x, from.y);
  pointer('pointermove', document, from.x + 8, from.y + 8);
  for (let i = 1; i <= 8; i++) {
    pointer('pointermove', document, from.x + ((to.x - from.x) * i) / 8, from.y + ((to.y - from.y) * i) / 8);
  }
  if (release) pointer('pointerup', document, to.x, to.y);
}

describe('PlanningMatrixBoard: rearranging boxes by header drag', () => {
  it('drags Do first by its header onto Eliminate: lifted box, target outline, swap, saved per user', () => {
    const { onPlace } = mount([item('a'), item('d', { planImportant: true, planUrgent: true })], {}, 'u1');
    dragBox('do', centre(SECTIONS.eliminate), { release: false });
    expect(boxGhost()?.textContent).toContain('Do first');
    expect(boxGhost()?.textContent).toContain('Swap with Eliminate');
    // A header-sized chip: title and hint only, none of the box's cards.
    expect(boxGhost()?.querySelector('[data-planning-title]')).toBeNull();
    expect(dragOverlay()).toBeNull();
    expect(lifted('do')).toBe(true);
    expect(swapTarget('eliminate')).toBe(true);
    expect(swapTarget('schedule')).toBe(false);
    // Card boxes do not light up as card drop targets during a box drag.
    expect(document.querySelector('.planning-quadrant--drop-target')).toBeNull();
    pointer('pointerup', document, centre(SECTIONS.eliminate).x, centre(SECTIONS.eliminate).y);

    expect(slotOf('do')).toBe(3);
    expect(slotOf('eliminate')).toBe(0);
    expect(storedSlots('u1')).toEqual(['eliminate', 'schedule', 'delegate', 'do', 'unsorted']);
    expect(layoutNote()).toContain('Do first moved to bottom right. Eliminate moved to top left.');
    expect(lifted('do')).toBe(false);
    expect(document.querySelector('.planning-quadrant--swap-target')).toBeNull();
    // Cards travel with their box and nothing was placed.
    expect(section('do').querySelector('[data-planning-title="d"]')).not.toBeNull();
    expect(onPlace).not.toHaveBeenCalled();
  });

  it('swaps a grid box with the side column, starting from the grip, and the layout survives a remount', () => {
    mount([item('a')], {}, 'u1');
    const grip = screen.getByRole('button', { name: 'Drag Schedule box' });
    dragBox('schedule', centre(SECTIONS.unsorted), { grab: grip });
    expect(slotOf('schedule')).toBe(4);
    expect(slotOf('unsorted')).toBe(1);
    cleanup();
    mount([item('a')], {}, 'u1');
    expect(slotOf('schedule')).toBe(4);
  });

  it('Escape during a header drag cancels: nothing moves, nothing is stored', async () => {
    mount([item('a')], {}, 'u1');
    dragBox('do', centre(SECTIONS.unsorted), { release: false });
    expect(swapTarget('unsorted')).toBe(true);
    act(() => {
      fireEvent.keyDown(document, { key: 'Escape', code: 'Escape' });
    });
    expect(lifted('do')).toBe(false);
    expect(document.querySelector('.planning-quadrant--swap-target')).toBeNull();
    // A box ghost has no drop animation: it goes on the next tick.
    await act(async () => {
      await Promise.resolve();
    });
    expect(boxGhost()).toBeNull();
    pointer('pointerup', document, centre(SECTIONS.unsorted).x, centre(SECTIONS.unsorted).y);
    expect(slots()).toEqual([0, 1, 2, 3, 4]);
    expect(storedSlots('u1')).toBeNull();
  });

  it('a drop on its own place or outside every box moves nothing', () => {
    mount([item('a')], {}, 'u1');
    dragBox('do', { x: current.do.x + 200, y: current.do.y + 150 });
    dragBox('do', { x: 2000, y: 2000 });
    expect(slots()).toEqual([0, 1, 2, 3, 4]);
    expect(storedSlots('u1')).toBeNull();
  });

  it('a card drag still moves the card and never a box', () => {
    const { onPlace } = mount([item('a'), item('b')], {}, 'u1');
    drag('a', centre(SECTIONS.schedule), 12, cardOf('a').querySelector('.planning-card__list-name') ?? undefined);
    expect(onPlace).toHaveBeenCalledWith(idOf('a'), 'schedule', 0);
    expect(boxGhost()).toBeNull();
    expect(slots()).toEqual([0, 1, 2, 3, 4]);
    expect(storedSlots('u1')).toBeNull();
  });

  it('header buttons still click, and a press that stays under the activation distance lifts no box', async () => {
    // dnd-kit swallows clicks for 50ms after a drag ends (the click that ends a drop); the
    // earlier tests' drags share this document, so let that window close first.
    await new Promise((resolve) => setTimeout(resolve, 60));
    const DO = { planImportant: true, planUrgent: true };
    const ELIM = { planImportant: false, planUrgent: false };
    const { onRemoveMany } = mount([item('a'), item('d', DO), item('e', ELIM)], {}, 'u1');
    const clear = within(section('do')).getByRole('button', { name: 'Clear' });
    pointer('pointerdown', clear, 250, 20);
    pointer('pointermove', document, 252, 21);
    expect(boxGhost()).toBeNull();
    pointer('pointerup', document, 252, 21);
    fireEvent.click(clear);
    expect(onRemoveMany).toHaveBeenCalledWith([idOf('d')]);

    const collapse = screen.getByRole('button', { name: 'Collapse Eliminate' });
    pointer('pointerdown', collapse, 330, 230);
    pointer('pointerup', document, 330, 230);
    fireEvent.click(collapse);
    expect(screen.getByRole('button', { name: 'Expand Eliminate' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Move Schedule box' }));
    expect(screen.getByRole('menu', { name: /Move the Schedule box/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all' }));
    expect(screen.getByText('1 selected')).toBeTruthy();
    expect(slots()).toEqual([0, 1, 2, 3, 4]);
  });
});

describe('PlanningMatrixBoard: rearranging boxes with the keyboard', () => {
  const grip = (title: string) => screen.getByRole('button', { name: `Drag ${title} box` });
  const press = (el: HTMLElement, key: string) => fireEvent.keyDown(el, { key });

  it('Space picks up, arrows choose the target by where boxes are drawn, Enter swaps and keeps focus', () => {
    mount([item('a')], {}, 'u1');
    const g = grip('Do first');
    act(() => g.focus());
    press(g, ' ');
    expect(g.getAttribute('aria-pressed')).toBe('true');
    expect(lifted('do')).toBe(true);
    expect(layoutNote()).toContain('Picked up Do first box, in the top left.');
    // No card drag and no overlay: the keyboard move is the grip's own.
    expect(boxGhost()).toBeNull();
    expect(dragOverlay()).toBeNull();

    press(g, 'ArrowRight');
    expect(swapTarget('schedule')).toBe(true);
    expect(layoutNote()).toContain('Over Schedule, top right.');
    press(g, 'ArrowRight');
    expect(swapTarget('unsorted')).toBe(true);
    expect(swapTarget('schedule')).toBe(false);
    // Nothing further right: the target stays.
    press(g, 'ArrowRight');
    expect(swapTarget('unsorted')).toBe(true);
    press(g, 'ArrowLeft');
    press(g, 'ArrowDown');
    expect(swapTarget('eliminate')).toBe(true);
    press(g, 'Enter');

    expect(slotOf('do')).toBe(3);
    expect(slotOf('eliminate')).toBe(0);
    expect(storedSlots('u1')).toEqual(['eliminate', 'schedule', 'delegate', 'do', 'unsorted']);
    expect(layoutNote()).toContain('Do first moved to bottom right. Eliminate moved to top left.');
    expect(document.activeElement).toBe(grip('Do first'));
    expect(grip('Do first').getAttribute('aria-pressed')).toBe('false');
  });

  it('moves into and out of the side column; the box remounts and keeps focus on its grip', () => {
    mount([item('a')], {}, 'u1');
    const g = grip('Unsorted');
    act(() => g.focus());
    press(g, 'Enter');
    press(g, 'ArrowLeft');
    expect(swapTarget('eliminate')).toBe(true);
    press(g, 'ArrowUp');
    expect(swapTarget('schedule')).toBe(true);
    press(g, ' ');
    expect(slotOf('unsorted')).toBe(1);
    expect(slotOf('schedule')).toBe(4);
    expect(document.activeElement).toBe(grip('Unsorted'));
  });

  it('Escape cancels, leaving the grip cancels, and dropping on its own place moves nothing', () => {
    mount([item('a')], {}, 'u1');
    const g = grip('Delegate');
    act(() => g.focus());
    press(g, ' ');
    press(g, 'ArrowUp');
    expect(swapTarget('do')).toBe(true);
    press(g, 'Escape');
    expect(lifted('delegate')).toBe(false);
    expect(document.querySelector('.planning-quadrant--swap-target')).toBeNull();
    expect(layoutNote()).toContain('Cancelled. Delegate box stays where it was.');

    press(g, ' ');
    press(g, 'ArrowRight');
    act(() => g.blur());
    expect(lifted('delegate')).toBe(false);

    press(g, ' ');
    press(g, 'ArrowUp');
    press(g, 'ArrowDown');
    press(g, 'Enter');
    expect(layoutNote()).toContain('Dropped in place.');
    expect(slots()).toEqual([0, 1, 2, 3, 4]);
    expect(storedSlots('u1')).toBeNull();
  });

  it('a held Space/Enter (auto-repeat) does not drop the box it just picked up', () => {
    mount([item('a')], {}, 'u1');
    const g = grip('Do first');
    act(() => g.focus());
    press(g, ' ');
    fireEvent.keyDown(g, { key: ' ', repeat: true });
    fireEvent.keyDown(g, { key: 'Enter', repeat: true });
    expect(g.getAttribute('aria-pressed')).toBe('true');
    expect(lifted('do')).toBe(true);
  });

  it('a screen-reader click (detail 0) picks up and drops like Space; a mouse click does nothing', () => {
    mount([item('a')], {}, 'u1');
    const g = grip('Do first');
    act(() => g.focus());
    fireEvent.click(g, { detail: 1 });
    expect(g.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(g, { detail: 0 });
    expect(g.getAttribute('aria-pressed')).toBe('true');
    expect(layoutNote()).toContain('Picked up Do first box');
    press(g, 'ArrowRight');
    fireEvent.click(grip('Do first'), { detail: 0 });
    expect(slotOf('do')).toBe(1);
    expect(slotOf('schedule')).toBe(0);
  });

  it("Space's own synthetic click after the key does not toggle the move a second time", () => {
    vi.useFakeTimers();
    try {
      mount([item('a')], {}, 'u1');
      const g = grip('Do first');
      act(() => g.focus());
      press(g, ' ');
      fireEvent.keyUp(g, { key: ' ' });
      fireEvent.click(g, { detail: 0 });
      expect(g.getAttribute('aria-pressed')).toBe('true');
      // Once the key is up and handled, the next screen-reader click drops it again.
      act(() => vi.runAllTimers());
      fireEvent.click(g, { detail: 0 });
      expect(g.getAttribute('aria-pressed')).toBe('false');
    } finally {
      vi.useRealTimers();
    }
  });

  it('scrolls the keyboard-chosen box into view', () => {
    const scroll = vi.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scroll;
    try {
      mount([item('a')], {}, 'u1');
      const g = grip('Do first');
      act(() => g.focus());
      press(g, ' ');
      press(g, 'ArrowDown');
      expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
      expect(scroll.mock.contexts.at(-1)).toBe(section('delegate'));
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });
});
