import { describe, expect, it } from 'vitest';
import {
  clampPlanningTravel,
  isPlanningArrowKey,
  planningBoxDragId,
  planningBoxDragOf,
  planningResizeDragId,
  planningStepOfKey,
  planningTravelLimits,
} from './planningBoxMove';

const active = (current: unknown) => ({ data: { current } }) as Parameters<typeof planningBoxDragOf>[0];

describe('planningBoxDragOf', () => {
  it('tells box moves and resizes from card drags', () => {
    expect(planningBoxDragOf(active({ type: 'box', box: 'do' }))).toEqual({ type: 'box', box: 'do' });
    expect(planningBoxDragOf(active({ type: 'resize', box: 'unsorted', edge: 'se' }))).toEqual({
      type: 'resize',
      box: 'unsorted',
      edge: 'se',
    });
    // A sortable card carries its own data (no box).
    expect(planningBoxDragOf(active({ sortable: { containerId: 'x', index: 0, items: [] } }))).toBeNull();
    expect(planningBoxDragOf(active({ type: 'resize', box: 'do', edge: 'nw' }))).toBeNull();
    expect(planningBoxDragOf(active(undefined))).toBeNull();
    expect(planningBoxDragOf(null)).toBeNull();
  });

  it('ids never collide with card ids or each other', () => {
    expect(planningBoxDragId('do')).toBe('planning-box:do');
    expect(planningResizeDragId('do', 'e')).toBe('planning-resize:do:e');
    expect(planningResizeDragId('do', 's')).not.toBe(planningResizeDragId('do', 'se'));
  });
});

describe('sideways travel of a lifted box', () => {
  const grid = { left: 260, right: 1460 };

  it('keeps both edges of the box inside the grid', () => {
    const limits = planningTravelLimits(grid, { left: 660, right: 1060 });
    expect(limits).toEqual({ min: -400, max: 400 });
    expect(clampPlanningTravel(-900, limits)).toBe(-400);
    expect(clampPlanningTravel(120, limits)).toBe(120);
    expect(clampPlanningTravel(900, limits)).toBe(400);
  });

  it('never forces a box away from where it started', () => {
    // Sub-pixel rounding puts the box a hair past the right edge.
    expect(planningTravelLimits(grid, { left: 1060, right: 1460.4 })).toEqual({ min: -800, max: 0 });
    expect(planningTravelLimits(grid, { left: 259.6, right: 660 })).toEqual({ min: 0, max: 800 });
  });

  it('does not limit the travel when the grid cannot be measured', () => {
    expect(planningTravelLimits(undefined, { left: 0, right: 10 })).toBeNull();
    expect(planningTravelLimits(grid, undefined)).toBeNull();
    expect(planningTravelLimits({ left: 0, right: 0 }, { left: 0, right: 0 })).toBeNull();
    expect(clampPlanningTravel(900, null)).toBe(900);
  });
});

describe('arrow keys', () => {
  it('maps arrow keys to steps and ignores the rest', () => {
    expect(isPlanningArrowKey('ArrowUp')).toBe(true);
    expect(isPlanningArrowKey('Tab')).toBe(false);
    expect(planningStepOfKey('ArrowLeft')).toBe('left');
    expect(planningStepOfKey('ArrowRight')).toBe('right');
    expect(planningStepOfKey('ArrowUp')).toBe('up');
    expect(planningStepOfKey('ArrowDown')).toBe('down');
  });
});
