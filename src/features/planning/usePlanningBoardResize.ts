import { useRef, type RefObject } from 'react';
import {
  PLANNING_BOX_MIN_WIDTH,
  PLANNING_COL_SPLIT_MAX,
  PLANNING_COL_SPLIT_MIN,
  PLANNING_ROW_MAX_HEIGHT,
  PLANNING_ROW_MIN_HEIGHT,
  PLANNING_SIDE_MAX_WIDTH,
  PLANNING_SIDE_SLOT,
  PLANNING_SPLITTER_SIZE,
  clampNumber,
  type PlanningBoardLayout,
} from '../../lib/planningBoardLayout';
import type { PlanningQuadrant } from '../../lib/planningMatrix';
import type { PlanningBoardLayoutApi } from './usePlanningBoardLayout';
import { planningBoxId } from './PlanningMatrix';
import type { PlanningSplitterProps } from './PlanningSplitter';

/** The width the side column has when the user never resized it (the old CSS maximum). */
const SIDE_DEFAULT_WIDTH = 320;
const PX_STEP = 16;
const PX_STEP_BIG = 64;
const SPLIT_STEP = 0.02;
const SPLIT_STEP_BIG = 0.1;

export type PlanningSplitId = 'col' | 'row0' | 'row1' | 'side';
type SplitterWiring = Omit<PlanningSplitterProps, 'orientation' | 'className'>;

/**
 * Pointer and keyboard resizing for the board's four bars. Sizes that depend on the window
 * (240px per column, room left for the grid) are measured from the DOM at the moment of use;
 * where nothing can be measured (no layout), only the width-independent bounds apply.
 */
export function usePlanningBoardResize(
  rootRef: RefObject<HTMLElement | null>,
  { layout, apply, persist }: PlanningBoardLayoutApi,
  titleOf: (box: PlanningQuadrant) => string,
): Record<PlanningSplitId, SplitterWiring> {
  const start = useRef<{ layout: PlanningBoardLayout; value: number; total: number; max: number } | null>(null);

  const box = (q: PlanningQuadrant) => rootRef.current?.querySelector<HTMLElement>(`#${planningBoxId(q)}`) ?? null;
  const width = (el: Element | null | undefined) => el?.getBoundingClientRect().width ?? 0;
  const height = (el: Element | null | undefined) => el?.getBoundingClientRect().height ?? 0;

  // ---- Grid columns: share of the grid width for the left column ----------
  const colWidths = () => {
    const left = width(box(layout.slots[0]));
    return { left, total: left + width(box(layout.slots[1])) };
  };
  const colBounds = (total: number): [number, number] => {
    if (total <= 0) return [PLANNING_COL_SPLIT_MIN, PLANNING_COL_SPLIT_MAX];
    if (total < 2 * PLANNING_BOX_MIN_WIDTH) return [0.5, 0.5];
    const m = PLANNING_BOX_MIN_WIDTH / total;
    return [Math.max(PLANNING_COL_SPLIT_MIN, m), Math.min(PLANNING_COL_SPLIT_MAX, 1 - m)];
  };
  const setCol = (value: number, total: number, transient = false) => {
    const [min, max] = colBounds(total);
    apply({ type: 'setColSplit', value: clampNumber(value, min, max) }, { transient });
  };
  const colPct = Math.round(layout.colSplit * 100);

  // ---- Rows: px height, or null to fit the content -------------------------
  const rowMeasured = (r: 0 | 1) =>
    Math.max(height(box(layout.slots[r * 2])), height(box(layout.slots[r * 2 + 1]))) || PLANNING_ROW_MIN_HEIGHT;
  const rowCurrent = (r: 0 | 1) => layout.rows[r] ?? rowMeasured(r);
  const row = (r: 0 | 1): SplitterWiring => {
    const h = layout.rows[r];
    return {
      label: r === 0 ? 'Resize top row' : 'Resize bottom row',
      valueNow: h ?? undefined,
      valueMin: PLANNING_ROW_MIN_HEIGHT,
      valueMax: PLANNING_ROW_MAX_HEIGHT,
      valueText: h === null ? 'Fits content' : `${h} pixels`,
      controls: [layout.slots[r * 2], layout.slots[r * 2 + 1]].map(planningBoxId).join(' '),
      onDragStart: () => {
        start.current = { layout, value: rowCurrent(r), total: 0, max: 0 };
      },
      onDrag: (d) => {
        if (start.current) apply({ type: 'setRow', row: r, value: start.current.value + d }, { transient: true });
      },
      onDragEnd: () => {
        start.current = null;
        persist();
      },
      onDragCancel: () => {
        const s = start.current;
        start.current = null;
        if (s) apply({ type: 'setRow', row: r, value: s.layout.rows[r] }, { transient: true });
      },
      onStep: (dir, big) => apply({ type: 'setRow', row: r, value: rowCurrent(r) + dir * (big ? PX_STEP_BIG : PX_STEP) }),
      onBoundary: (edge) =>
        apply({ type: 'setRow', row: r, value: edge === 'min' ? PLANNING_ROW_MIN_HEIGHT : PLANNING_ROW_MAX_HEIGHT }),
      onReset: () => apply({ type: 'setRow', row: r, value: null }),
    };
  };

  // ---- Side column: px width ----------------------------------------------
  const sideBox = layout.slots[PLANNING_SIDE_SLOT];
  const sideMax = () => {
    const total = width(rootRef.current?.querySelector('.planning-matrix__layout'));
    if (total <= 0) return PLANNING_SIDE_MAX_WIDTH;
    const room = total - PLANNING_SPLITTER_SIZE - (2 * PLANNING_BOX_MIN_WIDTH + PLANNING_SPLITTER_SIZE);
    return clampNumber(room, PLANNING_BOX_MIN_WIDTH, PLANNING_SIDE_MAX_WIDTH);
  };
  const sideCurrent = () => layout.sideWidth ?? (width(box(sideBox)) || SIDE_DEFAULT_WIDTH);
  const setSide = (value: number, max: number, transient = false) =>
    apply({ type: 'setSideWidth', value: clampNumber(value, PLANNING_BOX_MIN_WIDTH, max) }, { transient });
  // Moving the bar towards the side column makes it narrower.
  const sideSign = layout.side === 'end' ? -1 : 1;

  return {
    col: {
      label: 'Resize grid columns',
      valueNow: colPct,
      valueMin: Math.round(PLANNING_COL_SPLIT_MIN * 100),
      valueMax: Math.round(PLANNING_COL_SPLIT_MAX * 100),
      valueText: `Left ${colPct}%, right ${100 - colPct}%`,
      controls: layout.slots.slice(0, 4).map(planningBoxId).join(' '),
      onDragStart: () => {
        const { left, total } = colWidths();
        start.current = { layout, value: total > 0 ? left : layout.colSplit, total, max: 0 };
      },
      onDrag: (d) => {
        const s = start.current;
        if (s && s.total > 0) setCol((s.value + d) / s.total, s.total, true);
      },
      onDragEnd: () => {
        start.current = null;
        persist();
      },
      onDragCancel: () => {
        const s = start.current;
        start.current = null;
        if (s) apply({ type: 'setColSplit', value: s.layout.colSplit }, { transient: true });
      },
      onStep: (dir, big) => setCol(layout.colSplit + dir * (big ? SPLIT_STEP_BIG : SPLIT_STEP), colWidths().total),
      onBoundary: (edge) => {
        const [min, max] = colBounds(colWidths().total);
        setCol(edge === 'min' ? min : max, colWidths().total);
      },
      onReset: () => apply({ type: 'setColSplit', value: 0.5 }),
    },
    row0: row(0),
    row1: row(1),
    side: {
      label: `Resize side column (${titleOf(sideBox)})`,
      valueNow: layout.sideWidth ?? undefined,
      valueMin: PLANNING_BOX_MIN_WIDTH,
      valueMax: PLANNING_SIDE_MAX_WIDTH,
      valueText: layout.sideWidth === null ? 'Default width' : `${layout.sideWidth} pixels`,
      controls: planningBoxId(sideBox),
      onDragStart: () => {
        start.current = { layout, value: sideCurrent(), total: 0, max: sideMax() };
      },
      onDrag: (d) => {
        const s = start.current;
        if (s) setSide(s.value + sideSign * d, s.max, true);
      },
      onDragEnd: () => {
        start.current = null;
        persist();
      },
      onDragCancel: () => {
        const s = start.current;
        start.current = null;
        if (s) apply({ type: 'setSideWidth', value: s.layout.sideWidth }, { transient: true });
      },
      onStep: (dir, big) => setSide(sideCurrent() + sideSign * dir * (big ? PX_STEP_BIG : PX_STEP), sideMax()),
      onBoundary: (edge) => {
        const max = sideMax();
        setSide(edge === 'min' ? PLANNING_BOX_MIN_WIDTH : max, max);
      },
      onReset: () => apply({ type: 'setSideWidth', value: null }),
    },
  };
}
