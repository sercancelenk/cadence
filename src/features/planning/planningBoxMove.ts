import type { Active } from '@dnd-kit/core';
import type { PlanningQuadrant } from '../../lib/planningMatrix';
import { t } from '../../lib/i18n';

/**
 * Moving and resizing Planning boxes with the pointer.
 *
 * Box drags (header) and resize drags (edge and corner handles) share the board's one
 * DndContext with card drags and are told apart by the draggable's data. They add no
 * droppables and hit none: the board turns the pointer's travel into grid cells itself, so
 * card collision detection sees exactly what it saw before.
 */
export const PLANNING_BOX_DRAG_PREFIX = 'planning-box:';
export const PLANNING_RESIZE_DRAG_PREFIX = 'planning-resize:';

/** Which edge a resize handle drags: right, bottom, or the bottom right corner. */
export type PlanningResizeEdge = 'e' | 's' | 'se';
export const PLANNING_RESIZE_EDGES: readonly PlanningResizeEdge[] = ['e', 's', 'se'];

export const planningBoxDragId = (q: PlanningQuadrant) => `${PLANNING_BOX_DRAG_PREFIX}${q}`;
export const planningResizeDragId = (q: PlanningQuadrant, edge: PlanningResizeEdge) =>
  `${PLANNING_RESIZE_DRAG_PREFIX}${q}:${edge}`;

export type PlanningBoxDragData =
  | { type: 'box'; box: PlanningQuadrant }
  | { type: 'resize'; box: PlanningQuadrant; edge: PlanningResizeEdge };

/** The box operation of the active draggable, or null when it is a card (or nothing). */
export function planningBoxDragOf(active: Pick<Active, 'data'> | null | undefined): PlanningBoxDragData | null {
  const data = active?.data.current as Partial<PlanningBoxDragData> | undefined;
  if (!data?.box) return null;
  if (data.type === 'box') return { type: 'box', box: data.box };
  if (data.type === 'resize' && data.edge && PLANNING_RESIZE_EDGES.includes(data.edge)) {
    return { type: 'resize', box: data.box, edge: data.edge };
  }
  return null;
}

/** How far (px) a lifted box may be drawn from where it was picked up; `min` <= 0 <= `max`. */
export type PlanningTravelLimits = { min: number; max: number };

type HorizontalEdges = Pick<DOMRect, 'left' | 'right'>;

/**
 * The sideways travel that keeps `box` inside `grid`. A box drawn past the grid widens the
 * page's scrollable area, and the page then scrolls under the sidebar. Null when there is no
 * layout to measure, so the box is not pinned in place by a zero-width grid.
 */
export function planningTravelLimits(
  grid: HorizontalEdges | undefined,
  box: HorizontalEdges | undefined,
): PlanningTravelLimits | null {
  if (!grid || !box || grid.right <= grid.left) return null;
  // Sub-pixel rounding may put an edge a hair outside; 0 (where it started) is always allowed.
  return { min: Math.min(0, grid.left - box.left), max: Math.max(0, grid.right - box.right) };
}

export const clampPlanningTravel = (x: number, limits: PlanningTravelLimits | null | undefined) =>
  limits ? Math.min(Math.max(x, limits.min), limits.max) : x;

export const planningBoxGripLabel = (title: string) => t('Move or resize {title} box', { title });

export type PlanningArrowKey = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown';

export function isPlanningArrowKey(key: string): key is PlanningArrowKey {
  return key === 'ArrowLeft' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowDown';
}

export const planningStepOfKey = (key: PlanningArrowKey) =>
  key === 'ArrowLeft' ? 'left' : key === 'ArrowRight' ? 'right' : key === 'ArrowUp' ? 'up' : 'down';
