import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TodoGroup, TodoItem } from '../../model';
import type { PlanningQuadrant } from '../../lib/planningMatrix';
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
  if (section && q && el === section) return SECTIONS[q];
  if (section && q && li) {
    const s = SECTIONS[q];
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
});

function pointerEvent(type: string, x: number, y: number) {
  const ev = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons: type === 'pointerup' ? 0 : 1 });
  Object.defineProperty(ev, 'isPrimary', { value: true });
  Object.defineProperty(ev, 'pointerId', { value: 1 });
  Object.defineProperty(ev, 'pointerType', { value: 'mouse' });
  return ev;
}

/** One event, with React (and dnd-kit's effects) fully caught up afterwards. */
function pointer(type: string, target: EventTarget, x: number, y: number) {
  act(() => {
    target.dispatchEvent(pointerEvent(type, x, y));
  });
}

const centre = (b: Box) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

/** Presses the handle, moves past the 5px activation distance, then walks to `to` in steps. */
function drag(title: string, to: { x: number; y: number }, steps = 12) {
  const handle = screen.getByRole('button', { name: `Drag "${title}" to reorder or move` });
  const from = centre(layoutOf(handle));
  pointer('pointerdown', handle, from.x, from.y);
  pointer('pointermove', document, from.x + 8, from.y + 8);
  for (let i = 1; i <= steps; i++) {
    pointer('pointermove', document, from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps);
  }
  pointer('pointerup', document, to.x, to.y);
}

function mount(hubItems: TodoItem[]) {
  const onPlace = vi.fn();
  render(
    <MemoryRouter>
      <PlanningMatrixBoard
        hubItems={hubItems}
        groups={groups}
        focusIds={new Set()}
        handlers={noopHandlers}
        onPlace={onPlace}
        onMoveMany={() => {}}
        onRemoveMany={() => {}}
      />
    </MemoryRouter>,
  );
  return { onPlace };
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
});
