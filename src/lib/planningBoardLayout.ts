import type { PlanningQuadrant } from './planningMatrix';

/**
 * Where the boxes of the Planning board sit and how big they are.
 *
 * A device-only UI preference (localStorage, per user). It never touches workspace
 * data: task placement stays in the todo items, this only says which box is drawn where.
 *
 * Slots: 0..3 are the 2x2 grid (top left, top right, bottom left, bottom right),
 * 4 is the side column.
 */
export const PLANNING_BOARD_LAYOUT_VERSION = 1;
export const PLANNING_BOARD_LAYOUT_KEY = 'cadence.planning.boardLayout.v1';

export function planningBoardLayoutKey(userId: string): string {
  return `${PLANNING_BOARD_LAYOUT_KEY}:${userId}`;
}

export type PlanningSlots = [PlanningQuadrant, PlanningQuadrant, PlanningQuadrant, PlanningQuadrant, PlanningQuadrant];
export type PlanningSideEdge = 'start' | 'end';
/** A row height in px, or null to fit the content (the original behaviour). */
export type PlanningRowHeight = number | null;

export type PlanningBoardLayout = {
  v: typeof PLANNING_BOARD_LAYOUT_VERSION;
  slots: PlanningSlots;
  /** Side column on the left (start) or right (end) of the grid. */
  side: PlanningSideEdge;
  /** Share of the grid width taken by the left column. */
  colSplit: number;
  rows: [PlanningRowHeight, PlanningRowHeight];
  /** Side column width in px, or null for the original 260–320px column. */
  sideWidth: number | null;
};

export const PLANNING_SIDE_SLOT = 4;
export const PLANNING_SLOT_NAMES = ['top left', 'top right', 'bottom left', 'bottom right', 'side column'] as const;

/** A box stays usable: wide enough for a card, tall enough for its header and one card. */
export const PLANNING_BOX_MIN_WIDTH = 240;
export const PLANNING_ROW_MIN_HEIGHT = 160;
export const PLANNING_ROW_MAX_HEIGHT = 1600;
export const PLANNING_SIDE_MAX_WIDTH = 1200;
/** Width-independent bounds for the column share; the board narrows them to keep 240px per column. */
export const PLANNING_COL_SPLIT_MIN = 0.15;
export const PLANNING_COL_SPLIT_MAX = 0.85;
/** Width of the splitter tracks (the old 12px grid gap). */
export const PLANNING_SPLITTER_SIZE = 12;

const BOXES: readonly PlanningQuadrant[] = ['do', 'schedule', 'delegate', 'eliminate', 'unsorted'];

export function defaultPlanningBoardLayout(): PlanningBoardLayout {
  return {
    v: PLANNING_BOARD_LAYOUT_VERSION,
    slots: ['do', 'schedule', 'delegate', 'eliminate', 'unsorted'],
    side: 'end',
    colSplit: 0.5,
    rows: [null, null],
    sideWidth: null,
  };
}

export function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

const isFiniteNumber = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

function parseSlots(raw: unknown): PlanningSlots | null {
  if (!Array.isArray(raw) || raw.length !== BOXES.length) return null;
  if (!raw.every((x): x is PlanningQuadrant => typeof x === 'string' && (BOXES as readonly string[]).includes(x))) return null;
  if (new Set(raw).size !== BOXES.length) return null;
  return [raw[0], raw[1], raw[2], raw[3], raw[4]];
}

function parseRow(raw: unknown): PlanningRowHeight {
  return isFiniteNumber(raw) ? clampNumber(Math.round(raw), PLANNING_ROW_MIN_HEIGHT, PLANNING_ROW_MAX_HEIGHT) : null;
}

/**
 * Reads a stored layout. Anything unreadable, from another version or of the wrong shape
 * gives the default; a single bad field falls back to its own default. Never throws.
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
  if (o.v !== PLANNING_BOARD_LAYOUT_VERSION) return fallback;
  const rows = Array.isArray(o.rows) && o.rows.length === 2 ? o.rows : [];
  return {
    v: PLANNING_BOARD_LAYOUT_VERSION,
    slots: parseSlots(o.slots) ?? fallback.slots,
    side: o.side === 'start' || o.side === 'end' ? o.side : fallback.side,
    colSplit: isFiniteNumber(o.colSplit)
      ? clampNumber(o.colSplit, PLANNING_COL_SPLIT_MIN, PLANNING_COL_SPLIT_MAX)
      : fallback.colSplit,
    rows: [parseRow(rows[0]), parseRow(rows[1])],
    sideWidth: isFiniteNumber(o.sideWidth)
      ? clampNumber(Math.round(o.sideWidth), PLANNING_BOX_MIN_WIDTH, PLANNING_SIDE_MAX_WIDTH)
      : null,
  };
}

export function serialisePlanningBoardLayout(layout: PlanningBoardLayout): string {
  return JSON.stringify(layout);
}

export function isDefaultPlanningBoardLayout(layout: PlanningBoardLayout): boolean {
  return serialisePlanningBoardLayout(layout) === serialisePlanningBoardLayout(defaultPlanningBoardLayout());
}

export type PlanningBoardLayoutAction =
  | { type: 'swap'; a: PlanningQuadrant; b: PlanningQuadrant }
  | { type: 'setSide'; side: PlanningSideEdge }
  | { type: 'setColSplit'; value: number }
  | { type: 'setRow'; row: 0 | 1; value: PlanningRowHeight }
  | { type: 'setSideWidth'; value: number | null }
  | { type: 'reset' };

/** Pure: every size is clamped to the width-independent bounds. */
export function planningBoardLayoutReducer(
  layout: PlanningBoardLayout,
  action: PlanningBoardLayoutAction,
): PlanningBoardLayout {
  switch (action.type) {
    case 'swap': {
      const i = layout.slots.indexOf(action.a);
      const j = layout.slots.indexOf(action.b);
      if (i < 0 || j < 0 || i === j) return layout;
      const slots: PlanningSlots = [...layout.slots];
      slots[i] = action.b;
      slots[j] = action.a;
      return { ...layout, slots };
    }
    case 'setSide':
      return layout.side === action.side ? layout : { ...layout, side: action.side };
    case 'setColSplit': {
      if (!Number.isFinite(action.value)) return layout;
      return { ...layout, colSplit: clampNumber(action.value, PLANNING_COL_SPLIT_MIN, PLANNING_COL_SPLIT_MAX) };
    }
    case 'setRow': {
      const value = action.value === null ? null : parseRow(action.value);
      if (action.value !== null && value === null) return layout;
      const rows: [PlanningRowHeight, PlanningRowHeight] = [...layout.rows];
      rows[action.row] = value;
      return { ...layout, rows };
    }
    case 'setSideWidth': {
      if (action.value === null) return { ...layout, sideWidth: null };
      if (!Number.isFinite(action.value)) return layout;
      return { ...layout, sideWidth: clampNumber(Math.round(action.value), PLANNING_BOX_MIN_WIDTH, PLANNING_SIDE_MAX_WIDTH) };
    }
    case 'reset':
      return defaultPlanningBoardLayout();
  }
}

/** Which slot a box is in. */
export function planningSlotOf(layout: PlanningBoardLayout, box: PlanningQuadrant): number {
  return layout.slots.indexOf(box);
}
