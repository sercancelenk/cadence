import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TodoGroup, TodoItem } from '../../model';
import type { PlanningQuadrant } from '../../lib/planningMatrix';
import {
  defaultPlanningBoardLayout,
  movePlanningBox,
  planningBoardLayoutKey,
  serialisePlanningBoardLayout,
  type PlanningBoxes,
} from '../../lib/planningBoardLayout';
import { PlanningMatrixBoard } from './PlanningMatrixBoard';

/**
 * Pointer drags through dnd-kit in jsdom. jsdom has no layout, so `getBoundingClientRect`
 * is replaced by a small fixed layout: four quadrants in a 2x2 grid with the Unsorted column
 * to their right (as on a wide window), and each card a 50px row inside its quadrant. The
 * dashboard grid itself is 1188px wide: with its 12px gaps, one column is exactly 100px.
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
  if (el.classList.contains('planning-dashboard')) return { x: 0, y: 0, w: 1188, h: 800 };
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

  it('still drags across boxes after the user moved Do first to the right-hand column', () => {
    localStorage.setItem(
      planningBoardLayoutKey('u1'),
      serialisePlanningBoardLayout(movePlanningBox(defaultPlanningBoardLayout(), 'do', 8, 0)),
    );
    // The stub draws Do first in the right-hand column and Unsorted top left: card drags go by
    // what is drawn, whatever the layout.
    current = { ...SECTIONS, unsorted: SECTIONS.do, do: SECTIONS.unsorted };
    const DO = { planImportant: true, planUrgent: true };
    const { onPlace } = mount([item('a'), item('b'), item('d', DO)], {}, 'u1');
    expect(document.querySelector<HTMLElement>('section[data-quadrant="do"]')?.style.getPropertyValue('--plan-col')).toBe('9 / span 4');
    drag('a', { x: current.do.x + 50, y: current.do.y + CARD_TOP + CARD_H + 20 });
    expect(onPlace).toHaveBeenCalledTimes(1);
    expect(onPlace).toHaveBeenCalledWith(idOf('a'), 'do', 1);
    onPlace.mockClear();
    // And back from there into another quadrant.
    drag('d', { x: current.schedule.x + 150, y: current.schedule.y + 100 });
    expect(onPlace).toHaveBeenCalledWith(idOf('d'), 'schedule', 0);
  });

  it('pressing and dragging a resize handle resizes the box and never picks up a card', () => {
    const { onPlace } = mount([item('a'), item('b')], {}, 'u1');
    const corner = section('unsorted').querySelector<HTMLElement>('.planning-resize--se')!;
    pointer('pointerdown', corner, 900, 410);
    for (let i = 1; i <= 6; i++) pointer('pointermove', document, 900, 410 + i * 10);
    expect(dragOverlay()).toBeNull();
    pointer('pointerup', document, 900, 470);
    expect(onPlace).not.toHaveBeenCalled();
    expect(placement('unsorted')).toEqual(['9 / span 4', '1 / span 20']);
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

// ---- Moving and resizing boxes with the pointer ----------------------------------

const section = (q: PlanningQuadrant) => document.querySelector<HTMLElement>(`section[data-quadrant="${q}"]`)!;
const header = (q: PlanningQuadrant) => section(q).querySelector<HTMLElement>('.planning-quadrant__head')!;
const handle = (q: PlanningQuadrant, edge: 'e' | 's' | 'se') => section(q).querySelector<HTMLElement>(`.planning-resize--${edge}`)!;
/** Where a box is placed on the grid: [column, row] as the CSS grid lines the board sets. */
function placement(q: PlanningQuadrant): [string, string] {
  const style = section(q).style;
  return [style.getPropertyValue('--plan-col'), style.getPropertyValue('--plan-row')];
}
const storedBoxes = (userId: string) => {
  const raw = localStorage.getItem(planningBoardLayoutKey(userId));
  return raw ? (JSON.parse(raw) as { boxes: PlanningBoxes }).boxes : null;
};
const placeholder = () => document.querySelector<HTMLElement>('.planning-dashboard__placeholder');
const layoutNote = () => document.querySelector('.planning-matrix__layout-note')!.textContent ?? '';
const lifted = (q: PlanningQuadrant) => section(q).classList.contains('planning-quadrant--lifted');

/** Presses on `grab` at (x, y), passes the 5px activation distance, then walks by (dx, dy). */
function dragBy(grab: Element, from: { x: number; y: number }, by: { x: number; y: number }, release = true) {
  pointer('pointerdown', grab, from.x, from.y);
  pointer('pointermove', document, from.x + 6, from.y + 6);
  for (let i = 1; i <= 8; i++) pointer('pointermove', document, from.x + (by.x * i) / 8, from.y + (by.y * i) / 8);
  if (release) pointer('pointerup', document, from.x + by.x, from.y + by.y);
}

describe('PlanningMatrixBoard: moving boxes by their header', () => {
  it('Do first dragged 4 columns right: follows the pointer, placeholder shows the landing, others make room', () => {
    const { onPlace } = mount([item('a'), item('d', { planImportant: true, planUrgent: true })], {}, 'u1');
    dragBy(header('do'), { x: 40, y: 20 }, { x: 400, y: 0 }, false);
    // The lifted box stays at its start cell and is moved by a transform; no card overlay.
    expect(lifted('do')).toBe(true);
    expect(placement('do')).toEqual(['1 / span 4', '1 / span 9']);
    expect(section('do').style.transform).toBe('translate3d(400px, 0px, 0)');
    expect(dragOverlay()).toBeNull();
    expect(placeholder()?.style.getPropertyValue('--plan-col')).toBe('5 / span 4');
    expect(placeholder()?.style.getPropertyValue('--plan-row')).toBe('1 / span 9');
    // Schedule is pushed under it; Delegate floats up into the hole.
    expect(placement('schedule')).toEqual(['5 / span 4', '10 / span 9']);
    expect(placement('delegate')).toEqual(['1 / span 4', '1 / span 9']);
    // Card boxes do not light up as card drop targets during a box drag.
    expect(document.querySelector('.planning-quadrant--drop-target')).toBeNull();
    // Nothing is stored before the drop.
    expect(storedBoxes('u1')).toBeNull();
    pointer('pointerup', document, 440, 20);

    expect(placement('do')).toEqual(['5 / span 4', '1 / span 9']);
    expect(section('do').style.transform).toBe('');
    expect(placeholder()).toBeNull();
    expect(lifted('do')).toBe(false);
    expect(storedBoxes('u1')?.do).toEqual({ x: 4, y: 0, w: 4, h: 9 });
    expect(storedBoxes('u1')?.schedule).toEqual({ x: 4, y: 9, w: 4, h: 9 });
    expect(layoutNote()).toContain('Do first box moved: column 5, row 1, 4 columns wide, 9 rows tall.');
    // Cards travel with their box and nothing was placed.
    expect(section('do').querySelector('[data-planning-title="d"]')).not.toBeNull();
    expect(onPlace).not.toHaveBeenCalled();
  });

  it('snaps to the nearest cell: 140px is one column, 160px two', () => {
    mount([item('a')], {}, 'u1');
    dragBy(header('do'), { x: 40, y: 20 }, { x: 140, y: 15 }, false);
    expect(placeholder()?.style.getPropertyValue('--plan-col')).toBe('2 / span 4');
    pointer('pointermove', document, 200, 20);
    expect(placeholder()?.style.getPropertyValue('--plan-col')).toBe('3 / span 4');
    pointer('pointerup', document, 200, 20);
    expect(storedBoxes('u1')?.do).toEqual({ x: 2, y: 0, w: 4, h: 9 });
  });

  it('the grip starts a move too: Unsorted taken to the bottom left lands under Delegate', () => {
    mount([item('a')], {}, 'u1');
    const grip = screen.getByRole('button', { name: 'Move or resize Unsorted box' });
    dragBy(grip, { x: 820, y: 20 }, { x: -800, y: 760 });
    expect(storedBoxes('u1')?.unsorted).toEqual({ x: 0, y: 18, w: 4, h: 18 });
    expect(placement('unsorted')).toEqual(['1 / span 4', '19 / span 18']);
  });

  it('Escape during a header drag cancels: nothing moves, nothing is stored', () => {
    mount([item('a')], {}, 'u1');
    dragBy(header('do'), { x: 40, y: 20 }, { x: 800, y: 0 }, false);
    expect(placement('unsorted')).toEqual(['9 / span 4', '10 / span 18']);
    act(() => {
      fireEvent.keyDown(document, { key: 'Escape', code: 'Escape' });
    });
    expect(lifted('do')).toBe(false);
    expect(placeholder()).toBeNull();
    pointer('pointerup', document, 840, 20);
    expect(placement('do')).toEqual(['1 / span 4', '1 / span 9']);
    expect(placement('unsorted')).toEqual(['9 / span 4', '1 / span 18']);
    expect(storedBoxes('u1')).toBeNull();
  });

  it('dropped over the lower part of a box that starts higher, it takes that place and the box goes down', () => {
    mount([item('a')], {}, 'u1');
    // 8 columns right, 4 rows down: over Unsorted (rows 1-18 of columns 9-12).
    dragBy(header('do'), { x: 40, y: 20 }, { x: 800, y: 160 });
    expect(storedBoxes('u1')?.do).toEqual({ x: 8, y: 0, w: 4, h: 9 });
    expect(storedBoxes('u1')?.unsorted).toEqual({ x: 8, y: 9, w: 4, h: 18 });
    expect(placement('do')).toEqual(['9 / span 4', '1 / span 9']);
    expect(placement('unsorted')).toEqual(['9 / span 4', '10 / span 18']);
  });

  it('a card drag with Eliminate folded moves no box, and the folded Eliminate takes the card', () => {
    // Delegate sits under Eliminate: unfolding Eliminate would push it down mid-drag.
    const boxes: PlanningBoxes = {
      do: { x: 0, y: 0, w: 4, h: 9 },
      schedule: { x: 4, y: 0, w: 4, h: 9 },
      eliminate: { x: 0, y: 9, w: 4, h: 9 },
      delegate: { x: 0, y: 18, w: 4, h: 9 },
      unsorted: { x: 8, y: 0, w: 4, h: 18 },
    };
    localStorage.setItem(planningBoardLayoutKey('u1'), JSON.stringify({ v: 2, boxes }));
    localStorage.setItem('cadence.planning.eliminateCollapsed', '1');
    const { onPlace } = mount([item('a')], {}, 'u1');
    const all = (['do', 'schedule', 'delegate', 'eliminate', 'unsorted'] as const).map(placement);
    expect(placement('delegate')).toEqual(['1 / span 4', '12 / span 9']);

    const source = screen.getByRole('button', { name: 'Drag "a" to reorder or move' });
    const from = centre(layoutOf(source));
    const to = centre(SECTIONS.eliminate);
    pointer('pointerdown', source, from.x, from.y);
    pointer('pointermove', document, from.x + 8, from.y + 8);
    for (let i = 1; i <= 8; i++) pointer('pointermove', document, from.x + ((to.x - from.x) * i) / 8, from.y + ((to.y - from.y) * i) / 8);
    expect(dragOverlay()).not.toBeNull();
    expect((['do', 'schedule', 'delegate', 'eliminate', 'unsorted'] as const).map(placement)).toEqual(all);
    pointer('pointerup', document, to.x, to.y);

    expect(onPlace).toHaveBeenCalledWith(idOf('a'), 'eliminate', 0);
    expect((['do', 'schedule', 'delegate', 'eliminate', 'unsorted'] as const).map(placement)).toEqual(all);
    expect(screen.getByRole('button', { name: 'Expand Eliminate' })).toBeTruthy();
  });

  it('a drop back on its own cell stores nothing and says so', () => {
    mount([item('a')], {}, 'u1');
    dragBy(header('do'), { x: 40, y: 20 }, { x: 30, y: 10 });
    expect(storedBoxes('u1')).toBeNull();
    expect(layoutNote()).toContain('Do first box stays as it was.');
  });

  it('a card drag still moves the card and never a box', () => {
    const { onPlace } = mount([item('a'), item('b')], {}, 'u1');
    drag('a', centre(SECTIONS.schedule), 12, cardOf('a').querySelector('.planning-card__list-name') ?? undefined);
    expect(onPlace).toHaveBeenCalledWith(idOf('a'), 'schedule', 0);
    expect(placeholder()).toBeNull();
    expect(storedBoxes('u1')).toBeNull();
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
    expect(lifted('do')).toBe(false);
    pointer('pointerup', document, 252, 21);
    fireEvent.click(clear);
    expect(onRemoveMany).toHaveBeenCalledWith([idOf('d')]);

    const collapse = screen.getByRole('button', { name: 'Collapse Eliminate' });
    pointer('pointerdown', collapse, 330, 230);
    pointer('pointerup', document, 330, 230);
    fireEvent.click(collapse);
    expect(screen.getByRole('button', { name: 'Expand Eliminate' })).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all' }));
    expect(screen.getByText('1 selected')).toBeTruthy();
    expect(storedBoxes('u1')).toBeNull();
  });
});

describe('PlanningMatrixBoard: resizing boxes by their edges', () => {
  it('the corner: 2 columns wider and 2 rows taller, live, pushing Schedule down; stored on release', () => {
    mount([item('a')], {}, 'u1');
    dragBy(handle('do', 'se'), { x: 390, y: 340 }, { x: 200, y: 80 }, false);
    expect(section('do').classList.contains('planning-quadrant--resizing')).toBe(true);
    expect(placement('do')).toEqual(['1 / span 6', '1 / span 11']);
    expect(placement('schedule')).toEqual(['5 / span 4', '12 / span 9']);
    expect(storedBoxes('u1')).toBeNull();
    pointer('pointerup', document, 590, 420);
    expect(storedBoxes('u1')?.do).toEqual({ x: 0, y: 0, w: 6, h: 11 });
    expect(layoutNote()).toContain('Do first box resized: column 1, row 1, 6 columns wide, 11 rows tall.');
  });

  it('the right edge changes only the width, the bottom edge only the height', () => {
    mount([item('a')], {}, 'u1');
    dragBy(handle('schedule', 'e'), { x: 790, y: 100 }, { x: -100, y: 200 });
    expect(storedBoxes('u1')?.schedule).toEqual({ x: 4, y: 0, w: 3, h: 9 });
    dragBy(handle('schedule', 's'), { x: 600, y: 340 }, { x: 300, y: -200 });
    expect(storedBoxes('u1')?.schedule).toEqual({ x: 4, y: 0, w: 3, h: 5 });
  });

  it('never below the minimum size, never past the right edge of the grid', () => {
    mount([item('a')], {}, 'u1');
    dragBy(handle('do', 'se'), { x: 390, y: 340 }, { x: -1000, y: -1000 });
    expect(storedBoxes('u1')?.do).toEqual({ x: 0, y: 0, w: 3, h: 5 });
    dragBy(handle('unsorted', 'e'), { x: 1188, y: 300 }, { x: 600, y: 0 });
    // Unsorted already reaches column 12: nothing changed, nothing new stored.
    expect(storedBoxes('u1')?.unsorted).toEqual({ x: 8, y: 0, w: 4, h: 18 });
  });

  it('Escape during a resize puts the size back and stores nothing', () => {
    mount([item('a')], {}, 'u1');
    dragBy(handle('do', 'se'), { x: 390, y: 340 }, { x: 300, y: 0 }, false);
    expect(placement('do')).toEqual(['1 / span 7', '1 / span 9']);
    act(() => {
      fireEvent.keyDown(document, { key: 'Escape', code: 'Escape' });
    });
    expect(placement('do')).toEqual(['1 / span 4', '1 / span 9']);
    pointer('pointerup', document, 690, 340);
    expect(storedBoxes('u1')).toBeNull();
  });

  it('a folded box has no resize handles', () => {
    localStorage.setItem('cadence.planning.eliminateCollapsed', '1');
    mount([item('a')], {}, 'u1');
    expect(section('eliminate').querySelector('.planning-resize')).toBeNull();
    expect(section('do').querySelectorAll('.planning-resize')).toHaveLength(3);
    // Folded, it is drawn header-high and the box below (none here) would move up.
    expect(placement('eliminate')).toEqual(['5 / span 4', '10 / span 2']);
  });
});
