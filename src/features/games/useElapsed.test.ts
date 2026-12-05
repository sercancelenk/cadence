import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatElapsed, useElapsed, useElapsedClock } from './useElapsed';

let visibility: DocumentVisibilityState = 'visible';

function setVisibility(next: DocumentVisibilityState) {
  visibility = next;
  document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  visibility = 'visible';
  vi.useFakeTimers();
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useElapsed', () => {
  it('starts from initialMs and advances while running', () => {
    const { result } = renderHook(() => useElapsed(true, 5000));
    expect(result.current).toBe(5000);
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(result.current).toBeGreaterThanOrEqual(7750);
    expect(result.current).toBeLessThanOrEqual(8000);
  });

  it('does not advance while running is false', () => {
    const { result } = renderHook(() => useElapsed(false, 1000));
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(result.current).toBe(1000);
  });

  it('stops while the document is hidden and resumes without counting the hidden time', () => {
    const { result } = renderHook(() => useElapsed(true, 0));
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    act(() => setVisibility('hidden'));
    const atHide = result.current;
    expect(atHide).toBe(2000);
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(result.current).toBe(atHide);
    act(() => setVisibility('visible'));
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(result.current).toBeGreaterThanOrEqual(2750);
    expect(result.current).toBeLessThanOrEqual(3000);
  });

  it('does not start when mounted while hidden', () => {
    visibility = 'hidden';
    const { result } = renderHook(() => useElapsed(true, 0));
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(result.current).toBe(0);
  });

  it('keeps the exact total when running turns false', () => {
    const { result, rerender } = renderHook(({ run }) => useElapsed(run, 0), { initialProps: { run: true } });
    act(() => {
      vi.advanceTimersByTime(1900);
    });
    rerender({ run: false });
    expect(result.current).toBe(1900);
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(result.current).toBe(1900);
  });
});

describe('useElapsedClock', () => {
  it('read() is exact between ticks', () => {
    const { result } = renderHook(() => useElapsedClock(true, 0));
    act(() => {
      vi.advanceTimersByTime(1111);
    });
    expect(result.current.read()).toBe(1111);
  });

  it('reset() restarts from the given value', () => {
    const { result } = renderHook(() => useElapsedClock(true, 4000));
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    act(() => result.current.reset(0));
    expect(result.current.ms).toBe(0);
    expect(result.current.read()).toBe(0);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(result.current.read()).toBe(1000);
  });
});

describe('formatElapsed', () => {
  it.each([
    [0, '0:00'],
    [59_999, '0:59'],
    [61_000, '1:01'],
    [3_599_000, '59:59'],
    [3_661_000, '1:01:01'],
    [-5, '0:00'],
    [Number.NaN, '0:00'],
  ])('%d ms -> %s', (ms, text) => expect(formatElapsed(ms)).toBe(text));
});
