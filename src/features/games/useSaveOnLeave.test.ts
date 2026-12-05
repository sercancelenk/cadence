import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSaveOnLeave } from './useSaveOnLeave';

let visibility: DocumentVisibilityState = 'visible';
beforeEach(() => {
  visibility = 'visible';
  vi.useFakeTimers();
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useSaveOnLeave', () => {
  it('saves on unmount', () => {
    const save = vi.fn();
    const { unmount } = renderHook(() => useSaveOnLeave(save, true));
    expect(save).not.toHaveBeenCalled();
    unmount();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('saves when the page becomes hidden, not when it becomes visible', () => {
    const save = vi.fn();
    renderHook(() => useSaveOnLeave(save, true));
    visibility = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    expect(save).toHaveBeenCalledTimes(1);
    visibility = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('saves on pagehide', () => {
    const save = vi.fn();
    renderHook(() => useSaveOnLeave(save, true));
    window.dispatchEvent(new Event('pagehide'));
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('saves at a low frequency while active, not on every tick', () => {
    const save = vi.fn();
    renderHook(() => useSaveOnLeave(save, true));
    vi.advanceTimersByTime(4000);
    expect(save).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60_000);
    expect(save.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(save.mock.calls.length).toBeLessThanOrEqual(8);
  });

  it('does not run the interval while inactive', () => {
    const save = vi.fn();
    renderHook(() => useSaveOnLeave(save, false));
    vi.advanceTimersByTime(120_000);
    expect(save).not.toHaveBeenCalled();
  });

  it('always calls the latest save function', () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender, unmount } = renderHook(({ fn }) => useSaveOnLeave(fn, true), { initialProps: { fn: first } });
    rerender({ fn: second });
    unmount();
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });
});
