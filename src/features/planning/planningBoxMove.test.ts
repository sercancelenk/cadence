import { describe, expect, it } from 'vitest';
import {
  isPlanningArrowKey,
  planningBoxDragId,
  planningBoxDragOf,
  planningResizeDragId,
  planningStepOfKey,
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
