import { useRef } from 'react';
import { cleanup, fireEvent, render, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useStageTilt } from './useStageTilt';

function Harness() {
  const areaRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  useStageTilt(areaRef, stageRef);
  return (
    <div ref={areaRef} data-testid="area">
      <div ref={stageRef} data-testid="stage" />
    </div>
  );
}

/** Stage at left 100, top 200, 400 wide, 200 tall: centre is (300, 300). */
const RECT = { left: 100, top: 200, right: 500, bottom: 400, width: 400, height: 200, x: 100, y: 200, toJSON: () => ({}) };

let frames: Map<number, () => void>;
let nextFrame: number;
let cancelled: number[];
const flush = () => {
  const pending = [...frames.values()];
  frames.clear();
  for (const cb of pending) cb();
};

function setReducedMotion(reduce: boolean | 'missing') {
  if (reduce === 'missing') {
    // @ts-expect-error simulating an environment without matchMedia
    delete window.matchMedia;
    return;
  }
  window.matchMedia = vi.fn((query: string) => ({ matches: reduce && query === '(prefers-reduced-motion: reduce)' })) as unknown as typeof window.matchMedia;
}

const setup = (rect: Partial<typeof RECT> = {}) => {
  const view = render(<Harness />);
  const area = view.getByTestId('area');
  const stage = view.getByTestId('stage');
  vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue({ ...RECT, ...rect });
  return { view, area, stage };
};
const tilt = (stage: HTMLElement) => ({
  x: stage.style.getPropertyValue('--games-tilt-x'),
  y: stage.style.getPropertyValue('--games-tilt-y'),
});
const mouseMove = (area: HTMLElement, clientX: number, clientY: number, init: PointerEventInit = {}) => {
  fireEvent.pointerMove(area, { pointerType: 'mouse', buttons: 0, clientX, clientY, ...init });
  flush();
};

beforeEach(() => {
  frames = new Map();
  nextFrame = 1;
  cancelled = [];
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => {
    const id = nextFrame++;
    frames.set(id, cb);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    cancelled.push(id);
    frames.delete(id);
  });
  setReducedMotion(false);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('useStageTilt', () => {
  it('rests at the fallback angle at the centre of the stage', () => {
    const { area, stage } = setup();
    mouseMove(area, 300, 300);
    expect(tilt(stage)).toEqual({ x: '34.00deg', y: '0.00deg' });
  });

  it('leans back with the mouse low and forward with the mouse high (x axis sign)', () => {
    const { area, stage } = setup();
    mouseMove(area, 300, 200);
    expect(tilt(stage).x).toBe('37.00deg');
    mouseMove(area, 300, 400);
    expect(tilt(stage).x).toBe('31.00deg');
  });

  it('turns towards the mouse side to side (y axis sign)', () => {
    const { area, stage } = setup();
    mouseMove(area, 100, 300);
    expect(tilt(stage).y).toBe('-4.20deg');
    mouseMove(area, 500, 300);
    expect(tilt(stage).y).toBe('4.20deg');
  });

  it('scales linearly and formats to two decimals', () => {
    const { area, stage } = setup();
    mouseMove(area, 200, 250);
    expect(tilt(stage)).toEqual({ x: '35.50deg', y: '-2.10deg' });
    mouseMove(area, 330, 310);
    expect(tilt(stage)).toEqual({ x: '33.70deg', y: '0.63deg' });
  });

  it('clamps at the stage edges for a pointer far outside the stage', () => {
    const { area, stage } = setup();
    mouseMove(area, -1000, -1000);
    expect(tilt(stage)).toEqual({ x: '37.00deg', y: '-4.20deg' });
    mouseMove(area, 5000, 5000);
    expect(tilt(stage)).toEqual({ x: '31.00deg', y: '4.20deg' });
    mouseMove(area, -1000, 5000);
    expect(tilt(stage)).toEqual({ x: '31.00deg', y: '-4.20deg' });
    mouseMove(area, 5000, -1000);
    expect(tilt(stage)).toEqual({ x: '37.00deg', y: '4.20deg' });
  });

  it('reads the resting angle from --games-rest-x on the stage', () => {
    const spy = vi.spyOn(window, 'getComputedStyle').mockReturnValue({ getPropertyValue: (name: string) => (name === '--games-rest-x' ? ' 20deg' : '') } as CSSStyleDeclaration);
    const { area, stage } = setup();
    mouseMove(area, 300, 300);
    expect(tilt(stage).x).toBe('20.00deg');
    expect(spy).toHaveBeenCalledWith(stage);
    mouseMove(area, 300, 200);
    expect(tilt(stage).x).toBe('23.00deg');
  });

  it('falls back to 34deg when --games-rest-x is not a number', () => {
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({ getPropertyValue: () => 'auto' } as unknown as CSSStyleDeclaration);
    const { area, stage } = setup();
    mouseMove(area, 300, 300);
    expect(tilt(stage).x).toBe('34.00deg');
  });

  it('ignores touch and pen pointers', () => {
    const { area, stage } = setup();
    mouseMove(area, 100, 200, { pointerType: 'touch' });
    mouseMove(area, 100, 200, { pointerType: 'pen' });
    expect(tilt(stage)).toEqual({ x: '', y: '' });
    expect(frames.size).toBe(0);
  });

  it('holds still while any button is down and keeps the earlier lean', () => {
    const { area, stage } = setup();
    mouseMove(area, 300, 300);
    const before = tilt(stage);
    for (const buttons of [1, 2, 4]) mouseMove(area, 100, 200, { buttons });
    expect(tilt(stage)).toEqual(before);
    mouseMove(area, 100, 200);
    expect(tilt(stage)).toEqual({ x: '37.00deg', y: '-4.20deg' });
  });

  it('does nothing under prefers-reduced-motion: reduce', () => {
    setReducedMotion(true);
    const { area, stage } = setup();
    mouseMove(area, 100, 200);
    expect(tilt(stage)).toEqual({ x: '', y: '' });
  });

  it('does nothing where matchMedia is missing', () => {
    setReducedMotion('missing');
    const { area, stage } = setup();
    mouseMove(area, 100, 200);
    expect(tilt(stage)).toEqual({ x: '', y: '' });
  });

  it('asks for the reduced-motion query specifically', () => {
    setup();
    expect(window.matchMedia).toHaveBeenCalledWith('(prefers-reduced-motion: reduce)');
  });

  it('writes nothing for a stage with no size', () => {
    const { area, stage } = setup({ width: 0 });
    mouseMove(area, 300, 300);
    expect(tilt(stage)).toEqual({ x: '', y: '' });
    vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue({ ...RECT, height: 0 });
    mouseMove(area, 300, 300);
    expect(tilt(stage)).toEqual({ x: '', y: '' });
  });

  it('keeps only the latest pointer position per frame and cancels the stale frame', () => {
    const { area, stage } = setup();
    fireEvent.pointerMove(area, { pointerType: 'mouse', buttons: 0, clientX: 100, clientY: 200 });
    fireEvent.pointerMove(area, { pointerType: 'mouse', buttons: 0, clientX: 500, clientY: 400 });
    expect(cancelled).toContain(1);
    expect(frames.size).toBe(1);
    flush();
    expect(tilt(stage)).toEqual({ x: '31.00deg', y: '4.20deg' });
  });

  it('clears both variables and a pending frame when the mouse leaves', () => {
    const { area, stage } = setup();
    mouseMove(area, 100, 200);
    expect(tilt(stage).x).not.toBe('');
    fireEvent.pointerMove(area, { pointerType: 'mouse', buttons: 0, clientX: 500, clientY: 400 });
    const pending = [...frames.keys()];
    fireEvent.pointerLeave(area);
    expect(cancelled).toContain(pending[0]);
    flush();
    expect(tilt(stage)).toEqual({ x: '', y: '' });
  });

  it('clears the variables, stops listening and cancels the frame on unmount', () => {
    const { view, area, stage } = setup();
    mouseMove(area, 100, 200);
    fireEvent.pointerMove(area, { pointerType: 'mouse', buttons: 0, clientX: 500, clientY: 400 });
    const pending = [...frames.keys()];
    const remove = vi.spyOn(area, 'removeEventListener');
    view.unmount();
    expect(remove.mock.calls.map((c) => c[0]).sort()).toEqual(['pointerleave', 'pointermove']);
    expect(cancelled).toContain(pending[0]);
    expect(tilt(stage)).toEqual({ x: '', y: '' });
    fireEvent.pointerMove(area, { pointerType: 'mouse', buttons: 0, clientX: 300, clientY: 300 });
    flush();
    expect(tilt(stage)).toEqual({ x: '', y: '' });
  });

  it('does nothing without an area element', () => {
    const stage = document.createElement('div');
    const { unmount } = renderHook(() => useStageTilt({ current: null }, { current: stage }));
    expect(() => unmount()).not.toThrow();
    expect(frames.size).toBe(0);
  });

  it('does nothing without a stage element, and attaches no listeners to the area', () => {
    const area = document.createElement('div');
    const add = vi.spyOn(area, 'addEventListener');
    const { unmount } = renderHook(() => useStageTilt({ current: area }, { current: null }));
    expect(add).not.toHaveBeenCalled();
    expect(() => unmount()).not.toThrow();
  });

  it('re-attaches to a new area when the refs change', () => {
    const areaA = document.createElement('div');
    const areaB = document.createElement('div');
    const stage = document.createElement('div');
    vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue(RECT);
    const refA = { current: areaA };
    const refB = { current: areaB };
    const stageRef = { current: stage };
    const { rerender } = renderHook(({ area }) => useStageTilt(area, stageRef), { initialProps: { area: refA } });
    rerender({ area: refB });
    mouseMove(areaB, 100, 200);
    expect(tilt(stage)).toEqual({ x: '37.00deg', y: '-4.20deg' });
    stage.style.removeProperty('--games-tilt-x');
    mouseMove(areaA, 100, 200);
    expect(tilt(stage).x).toBe('');
  });
});
