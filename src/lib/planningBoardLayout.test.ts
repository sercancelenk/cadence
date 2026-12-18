import { describe, expect, it } from 'vitest';
import {
  PLANNING_BOX_MIN_WIDTH,
  PLANNING_COL_SPLIT_MAX,
  PLANNING_COL_SPLIT_MIN,
  PLANNING_ROW_MAX_HEIGHT,
  PLANNING_ROW_MIN_HEIGHT,
  PLANNING_SIDE_MAX_WIDTH,
  clampNumber,
  defaultPlanningBoardLayout,
  isDefaultPlanningBoardLayout,
  parsePlanningBoardLayout,
  planningBoardLayoutKey,
  planningBoardLayoutReducer as reduce,
  planningSlotOf,
  serialisePlanningBoardLayout,
  type PlanningBoardLayout,
} from './planningBoardLayout';

const D = defaultPlanningBoardLayout;

describe('planningBoardLayout parse', () => {
  it('missing, empty or unparsable storage gives the default', () => {
    expect(parsePlanningBoardLayout(null)).toEqual(D());
    expect(parsePlanningBoardLayout('')).toEqual(D());
    expect(parsePlanningBoardLayout('{not json')).toEqual(D());
  });

  it('wrong top-level shape or another version gives the default', () => {
    for (const raw of ['null', '42', '"x"', '[]', '{}', JSON.stringify({ ...D(), v: 2 }), JSON.stringify({ ...D(), v: '1' })]) {
      expect(parsePlanningBoardLayout(raw)).toEqual(D());
    }
  });

  it('round-trips a customised layout', () => {
    const custom: PlanningBoardLayout = {
      v: 1,
      slots: ['unsorted', 'schedule', 'delegate', 'eliminate', 'do'],
      side: 'start',
      colSplit: 0.62,
      rows: [320, null],
      sideWidth: 410,
    };
    expect(parsePlanningBoardLayout(serialisePlanningBoardLayout(custom))).toEqual(custom);
  });

  it('a bad field falls back to its own default and keeps the good ones', () => {
    const raw = JSON.stringify({
      v: 1,
      slots: ['do', 'do', 'delegate', 'eliminate', 'unsorted'],
      side: 'middle',
      colSplit: 'wide',
      rows: [300, 'tall'],
      sideWidth: 380,
    });
    expect(parsePlanningBoardLayout(raw)).toEqual({ ...D(), rows: [300, null], sideWidth: 380 });
  });

  it('rejects slots that are not a permutation of the five boxes', () => {
    for (const slots of [
      ['do', 'schedule', 'delegate', 'eliminate'],
      ['do', 'schedule', 'delegate', 'eliminate', 'later'],
      ['do', 'schedule', 'delegate', 'eliminate', 5],
      'do',
    ]) {
      expect(parsePlanningBoardLayout(JSON.stringify({ ...D(), slots })).slots).toEqual(D().slots);
    }
  });

  it('clamps stored sizes into the allowed range', () => {
    const raw = JSON.stringify({ ...D(), colSplit: 0.01, rows: [10, 99999], sideWidth: 5 });
    expect(parsePlanningBoardLayout(raw)).toMatchObject({
      colSplit: PLANNING_COL_SPLIT_MIN,
      rows: [PLANNING_ROW_MIN_HEIGHT, PLANNING_ROW_MAX_HEIGHT],
      sideWidth: PLANNING_BOX_MIN_WIDTH,
    });
    const big = JSON.stringify({ ...D(), colSplit: 3, sideWidth: 99999, rows: 'x' });
    expect(parsePlanningBoardLayout(big)).toMatchObject({
      colSplit: PLANNING_COL_SPLIT_MAX,
      sideWidth: PLANNING_SIDE_MAX_WIDTH,
      rows: [null, null],
    });
  });

  it('non-finite numbers are treated as missing', () => {
    // JSON cannot hold NaN/Infinity; they arrive as null.
    const raw = JSON.stringify({ ...D(), colSplit: Number.NaN, sideWidth: Number.POSITIVE_INFINITY });
    expect(parsePlanningBoardLayout(raw)).toMatchObject({ colSplit: 0.5, sideWidth: null });
  });
});

describe('planningBoardLayout reducer', () => {
  it('swaps two boxes, including a quadrant with the side column', () => {
    const next = reduce(D(), { type: 'swap', a: 'unsorted', b: 'do' });
    expect(next.slots).toEqual(['unsorted', 'schedule', 'delegate', 'eliminate', 'do']);
    expect(planningSlotOf(next, 'do')).toBe(4);
    expect(reduce(next, { type: 'swap', a: 'schedule', b: 'eliminate' }).slots).toEqual([
      'unsorted',
      'eliminate',
      'delegate',
      'schedule',
      'do',
    ]);
  });

  it('a swap with itself changes nothing', () => {
    const l = D();
    expect(reduce(l, { type: 'swap', a: 'do', b: 'do' })).toBe(l);
  });

  it('moves the side column and ignores a no-op', () => {
    const l = D();
    expect(reduce(l, { type: 'setSide', side: 'end' })).toBe(l);
    expect(reduce(l, { type: 'setSide', side: 'start' }).side).toBe('start');
  });

  it('clamps sizes to the minimums and maximums', () => {
    expect(reduce(D(), { type: 'setColSplit', value: 0 }).colSplit).toBe(PLANNING_COL_SPLIT_MIN);
    expect(reduce(D(), { type: 'setColSplit', value: 1 }).colSplit).toBe(PLANNING_COL_SPLIT_MAX);
    expect(reduce(D(), { type: 'setRow', row: 0, value: 20 }).rows).toEqual([PLANNING_ROW_MIN_HEIGHT, null]);
    expect(reduce(D(), { type: 'setRow', row: 1, value: 5000 }).rows).toEqual([null, PLANNING_ROW_MAX_HEIGHT]);
    expect(reduce(D(), { type: 'setSideWidth', value: 100 }).sideWidth).toBe(PLANNING_BOX_MIN_WIDTH);
    expect(reduce(D(), { type: 'setSideWidth', value: 5000 }).sideWidth).toBe(PLANNING_SIDE_MAX_WIDTH);
  });

  it('ignores non-finite sizes', () => {
    const l = D();
    expect(reduce(l, { type: 'setColSplit', value: Number.NaN })).toBe(l);
    expect(reduce(l, { type: 'setRow', row: 0, value: Number.NaN })).toBe(l);
    expect(reduce(l, { type: 'setSideWidth', value: Number.POSITIVE_INFINITY })).toBe(l);
  });

  it('null sizes go back to fit-content / the default side width', () => {
    let l = reduce(D(), { type: 'setRow', row: 0, value: 300 });
    l = reduce(l, { type: 'setSideWidth', value: 400 });
    l = reduce(l, { type: 'setRow', row: 0, value: null });
    l = reduce(l, { type: 'setSideWidth', value: null });
    expect(l).toEqual(D());
  });

  it('reset restores the default', () => {
    let l = reduce(D(), { type: 'swap', a: 'do', b: 'unsorted' });
    l = reduce(l, { type: 'setColSplit', value: 0.7 });
    expect(isDefaultPlanningBoardLayout(l)).toBe(false);
    expect(isDefaultPlanningBoardLayout(reduce(l, { type: 'reset' }))).toBe(true);
  });
});

describe('planningBoardLayout helpers', () => {
  it('namespaces the storage key per user', () => {
    expect(planningBoardLayoutKey('u1')).toBe('cadence.planning.boardLayout.v1:u1');
  });
  it('clampNumber', () => {
    expect(clampNumber(5, 0, 3)).toBe(3);
    expect(clampNumber(-1, 0, 3)).toBe(0);
    expect(clampNumber(2, 0, 3)).toBe(2);
  });
});
