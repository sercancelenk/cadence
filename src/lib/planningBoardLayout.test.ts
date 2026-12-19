import { describe, expect, it } from 'vitest';
import {
  PLANNING_BOARD_LAYOUT_KEY,
  PLANNING_BOXES,
  PLANNING_BOX_MAX_H,
  PLANNING_BOX_MIN_H,
  PLANNING_BOX_MIN_W,
  PLANNING_COLLAPSED_H,
  PLANNING_GRID_COLS,
  clampPlanningRect,
  compactPlanningBoxes,
  defaultPlanningBoardLayout,
  isDefaultPlanningBoardLayout,
  movePlanningBox,
  parsePlanningBoardLayout,
  placePlanningBox,
  planningBoardBottom,
  planningBoardLayoutKey,
  planningBoxOrder,
  planningGridPlacement,
  planningKeyboardStep,
  planningPresetLayout,
  planningPresetOf,
  planningViewBoxes,
  resizePlanningBox,
  samePlanningBoxes,
  serialisePlanningBoardLayout,
  type PlanningBoardLayout,
  type PlanningBoxRect,
  type PlanningBoxes,
} from './planningBoardLayout';

const overlap = (a: PlanningBoxRect, b: PlanningBoxRect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** No two boxes overlap, every box is inside the 12 columns, and none can float up. */
function expectValid(boxes: PlanningBoxes) {
  for (const a of PLANNING_BOXES) {
    const r = boxes[a];
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.x + r.w).toBeLessThanOrEqual(PLANNING_GRID_COLS);
    for (const b of PLANNING_BOXES) if (a !== b) expect(overlap(r, boxes[b]), `${a} overlaps ${b}`).toBe(false);
    if (r.y > 0) {
      const up = { ...r, y: r.y - 1 };
      expect(PLANNING_BOXES.some((b) => b !== a && overlap(up, boxes[b])), `${a} could float up`).toBe(true);
    }
  }
}

const classic = defaultPlanningBoardLayout();

describe('presets and defaults', () => {
  it('the default is the classic 2x2 grid with Unsorted as a full-height side column', () => {
    expect(classic.boxes).toEqual({
      do: { x: 0, y: 0, w: 4, h: 9 },
      schedule: { x: 4, y: 0, w: 4, h: 9 },
      delegate: { x: 0, y: 9, w: 4, h: 9 },
      eliminate: { x: 4, y: 9, w: 4, h: 9 },
      unsorted: { x: 8, y: 0, w: 4, h: 18 },
    });
    expect(isDefaultPlanningBoardLayout(classic)).toBe(true);
    expect(planningPresetOf(classic)).toBe('classic');
  });

  it('2 per row and 3 per row are valid, compacted, and recognised', () => {
    const two = planningPresetLayout('two');
    expect([two.boxes.do.y, two.boxes.schedule.y, two.boxes.delegate.y]).toEqual([0, 0, 9]);
    expect(two.boxes.do.w).toBe(6);
    const three = planningPresetLayout('three');
    expect([three.boxes.do.x, three.boxes.schedule.x, three.boxes.delegate.x]).toEqual([0, 4, 8]);
    expect(three.boxes.delegate.y).toBe(0);
    for (const l of [classic, two, three]) {
      expectValid(l.boxes);
      expect(samePlanningBoxes(compactPlanningBoxes(l.boxes), l.boxes)).toBe(true);
    }
    expect(planningPresetOf(two)).toBe('two');
    expect(planningPresetOf(three)).toBe('three');
    expect(planningPresetOf(movePlanningBox(three, 'do', 1, 20))).toBeNull();
  });

  it('a preset is a fresh copy every time', () => {
    const a = planningPresetLayout('classic');
    a.boxes.do.w = 12;
    expect(planningPresetLayout('classic').boxes.do.w).toBe(4);
  });
});

describe('moving a box', () => {
  it('a box dropped on another pushes it down; the hole it left is compacted away', () => {
    // Do first onto Schedule's place: Schedule goes under it, Delegate floats up into the hole.
    const next = movePlanningBox(classic, 'do', 4, 0);
    expect(next.boxes.do).toEqual({ x: 4, y: 0, w: 4, h: 9 });
    expect(next.boxes.schedule).toEqual({ x: 4, y: 9, w: 4, h: 9 });
    expect(next.boxes.delegate).toEqual({ x: 0, y: 0, w: 4, h: 9 });
    expectValid(next.boxes);
  });

  it('builds a 3 per row board by moving boxes one at a time', () => {
    // Narrow Unsorted to the bottom, then move Delegate up next to Schedule.
    let l = movePlanningBox(classic, 'unsorted', 0, 30);
    expect(l.boxes.unsorted.y).toBe(18);
    l = movePlanningBox(l, 'delegate', 8, 0);
    expect(l.boxes.delegate).toEqual({ x: 8, y: 0, w: 4, h: 9 });
    expect(l.boxes.eliminate.y).toBe(9);
    expectValid(l.boxes);
  });

  it('moving down only changes the order once the box reaches the top of the one below', () => {
    expect(samePlanningBoxes(movePlanningBox(classic, 'do', 0, 8).boxes, classic.boxes)).toBe(true);
    // Delegate fits above the dropped box (in the hole Do first left), so it goes there.
    const below = movePlanningBox(classic, 'do', 0, 9);
    expect(below.boxes.delegate.y).toBe(0);
    expect(below.boxes.do.y).toBe(9);
    expectValid(below.boxes);
  });

  it('a box dropped over the lower part of a box that starts higher takes its place; that box is pushed down', () => {
    // Do first dropped at column 9, row 5: over Unsorted (rows 1-18), which cannot fit above it.
    const next = movePlanningBox(classic, 'do', 8, 4);
    expect(next.boxes.do).toEqual({ x: 8, y: 0, w: 4, h: 9 });
    expect(next.boxes.unsorted).toEqual({ x: 8, y: 9, w: 4, h: 18 });
    expect(next.boxes.delegate).toEqual({ x: 0, y: 0, w: 4, h: 9 });
    expectValid(next.boxes);
    // The same from below: Delegate dropped over the lower half of Do first goes above it.
    const up = movePlanningBox(classic, 'delegate', 0, 6);
    expect(up.boxes.delegate.y).toBe(0);
    expect(up.boxes.do.y).toBe(9);
    expectValid(up.boxes);
  });

  it('a box floats up to the first free row: nothing is left hanging', () => {
    const l = movePlanningBox(planningPresetLayout('two'), 'unsorted', 0, 200);
    expect(l.boxes.unsorted.y).toBe(18);
  });

  it('clamps to the 12 columns and to row 0', () => {
    const l = movePlanningBox(classic, 'unsorted', 40, -5);
    expect(l.boxes.unsorted.x).toBe(8);
    expect(l.boxes.unsorted.y).toBe(0);
    const left = movePlanningBox(classic, 'schedule', -3, 0);
    expect(left.boxes.schedule.x).toBe(0);
    expectValid(left.boxes);
  });

  it('never overlaps, whatever is asked (every box to every cell)', () => {
    for (const q of PLANNING_BOXES) {
      for (let x = -1; x <= PLANNING_GRID_COLS; x += 3) {
        for (let y = -1; y <= 40; y += 7) expectValid(movePlanningBox(classic, q, x, y).boxes);
      }
    }
  });

  it('does not change the layout it was given', () => {
    const before = serialisePlanningBoardLayout(classic);
    movePlanningBox(classic, 'do', 8, 3);
    expect(serialisePlanningBoardLayout(classic)).toBe(before);
  });
});

describe('resizing a box', () => {
  it('growing to the right pushes the neighbour down; shrinking lets boxes below float up', () => {
    const wide = resizePlanningBox(classic, 'do', 6, 9);
    expect(wide.boxes.do).toEqual({ x: 0, y: 0, w: 6, h: 9 });
    expect(wide.boxes.schedule.y).toBeGreaterThanOrEqual(9);
    expectValid(wide.boxes);
    const short = resizePlanningBox(classic, 'do', 4, 5);
    expect(short.boxes.delegate.y).toBe(5);
    expectValid(short.boxes);
  });

  it('keeps the minimum size and never grows past the right edge (the box does not slide left)', () => {
    const small = resizePlanningBox(classic, 'schedule', 1, 1);
    expect(small.boxes.schedule).toMatchObject({ w: PLANNING_BOX_MIN_W, h: PLANNING_BOX_MIN_H });
    const wide = resizePlanningBox(classic, 'unsorted', 30, 999);
    expect(wide.boxes.unsorted).toMatchObject({ x: 8, w: 4, h: PLANNING_BOX_MAX_H });
  });
});

describe('compaction', () => {
  it('resolves overlapping input, the placed box winning ties on its row', () => {
    const boxes: PlanningBoxes = {
      do: { x: 0, y: 0, w: 6, h: 5 },
      schedule: { x: 0, y: 0, w: 6, h: 5 },
      delegate: { x: 3, y: 2, w: 6, h: 5 },
      eliminate: { x: 0, y: 40, w: 3, h: 5 },
      unsorted: { x: 9, y: 0, w: 3, h: 5 },
    };
    const plain = compactPlanningBoxes(boxes);
    expect(plain.do.y).toBe(0);
    expect(plain.schedule.y).toBe(5);
    expectValid(plain);
    const placed = compactPlanningBoxes(boxes, 'schedule');
    expect(placed.schedule.y).toBe(0);
    expect(placed.do.y).toBe(5);
    expectValid(placed);
  });

  it('placePlanningBox clamps the rectangle it is given', () => {
    const l = placePlanningBox(classic, 'do', { x: 11.4, y: 2.6, w: 0, h: 2 });
    expect(l.boxes.do).toMatchObject({ x: 9, w: PLANNING_BOX_MIN_W, h: PLANNING_BOX_MIN_H });
    expect(clampPlanningRect({ x: -2, y: -1, w: 20, h: 1000 })).toEqual({ x: 0, y: 0, w: 12, h: PLANNING_BOX_MAX_H });
  });
});

describe('folded boxes, reading order, placement', () => {
  it('a folded box takes only its header rows on screen and the rest moves up', () => {
    const view = planningViewBoxes(classic.boxes, ['do']);
    expect(view.do.h).toBe(PLANNING_COLLAPSED_H);
    expect(view.delegate.y).toBe(PLANNING_COLLAPSED_H);
    expect(planningViewBoxes(classic.boxes, [])).toBe(classic.boxes);
    expect(classic.boxes.do.h).toBe(9);
  });

  it('reading order is top to bottom, then left to right', () => {
    expect(planningBoxOrder(classic.boxes)).toEqual(['do', 'schedule', 'unsorted', 'delegate', 'eliminate']);
    expect(planningBoxOrder(planningPresetLayout('two').boxes)).toEqual(['do', 'schedule', 'delegate', 'eliminate', 'unsorted']);
    expect(planningBoardBottom(classic.boxes)).toBe(18);
  });

  it('CSS grid lines are 1-based spans', () => {
    expect(planningGridPlacement({ x: 0, y: 9, w: 4, h: 9 })).toEqual({ column: '1 / span 4', row: '10 / span 9' });
  });
});

describe('keyboard steps', () => {
  const step = (l: PlanningBoardLayout, target: PlanningBoxRect, key: 'left' | 'right' | 'up' | 'down', resize = false) =>
    planningKeyboardStep(classic, l, 'do', target, key, resize);

  it('left and right move one column; the edge stops it', () => {
    const r = step(classic, classic.boxes.do, 'right');
    expect(r?.layout.boxes.do.x).toBe(1);
    expect(step(classic, classic.boxes.do, 'left')).toBeNull();
  });

  it('down skips rows that change nothing, and up comes back to where it was', () => {
    const down = step(classic, classic.boxes.do, 'down');
    expect(down?.layout.boxes.do).toEqual({ x: 0, y: 9, w: 4, h: 9 });
    expect(down?.layout.boxes.delegate.y).toBe(0);
    const up = down ? planningKeyboardStep(classic, down.layout, 'do', down.target, 'up', false) : null;
    expect(up && samePlanningBoxes(up.layout.boxes, classic.boxes)).toBe(true);
    // Already at the bottom of its column: nothing further down.
    const last = planningKeyboardStep(classic, classic, 'eliminate', classic.boxes.eliminate, 'down', false);
    expect(last).toBeNull();
    expect(step(classic, classic.boxes.do, 'up')).toBeNull();
  });

  it('Shift: wider, narrower, taller, shorter, within the limits', () => {
    expect(step(classic, classic.boxes.do, 'right', true)?.layout.boxes.do.w).toBe(5);
    expect(step(classic, classic.boxes.do, 'down', true)?.layout.boxes.do.h).toBe(10);
    expect(step(classic, classic.boxes.do, 'up', true)?.layout.boxes.do.h).toBe(8);
    const min = { ...classic.boxes.do, w: PLANNING_BOX_MIN_W, h: PLANNING_BOX_MIN_H };
    expect(step(classic, min, 'left', true)).toBeNull();
    expect(step(classic, min, 'up', true)).toBeNull();
    const edge = planningKeyboardStep(classic, classic, 'unsorted', classic.boxes.unsorted, 'right', true);
    expect(edge).toBeNull();
  });

  it('a folded box: no height steps (it is drawn header-high), width steps still work', () => {
    const elim = classic.boxes.eliminate;
    const folded = ['eliminate'] as const;
    expect(planningKeyboardStep(classic, classic, 'eliminate', elim, 'down', true, folded)).toBeNull();
    expect(planningKeyboardStep(classic, classic, 'eliminate', elim, 'up', true, folded)).toBeNull();
    expect(planningKeyboardStep(classic, classic, 'eliminate', elim, 'left', true, folded)?.layout.boxes.eliminate.w).toBe(3);
    // Unfolded, the same key changes the height.
    expect(planningKeyboardStep(classic, classic, 'eliminate', elim, 'down', true)?.layout.boxes.eliminate.h).toBe(10);
  });

  it('up and down compare what is drawn: a folded box skips rows that change nothing on screen', () => {
    // Folded Do first (drawn 2 rows) goes down: the first step that changes the drawn board.
    const down = planningKeyboardStep(classic, classic, 'do', classic.boxes.do, 'down', false, ['do']);
    expect(down).not.toBeNull();
    const drawn = (b: PlanningBoxes) => planningViewBoxes(b, ['do']);
    expect(samePlanningBoxes(drawn(down!.layout.boxes), drawn(classic.boxes))).toBe(false);
  });
});

describe('storage', () => {
  it('per-user key under the v2 name', () => {
    expect(PLANNING_BOARD_LAYOUT_KEY).toBe('cadence.planning.boardLayout.v2');
    expect(planningBoardLayoutKey('u1')).toBe('cadence.planning.boardLayout.v2:u1');
  });

  it('round-trips', () => {
    const l = movePlanningBox(planningPresetLayout('three'), 'unsorted', 0, 30);
    expect(parsePlanningBoardLayout(serialisePlanningBoardLayout(l))).toEqual(l);
  });

  it('anything unreadable or from another version gives the default, never throws', () => {
    for (const raw of [
      null,
      '',
      '{',
      'null',
      '[]',
      '42',
      '{"v":1,"slots":["do","schedule","delegate","eliminate","unsorted"]}',
      '{"v":2}',
      '{"v":2,"boxes":null}',
    ]) {
      expect(parsePlanningBoardLayout(raw), String(raw)).toEqual(defaultPlanningBoardLayout());
    }
  });

  it('a single bad box gets its default place; bad numbers are clamped; overlaps are resolved', () => {
    const raw = JSON.stringify({
      v: 2,
      boxes: {
        do: { x: 0, y: 0, w: 12, h: 5 },
        schedule: { x: 'a', y: 0, w: 4, h: 9 },
        delegate: { x: 0, y: 0, w: 99, h: -4 },
        eliminate: { x: 0, y: Number.MAX_SAFE_INTEGER, w: 3, h: 5 },
        unsorted: { x: 1e9, y: 3, w: 3.6, h: 7.2 },
      },
      extra: 'ignored',
    });
    const l = parsePlanningBoardLayout(raw);
    expect(l.boxes.do).toEqual({ x: 0, y: 0, w: 12, h: 5 });
    expect(l.boxes.schedule).toMatchObject({ x: 4, w: 4, h: 9 });
    expect(l.boxes.delegate).toMatchObject({ x: 0, w: 12, h: PLANNING_BOX_MIN_H });
    expect(l.boxes.unsorted).toMatchObject({ x: 8, w: 4, h: 7 });
    expectValid(l.boxes);
  });

  it('only the boxes are stored', () => {
    expect(JSON.parse(serialisePlanningBoardLayout(classic))).toEqual({ v: 2, boxes: classic.boxes });
  });
});
