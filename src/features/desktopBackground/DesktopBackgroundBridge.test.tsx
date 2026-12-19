import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  TRAY_FOCUS_DEBOUNCE_MS,
  useQuickCaptureNotesEncryptedSync,
  useTrayFocusSummarySync,
} from './DesktopBackgroundBridge';
import type { TrayFocusItem } from '../../vite-env';

const one: TrayFocusItem[] = [{ id: '1', title: 'One', done: false }];
const two: TrayFocusItem[] = [...one, { id: '2', title: 'Two', done: false }];

let send: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers();
  send = vi.fn();
  (window as unknown as { cadence: unknown }).cadence = { setTrayFocusSummary: send };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  delete (window as unknown as { cadence?: unknown }).cadence;
});

describe('useTrayFocusSummarySync', () => {
  it('sends the rows once they settle, and skips a summary main already has', () => {
    const { rerender } = renderHook(({ active, items }) => useTrayFocusSummarySync(active, items), {
      initialProps: { active: true, items: one },
    });
    expect(send).not.toHaveBeenCalled();
    rerender({ active: true, items: two });
    act(() => vi.advanceTimersByTime(TRAY_FOCUS_DEBOUNCE_MS));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenLastCalledWith(two);

    rerender({ active: true, items: two.map((x) => ({ ...x })) });
    act(() => vi.advanceTimersByTime(TRAY_FOCUS_DEBOUNCE_MS));
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('clears the rows at once on lock and never sends a pending summary after it', () => {
    const { rerender } = renderHook(({ active, items }) => useTrayFocusSummarySync(active, items), {
      initialProps: { active: true, items: one },
    });
    rerender({ active: false, items: one });
    expect(send).toHaveBeenLastCalledWith([]);
    act(() => vi.advanceTimersByTime(TRAY_FOCUS_DEBOUNCE_MS * 4));
    expect(send).toHaveBeenCalledTimes(1);

    rerender({ active: true, items: one });
    act(() => vi.advanceTimersByTime(TRAY_FOCUS_DEBOUNCE_MS));
    expect(send).toHaveBeenLastCalledWith(one);
  });

  it('clears the rows on unmount (sign-out, account switch)', () => {
    const { unmount } = renderHook(() => useTrayFocusSummarySync(true, one));
    act(() => vi.advanceTimersByTime(TRAY_FOCUS_DEBOUNCE_MS));
    expect(send).toHaveBeenLastCalledWith(one);
    unmount();
    expect(send).toHaveBeenLastCalledWith([]);
  });

  it('does nothing without the desktop bridge', () => {
    delete (window as unknown as { cadence?: unknown }).cadence;
    const { unmount } = renderHook(() => useTrayFocusSummarySync(true, one));
    act(() => vi.advanceTimersByTime(TRAY_FOCUS_DEBOUNCE_MS));
    unmount();
    expect(send).not.toHaveBeenCalled();
  });
});

describe('useQuickCaptureNotesEncryptedSync', () => {
  it('reports yes only while active, and no on unmount', () => {
    const report = vi.fn();
    (window as unknown as { cadence: unknown }).cadence = { setQuickCaptureNotesEncrypted: report };
    const { rerender, unmount } = renderHook(({ active, encrypted }) => useQuickCaptureNotesEncryptedSync(active, encrypted), {
      initialProps: { active: true, encrypted: true },
    });
    expect(report).toHaveBeenLastCalledWith(true);
    rerender({ active: false, encrypted: true });
    expect(report).toHaveBeenLastCalledWith(false);
    rerender({ active: true, encrypted: false });
    expect(report).toHaveBeenLastCalledWith(false);
    rerender({ active: true, encrypted: true });
    unmount();
    expect(report).toHaveBeenLastCalledWith(false);
  });
});
