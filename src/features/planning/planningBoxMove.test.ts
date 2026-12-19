import { describe, expect, it } from 'vitest';
import { planningBoxInDirection, planningBoxOfActive } from './planningBoxMove';

const r = (left: number, top: number, width: number, height: number) => ({ left, top, width, height });

describe('planningBoxInDirection', () => {
  // Wide window: 2x2 grid with the side column on the right.
  const wide = {
    do: r(0, 0, 300, 200),
    schedule: r(310, 0, 300, 200),
    delegate: r(0, 210, 300, 200),
    eliminate: r(310, 210, 300, 200),
    unsorted: r(620, 0, 300, 420),
  };
  const others = (from: keyof typeof wide) =>
    (Object.keys(wide) as (keyof typeof wide)[]).filter((b) => b !== from).map((box) => ({ box, rect: wide[box] }));

  it('follows the grid and reaches the side column', () => {
    expect(planningBoxInDirection(wide.do, others('do'), 'ArrowRight')).toBe('schedule');
    expect(planningBoxInDirection(wide.do, others('do'), 'ArrowDown')).toBe('delegate');
    expect(planningBoxInDirection(wide.schedule, others('schedule'), 'ArrowRight')).toBe('unsorted');
    expect(planningBoxInDirection(wide.eliminate, others('eliminate'), 'ArrowUp')).toBe('schedule');
    expect(planningBoxInDirection(wide.unsorted, others('unsorted'), 'ArrowLeft')).toBe('eliminate');
  });

  it('returns null when nothing lies that way or nothing is laid out', () => {
    expect(planningBoxInDirection(wide.do, others('do'), 'ArrowLeft')).toBeNull();
    expect(planningBoxInDirection(wide.do, others('do'), 'ArrowUp')).toBeNull();
    expect(planningBoxInDirection(wide.unsorted, others('unsorted'), 'ArrowRight')).toBeNull();
    const flat = r(0, 0, 0, 0);
    expect(planningBoxInDirection(flat, [{ box: 'do', rect: flat }], 'ArrowDown')).toBeNull();
  });

  it('works on the stacked narrow layout too (side column on top, one column)', () => {
    const stacked = [
      { box: 'unsorted', rect: r(0, 0, 600, 300) },
      { box: 'do', rect: r(0, 310, 600, 200) },
      { box: 'schedule', rect: r(0, 520, 600, 200) },
    ];
    expect(planningBoxInDirection(stacked[1].rect, stacked, 'ArrowUp')).toBe('unsorted');
    expect(planningBoxInDirection(stacked[1].rect, stacked, 'ArrowDown')).toBe('schedule');
    expect(planningBoxInDirection(stacked[1].rect, stacked, 'ArrowRight')).toBeNull();
  });
});

describe('planningBoxOfActive', () => {
  it('tells a box drag from a card drag', () => {
    expect(planningBoxOfActive({ data: { current: { type: 'box', box: 'do' } } })).toBe('do');
    expect(planningBoxOfActive({ data: { current: { quadrant: 'do' } } })).toBeNull();
    expect(planningBoxOfActive(null)).toBeNull();
  });
});
