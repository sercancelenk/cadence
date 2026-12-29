import type { PlanningQuadrant } from './planningMatrix';
import { t } from './i18n';

/**
 * Where the boxes of the Planning board sit and how big they are: a dashboard grid.
 *
 * A device-only UI preference (localStorage, per user). It never touches workspace data:
 * task placement stays in the todo items, this only says where each box is drawn.
 *
 * Model: 12 columns; every box has a rectangle {x, y, w, h} in grid units (a row unit is
 * 40px: a 28px track plus the 12px gap). Boxes never overlap and are compacted upwards, the
 * way react-grid-layout's vertical compaction works: a box placed somewhere pushes the boxes
 * it lands on down, and every box then floats up as far as the boxes above it allow.
 *
 * Version 1 (fixed slots and splitters) was never released (it lived only on the unmerged
 * `feat/planning-resizable-boxes` branch), so it is not read: a new key, a new shape.
 */
export const PLANNING_BOARD_LAYOUT_VERSION = 2;
export const PLANNING_BOARD_LAYOUT_KEY = 'cadence.planning.boardLayout.v2';

export function planningBoardLayoutKey(userId: string): string {
  return `${PLANNING_BOARD_LAYOUT_KEY}:${userId}`;
}

export const PLANNING_GRID_COLS = 12;
/** Height of one row track in px; with the gap, one row unit is `PLANNING_ROW_UNIT` px. */
export const PLANNING_ROW_HEIGHT = 28;
export const PLANNING_GRID_GAP = 12;
export const PLANNING_ROW_UNIT = PLANNING_ROW_HEIGHT + PLANNING_GRID_GAP;
/** A box stays usable: three columns wide, tall enough for its header and one card (188px). */
export const PLANNING_BOX_MIN_W = 3;
export const PLANNING_BOX_MIN_H = 5;
export const PLANNING_BOX_MAX_H = 60;
/** Rows a folded box takes on screen (its header only). Never stored. */
export const PLANNING_COLLAPSED_H = 2;
/** Far enough down for any real board; keeps a corrupt `y` from making a huge grid. */
const MAX_Y = 500;

export type PlanningBoxRect = { x: number; y: number; w: number; h: number };
export type PlanningBoxes = Record<PlanningQuadrant, PlanningBoxRect>;
export type PlanningBoardLayout = { v: typeof PLANNING_BOARD_LAYOUT_VERSION; boxes: PlanningBoxes };

export const PLANNING_BOXES: readonly PlanningQuadrant[] = ['do', 'schedule', 'delegate', 'eliminate', 'unsorted'];

export type PlanningLayoutPreset = 'classic' | 'two' | 'three';

export const PLANNING_LAYOUT_PRESETS: ReadonlyArray<{ id: PlanningLayoutPreset; title: string }> = [
  { id: 'classic', title: t('Classic: 2×2 + side column') },
  { id: 'two', title: t('2 per row') },
  { id: 'three', title: t('3 per row') },
];

const QUADRANT_H = 9;

const PRESETS: Record<PlanningLayoutPreset, PlanningBoxes> = {
  classic: {
    do: { x: 0, y: 0, w: 4, h: QUADRANT_H },
    schedule: { x: 4, y: 0, w: 4, h: QUADRANT_H },
    delegate: { x: 0, y: QUADRANT_H, w: 4, h: QUADRANT_H },
    eliminate: { x: 4, y: QUADRANT_H, w: 4, h: QUADRANT_H },
    unsorted: { x: 8, y: 0, w: 4, h: 2 * QUADRANT_H },
  },
  two: {
    do: { x: 0, y: 0, w: 6, h: QUADRANT_H },
    schedule: { x: 6, y: 0, w: 6, h: QUADRANT_H },
    delegate: { x: 0, y: QUADRANT_H, w: 6, h: QUADRANT_H },
    eliminate: { x: 6, y: QUADRANT_H, w: 6, h: QUADRANT_H },
    unsorted: { x: 0, y: 2 * QUADRANT_H, w: 12, h: QUADRANT_H },
  },
  three: {
    do: { x: 0, y: 0, w: 4, h: QUADRANT_H },
    schedule: { x: 4, y: 0, w: 4, h: QUADRANT_H },
    delegate: { x: 8, y: 0, w: 4, h: QUADRANT_H },
    eliminate: { x: 0, y: QUADRANT_H, w: 4, h: QUADRANT_H },
    unsorted: { x: 4, y: QUADRANT_H, w: 8, h: QUADRANT_H },
  },
};

const copyBoxes = (boxes: PlanningBoxes): PlanningBoxes => ({
  do: { ...boxes.do },
  schedule: { ...boxes.schedule },
  delegate: { ...boxes.delegate },
  eliminate: { ...boxes.eliminate },
  unsorted: { ...boxes.unsorted },
});

export function planningPresetLayout(preset: PlanningLayoutPreset): PlanningBoardLayout {
  return { v: PLANNING_BOARD_LAYOUT_VERSION, boxes: copyBoxes(PRESETS[preset]) };
}

export function defaultPlanningBoardLayout(): PlanningBoardLayout {
  return planningPresetLayout('classic');
}

export function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Whole grid units inside the board: width first (so `x` can make room for it), then `x`. */
export function clampPlanningRect(rect: PlanningBoxRect): PlanningBoxRect {
  const w = clampNumber(Math.round(rect.w), PLANNING_BOX_MIN_W, PLANNING_GRID_COLS);
  const h = clampNumber(Math.round(rect.h), PLANNING_BOX_MIN_H, PLANNING_BOX_MAX_H);
  return {
    x: clampNumber(Math.round(rect.x), 0, PLANNING_GRID_COLS - w),
    y: clampNumber(Math.round(rect.y), 0, MAX_Y),
    w,
    h,
  };
}

const overlaps = (a: PlanningBoxRect, b: PlanningBoxRect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * Vertical compaction. Boxes are taken top to bottom (then left to right; `first` wins a tie
 * on its row, so a box just placed keeps the spot it was put on). Each box first moves down
 * below anything already placed that it overlaps, then floats up while the space above is
 * free. Whatever the order, the result never overlaps: every box is checked against all the
 * boxes placed before it, and floating up only enters space free of them.
 */
export function compactPlanningBoxes(boxes: PlanningBoxes, first?: PlanningQuadrant): PlanningBoxes {
  const order = [...PLANNING_BOXES].sort((a, b) => {
    const ra = boxes[a];
    const rb = boxes[b];
    if (ra.y !== rb.y) return ra.y - rb.y;
    if (a === first) return -1;
    if (b === first) return 1;
    return ra.x - rb.x || PLANNING_BOXES.indexOf(a) - PLANNING_BOXES.indexOf(b);
  });
  const placed: PlanningBoxRect[] = [];
  const out = copyBoxes(boxes);
  for (const q of order) {
    const r = { ...boxes[q] };
    for (let hit = placed.find((p) => overlaps(p, r)); hit; hit = placed.find((p) => overlaps(p, r))) {
      r.y = hit.y + hit.h;
    }
    while (r.y > 0 && !placed.some((p) => overlaps(p, { ...r, y: r.y - 1 }))) r.y -= 1;
    placed.push(r);
    out[q] = r;
  }
  return out;
}

/**
 * Puts `box` at `rect` (clamped to the grid and the minimum size) and lets the other boxes
 * make room, then compacts the board. The placed box wins: every box it lands on leaves,
 * whether that box starts above or below it (react-grid-layout's collision handling).
 *
 * - A box it lands on goes just above it when it fits there whole (row 0 or lower, over no
 *   other box). This is what lets a box be dragged down past the one below it: that box
 *   moves up into the room the dragged box left.
 * - Otherwise it is pushed down below the placed box, and any box that then overlaps a box
 *   already settled is pushed below that one, top to bottom, so nothing ends up overlapping.
 *
 * Plain compaction (sorting by row) would instead keep a box that starts higher where it is
 * and send the placed box under it, even when it was dropped over most of that box.
 */
export function placePlanningBox(layout: PlanningBoardLayout, box: PlanningQuadrant, rect: PlanningBoxRect): PlanningBoardLayout {
  const boxes = copyBoxes(layout.boxes);
  const placed = clampPlanningRect(rect);
  boxes[box] = placed;
  const others = PLANNING_BOXES.filter((q) => q !== box).sort(
    (a, b) => boxes[a].y - boxes[b].y || boxes[a].x - boxes[b].x || PLANNING_BOXES.indexOf(a) - PLANNING_BOXES.indexOf(b),
  );
  const settled: PlanningBoxRect[] = [placed];
  for (const q of others) {
    const r = { ...boxes[q] };
    if (overlaps(r, placed)) {
      const above = { ...r, y: placed.y - r.h };
      if (above.y >= 0 && !PLANNING_BOXES.some((o) => o !== q && overlaps(boxes[o], above))) r.y = above.y;
    }
    for (let hit = settled.find((p) => overlaps(p, r)); hit; hit = settled.find((p) => overlaps(p, r))) {
      r.y = hit.y + hit.h;
    }
    boxes[q] = r;
    settled.push(r);
  }
  return { v: PLANNING_BOARD_LAYOUT_VERSION, boxes: compactPlanningBoxes(boxes, box) };
}

export function movePlanningBox(layout: PlanningBoardLayout, box: PlanningQuadrant, x: number, y: number): PlanningBoardLayout {
  return placePlanningBox(layout, box, { ...layout.boxes[box], x, y });
}

/** Resizes from the box's own top left corner: it never grows past the right edge of the grid. */
export function resizePlanningBox(layout: PlanningBoardLayout, box: PlanningQuadrant, w: number, h: number): PlanningBoardLayout {
  const r = layout.boxes[box];
  return placePlanningBox(layout, box, { ...r, w: Math.min(w, PLANNING_GRID_COLS - r.x), h });
}

export function samePlanningBoxes(a: PlanningBoxes, b: PlanningBoxes): boolean {
  return PLANNING_BOXES.every((q) => {
    const ra = a[q];
    const rb = b[q];
    return ra.x === rb.x && ra.y === rb.y && ra.w === rb.w && ra.h === rb.h;
  });
}

/** The boxes in reading order: top to bottom, then left to right (the stacked, narrow order). */
export function planningBoxOrder(boxes: PlanningBoxes): PlanningQuadrant[] {
  return [...PLANNING_BOXES].sort(
    (a, b) => boxes[a].y - boxes[b].y || boxes[a].x - boxes[b].x || PLANNING_BOXES.indexOf(a) - PLANNING_BOXES.indexOf(b),
  );
}

/** Row just below the lowest box. */
export function planningBoardBottom(boxes: PlanningBoxes): number {
  return Math.max(...PLANNING_BOXES.map((q) => boxes[q].y + boxes[q].h));
}

/**
 * What is drawn: folded boxes take only their header's rows and the rest is compacted, so a
 * folded box does not leave a hole. The stored layout keeps the box's real height.
 */
export function planningViewBoxes(boxes: PlanningBoxes, folded: readonly PlanningQuadrant[]): PlanningBoxes {
  if (folded.length === 0) return boxes;
  const shown = copyBoxes(boxes);
  for (const q of folded) shown[q] = { ...shown[q], h: PLANNING_COLLAPSED_H };
  return compactPlanningBoxes(shown);
}

export type PlanningStepKey = 'left' | 'right' | 'up' | 'down';

/**
 * One keyboard step while a box is picked up. `target` is where the user is asking for the
 * box to go (a compacted box may land higher); the result is always computed from `start`
 * (the layout when the box was picked up), so going back undoes the push of other boxes.
 *
 * - Move left/right: one column.
 * - Move up/down: the next row that changes the board (a box that only floats back to where
 *   it was would make the key look dead).
 * - Resize (`resize`): one column wider or narrower, one row taller or shorter (no height
 *   steps for a box in `folded`: it is drawn header-high).
 *
 * Null when the box cannot go that way (edge of the grid, minimum or maximum size).
 */
export function planningKeyboardStep(
  start: PlanningBoardLayout,
  current: PlanningBoardLayout,
  box: PlanningQuadrant,
  target: PlanningBoxRect,
  key: PlanningStepKey,
  resize: boolean,
  folded: readonly PlanningQuadrant[] = [],
): { target: PlanningBoxRect; layout: PlanningBoardLayout } | null {
  const isFolded = folded.includes(box);
  if (resize) {
    // A folded box is drawn header-high whatever its height: a height step would show nothing.
    if (isFolded && (key === 'up' || key === 'down')) return null;
    const w = key === 'right' ? target.w + 1 : key === 'left' ? target.w - 1 : target.w;
    const h = key === 'down' ? target.h + 1 : key === 'up' ? target.h - 1 : target.h;
    const next = {
      ...target,
      w: clampNumber(w, PLANNING_BOX_MIN_W, PLANNING_GRID_COLS - target.x),
      h: clampNumber(h, PLANNING_BOX_MIN_H, PLANNING_BOX_MAX_H),
    };
    if (next.w === target.w && next.h === target.h) return null;
    return { target: next, layout: placePlanningBox(start, box, next) };
  }
  if (key === 'left' || key === 'right') {
    const x = clampNumber(target.x + (key === 'right' ? 1 : -1), 0, PLANNING_GRID_COLS - target.w);
    if (x === target.x) return null;
    const next = { ...target, x };
    return { target: next, layout: placePlanningBox(start, box, next) };
  }
  const step = key === 'down' ? 1 : -1;
  const limit = planningBoardBottom(current.boxes) + 1;
  // Compared as drawn: with a folded box, a change of the stored layout may show nothing.
  const drawn = planningViewBoxes(current.boxes, folded);
  for (let y = target.y + step; y >= 0 && y <= limit; y += step) {
    const next = { ...target, y };
    const layout = placePlanningBox(start, box, next);
    if (!samePlanningBoxes(planningViewBoxes(layout.boxes, folded), drawn)) return { target: next, layout };
  }
  return null;
}

const isFiniteNumber = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

function parseRect(raw: unknown): PlanningBoxRect | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const { x, y, w, h } = raw as Record<string, unknown>;
  if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(w) || !isFiniteNumber(h)) return null;
  return clampPlanningRect({ x, y, w, h });
}

/**
 * Reads a stored layout. Anything unreadable, from another version or of the wrong shape
 * gives the default; a single unreadable box gets its default place. Overlaps (hand-edited
 * or corrupt data) are resolved by compaction. Never throws.
 */
export function parsePlanningBoardLayout(raw: string | null): PlanningBoardLayout {
  const fallback = defaultPlanningBoardLayout();
  if (!raw) return fallback;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return fallback;
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return fallback;
  const o = data as Record<string, unknown>;
  if (o.v !== PLANNING_BOARD_LAYOUT_VERSION || typeof o.boxes !== 'object' || o.boxes === null) return fallback;
  const stored = o.boxes as Record<string, unknown>;
  const boxes = copyBoxes(fallback.boxes);
  for (const q of PLANNING_BOXES) boxes[q] = parseRect(stored[q]) ?? boxes[q];
  return { v: PLANNING_BOARD_LAYOUT_VERSION, boxes: compactPlanningBoxes(boxes) };
}

export function serialisePlanningBoardLayout(layout: PlanningBoardLayout): string {
  return JSON.stringify({ v: layout.v, boxes: layout.boxes });
}

export function isDefaultPlanningBoardLayout(layout: PlanningBoardLayout): boolean {
  return samePlanningBoxes(layout.boxes, defaultPlanningBoardLayout().boxes);
}

/** Which preset the layout is, if any (the Layout menu marks it). */
export function planningPresetOf(layout: PlanningBoardLayout): PlanningLayoutPreset | null {
  return PLANNING_LAYOUT_PRESETS.find((p) => samePlanningBoxes(layout.boxes, PRESETS[p.id]))?.id ?? null;
}

/** CSS grid placement of one box (1-based lines). */
export function planningGridPlacement(rect: PlanningBoxRect): { column: string; row: string } {
  return { column: `${rect.x + 1} / span ${rect.w}`, row: `${rect.y + 1} / span ${rect.h}` };
}
