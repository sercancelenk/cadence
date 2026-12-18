import { PointerSensor, TouchSensor } from '@dnd-kit/core';
import type { PointerEvent as ReactPointerEvent, TouchEvent as ReactTouchEvent } from 'react';

/**
 * A Planning card is draggable from anywhere on it, so a press that lands on a control
 * where the pointer has its own job must never pick the card up: text fields (selecting text
 * in the rename box), the select box, open popup menus, and anything marked `data-no-dnd`.
 * Buttons (title, star, done box, Move, status, Remove) are not listed: a click there never
 * travels the activation distance, and pressing on the title and moving is a drag.
 */
const NO_DRAG_SELECTOR = [
  'input',
  'textarea',
  'select',
  '[contenteditable]:not([contenteditable="false"])',
  '[role="menu"]',
  '[data-no-dnd]',
].join(', ');

/** The grip carries `data-drag-handle`; it keeps the immediate pointer drag on touch screens. */
const DRAG_HANDLE_SELECTOR = '[data-drag-handle]';

export function isPlanningNoDragTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(NO_DRAG_SELECTOR) !== null;
}

function isOnHandle(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(DRAG_HANDLE_SELECTOR) !== null;
}

const [pointerActivator] = PointerSensor.activators;
const [touchActivator] = TouchSensor.activators;

/**
 * Mouse and pen drags from anywhere on the card. A touch press on the card body is left to
 * the delayed touch sensor: a pointer sensor with a distance constraint would turn a finger
 * swipe that scrolls the Unsorted list into a drag. On the grip (`touch-action: none`, so it
 * never scrolls) touch keeps the immediate pointer drag it always had.
 */
export class PlanningPointerSensor extends PointerSensor {
  static activators: typeof PointerSensor.activators = [
    {
      eventName: 'onPointerDown',
      handler: (event: ReactPointerEvent, options) => {
        const { nativeEvent } = event;
        if (isPlanningNoDragTarget(nativeEvent.target)) return false;
        if (nativeEvent.pointerType === 'touch' && !isOnHandle(nativeEvent.target)) return false;
        return pointerActivator.handler(event, options);
      },
    },
  ];
}

/** Long-press drag for touch, with the same no-drag controls as the pointer sensor. */
export class PlanningTouchSensor extends TouchSensor {
  static activators: typeof TouchSensor.activators = [
    {
      eventName: 'onTouchStart',
      handler: (event: ReactTouchEvent, options) => {
        if (isPlanningNoDragTarget(event.nativeEvent.target)) return false;
        return touchActivator.handler(event, options);
      },
    },
  ];
}
