import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import {
  PLANNING_BOX_MIN_WIDTH,
  PLANNING_COL_SPLIT_MAX,
  PLANNING_COL_SPLIT_MIN,
  PLANNING_ROW_MAX_HEIGHT,
  PLANNING_ROW_MIN_HEIGHT,
  PLANNING_SIDE_MAX_WIDTH,
  PLANNING_GRID_MIN_WIDTH,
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

/** Rendered sizes, in whole px (0 where nothing could be measured). */
type Measured = { colTotal: number; rows: [number, number]; side: number; layoutWidth: number };
const UNMEASURED: Measured = { colTotal: 0, rows: [0, 0], side: 0, layoutWidth: 0 };
const sameMeasured = (a: Measured, b: Measured) =>
  a.colTotal === b.colTotal &&
  a.rows[0] === b.rows[0] &&
  a.rows[1] === b.rows[1] &&
  a.side === b.side &&
  a.layoutWidth === b.layoutWidth;

const width = (el: Element | null | undefined) => el?.getBoundingClientRect().width ?? 0;
const height = (el: Element | null | undefined) => el?.getBoundingClientRect().height ?? 0;

/** Column share bounds that keep each grid column at least 240px wide in `total` px of columns. */
function colBounds(total: number): [number, number] {
  if (total <= 0) return [PLANNING_COL_SPLIT_MIN, PLANNING_COL_SPLIT_MAX];
  if (total < 2 * PLANNING_BOX_MIN_WIDTH) return [0.5, 0.5];
  const m = PLANNING_BOX_MIN_WIDTH / total;
  return [Math.max(PLANNING_COL_SPLIT_MIN, m), Math.min(PLANNING_COL_SPLIT_MAX, 1 - m)];
}

/** Widest the side column may be in a layout `total` px wide: the grid keeps two 240px columns. */
function sideMaxFor(total: number): number {
  if (total <= 0) return PLANNING_SIDE_MAX_WIDTH;
  const room = total - PLANNING_SPLITTER_SIZE - PLANNING_GRID_MIN_WIDTH;
  return clampNumber(room, PLANNING_BOX_MIN_WIDTH, PLANNING_SIDE_MAX_WIDTH);
}

/**
 * Pointer and keyboard resizing for the board's four bars. Sizes that depend on the window
 * (240px per column, room left for the grid) are measured from the DOM at the moment of use;
 * where nothing can be measured (no layout), only the width-independent bounds apply.
 *
 * The ARIA values (now, min, max) come from the rendered sizes, measured after each commit
 * and when the board is resized, but not during a pointer drag (they are re-read on release).
 * A size that follows the content still reports its measured px.
 */
export function usePlanningBoardResize(
  rootRef: RefObject<HTMLElement | null>,
  { layout, apply, persist }: PlanningBoardLayoutApi,
  titleOf: (box: PlanningQuadrant) => string,
): Record<PlanningSplitId, SplitterWiring> {
  const start = useRef<{ layout: PlanningBoardLayout; value: number; total: number; max: number } | null>(null);
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const [measured, setMeasured] = useState<Measured>(UNMEASURED);

  const box = (q: PlanningQuadrant) => rootRef.current?.querySelector<HTMLElement>(`#${planningBoxId(q)}`) ?? null;

  const remeasure = useCallback(() => {
    const root = rootRef.current;
    if (!root || start.current) return;
    const { slots } = layoutRef.current;
    const at = (q: PlanningQuadrant) => root.querySelector<HTMLElement>(`#${planningBoxId(q)}`);
    const rowOf = (r: 0 | 1) => Math.round(Math.max(height(at(slots[r * 2])), height(at(slots[r * 2 + 1]))));
    const next: Measured = {
      colTotal: Math.round(width(at(slots[0])) + width(at(slots[1]))),
      rows: [rowOf(0), rowOf(1)],
      side: Math.round(width(at(slots[PLANNING_SIDE_SLOT]))),
      layoutWidth: Math.round(width(root.querySelector('.planning-matrix__layout'))),
    };
    setMeasured((prev) => (sameMeasured(prev, next) ? prev : next));
  }, [rootRef]);

  // After every commit (a change of layout or content); a no-op when nothing moved.
  useLayoutEffect(() => remeasure());
  // Window resizes change the sizes without a render.
  useEffect(() => {
    const root = rootRef.current;
    if (!root || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => remeasure());
    ro.observe(root);
    return () => ro.disconnect();
  }, [rootRef, remeasure]);

  const endDrag = () => {
    start.current = null;
    remeasure();
  };

  // ---- Grid columns: share of the grid width for the left column ----------
  const colWidths = () => {
    const left = width(box(layout.slots[0]));
    return { left, total: left + width(box(layout.slots[1])) };
  };
  const setCol = (value: number, total: number, transient = false) => {
    const [min, max] = colBounds(total);
    apply({ type: 'setColSplit', value: clampNumber(value, min, max) }, { transient });
  };
  const [colMin, colMax] = colBounds(measured.colTotal);
  // The share the board shows: CSS keeps each column at 240px whatever share is saved.
  const colShown = clampNumber(layout.colSplit, colMin, colMax);
  const colPct = Math.round(colShown * 100);

  // ---- Rows: px height, or null to fit the content -------------------------
  const rowMeasured = (r: 0 | 1) =>
    Math.max(height(box(layout.slots[r * 2])), height(box(layout.slots[r * 2 + 1]))) || PLANNING_ROW_MIN_HEIGHT;
  const rowCurrent = (r: 0 | 1) => layout.rows[r] ?? rowMeasured(r);
  const row = (r: 0 | 1): SplitterWiring => {
    const h = layout.rows[r];
    const shown = h ?? (measured.rows[r] || PLANNING_ROW_MIN_HEIGHT);
    return {
      label: r === 0 ? 'Resize top row' : 'Resize bottom row',
      valueNow: clampNumber(shown, PLANNING_ROW_MIN_HEIGHT, PLANNING_ROW_MAX_HEIGHT),
      valueMin: PLANNING_ROW_MIN_HEIGHT,
      valueMax: PLANNING_ROW_MAX_HEIGHT,
      valueText: h !== null ? `${h} pixels` : measured.rows[r] ? `Fits content, ${shown} pixels` : 'Fits content',
      controls: [layout.slots[r * 2], layout.slots[r * 2 + 1]].map(planningBoxId).join(' '),
      onDragStart: () => {
        start.current = { layout, value: rowCurrent(r), total: 0, max: 0 };
      },
      onDrag: (d) => {
        if (start.current) apply({ type: 'setRow', row: r, value: start.current.value + d }, { transient: true });
      },
      onDragEnd: () => {
        endDrag();
        persist();
      },
      onDragCancel: () => {
        const s = start.current;
        endDrag();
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
  const sideMax = () => sideMaxFor(width(rootRef.current?.querySelector('.planning-matrix__layout')));
  // What the board shows: CSS keeps the grid's room, so a saved width can be wider than drawn.
  const sideCurrent = () =>
    clampNumber(layout.sideWidth ?? (width(box(sideBox)) || SIDE_DEFAULT_WIDTH), PLANNING_BOX_MIN_WIDTH, sideMax());
  const sideMaxShown = sideMaxFor(measured.layoutWidth);
  const sideShown = Math.round(
    clampNumber(layout.sideWidth ?? (measured.side || SIDE_DEFAULT_WIDTH), PLANNING_BOX_MIN_WIDTH, sideMaxShown),
  );
  const setSide = (value: number, max: number, transient = false) =>
    apply({ type: 'setSideWidth', value: clampNumber(value, PLANNING_BOX_MIN_WIDTH, max) }, { transient });
  // Moving the bar towards the side column makes it narrower.
  const sideSign = layout.side === 'end' ? -1 : 1;

  return {
    col: {
      label: 'Resize grid columns',
      valueNow: colPct,
      valueMin: Math.round(colMin * 100),
      valueMax: Math.round(colMax * 100),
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
        endDrag();
        persist();
      },
      onDragCancel: () => {
        const s = start.current;
        endDrag();
        if (s) apply({ type: 'setColSplit', value: s.layout.colSplit }, { transient: true });
      },
      onStep: (dir, big) => {
        const { total } = colWidths();
        const [min, max] = colBounds(total);
        setCol(clampNumber(layout.colSplit, min, max) + dir * (big ? SPLIT_STEP_BIG : SPLIT_STEP), total);
      },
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
      valueNow: sideShown,
      valueMin: PLANNING_BOX_MIN_WIDTH,
      valueMax: sideMaxShown,
      valueText:
        layout.sideWidth !== null ? `${sideShown} pixels` : measured.side ? `Default width, ${sideShown} pixels` : 'Default width',
      controls: planningBoxId(sideBox),
      onDragStart: () => {
        start.current = { layout, value: sideCurrent(), total: 0, max: sideMax() };
      },
      onDrag: (d) => {
        const s = start.current;
        if (s) setSide(s.value + sideSign * d, s.max, true);
      },
      onDragEnd: () => {
        endDrag();
        persist();
      },
      onDragCancel: () => {
        const s = start.current;
        endDrag();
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
