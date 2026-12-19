import type { Active } from '@dnd-kit/core';
import type { PlanningQuadrant } from '../../lib/planningMatrix';

/**
 * Rearranging Planning boxes by dragging their header.
 *
 * Box drags share the board's one DndContext with card drags and are told apart by the
 * draggable's data (`type: 'box'`). A box drag adds no droppables: it targets the boxes'
 * own container droppables, so card collision detection sees exactly what it saw before.
 */
export const PLANNING_BOX_DRAG_PREFIX = 'planning-box:';

export const planningBoxDragId = (q: PlanningQuadrant) => `${PLANNING_BOX_DRAG_PREFIX}${q}`;

export type PlanningBoxDragData = { type: 'box'; box: PlanningQuadrant };

/** The box being dragged, or null when the active draggable is a card (or nothing). */
export function planningBoxOfActive(active: Pick<Active, 'data'> | null | undefined): PlanningQuadrant | null {
  const data = active?.data.current as Partial<PlanningBoxDragData> | undefined;
  return data?.type === 'box' && data.box ? data.box : null;
}

export const planningBoxGripLabel = (title: string) => `Drag ${title} box`;

export type PlanningArrowKey = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown';

export function isPlanningArrowKey(key: string): key is PlanningArrowKey {
  return key === 'ArrowLeft' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowDown';
}

type Rect = { left: number; top: number; width: number; height: number };

/**
 * The box an arrow key points at, from the boxes as they are drawn. Geometry rather than slot
 * numbers, so the same keys work on the wide 2x2 + side column board and on the stacked
 * layouts of narrower windows. Only boxes whose centre lies in the arrow's direction count;
 * the nearest wins, with sideways distance weighing double so Down from top left is bottom
 * left, not the side column. Null when nothing lies that way (or nothing is laid out).
 */
export function planningBoxInDirection<T extends string>(
  from: Rect,
  others: ReadonlyArray<{ box: T; rect: Rect }>,
  key: PlanningArrowKey,
): T | null {
  const cx = from.left + from.width / 2;
  const cy = from.top + from.height / 2;
  let best: { box: T; score: number } | null = null;
  for (const { box, rect } of others) {
    if (rect.width === 0 && rect.height === 0) continue;
    const dx = rect.left + rect.width / 2 - cx;
    const dy = rect.top + rect.height / 2 - cy;
    const [ahead, aside] =
      key === 'ArrowRight' ? [dx, dy] : key === 'ArrowLeft' ? [-dx, dy] : key === 'ArrowDown' ? [dy, dx] : [-dy, dx];
    if (ahead < 1) continue;
    const score = ahead + 2 * Math.abs(aside);
    if (!best || score < best.score) best = { box, score };
  }
  return best?.box ?? null;
}
