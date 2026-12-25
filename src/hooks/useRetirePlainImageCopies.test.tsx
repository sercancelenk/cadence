import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ blocked: false, unreadable: false, retire: vi.fn(async () => ({ removed: 0, kept: 0 })) }));
vi.mock('../lib/retirePlainImageCopies', () => ({ retirePlainImageCopies: h.retire }));
vi.mock('../providers/AccountContext', () => ({ useAccount: () => ({ user: { id: 'u1' } }) }));
// A new object and new functions on every render, as the real context gives after each edit.
vi.mock('../providers/AppDataContext', () => ({
  useAppData: () => ({ isPersistBlocked: () => h.blocked, isWorkspaceUnreadable: () => h.unreadable }),
}));
import { useRetirePlainImageCopies } from './useRetirePlainImageCopies';

const Host = () => (useRetirePlainImageCopies(), null);
const HOUR = 60 * 60 * 1000;

beforeEach(() => {
  vi.useFakeTimers();
  h.blocked = h.unreadable = false;
  h.retire.mockClear();
  (window as { cadence?: unknown }).cadence = { plainImageCopiesSort: vi.fn() };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  delete (window as { cadence?: unknown }).cadence;
});

it('runs once the app has settled, also while the user keeps editing, and again hours later', async () => {
  const view = render(<Host />);
  for (let i = 0; i < 4; i += 1) {
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    view.rerender(<Host />);
  }
  expect(h.retire).toHaveBeenCalledTimes(1);
  await act(() => vi.advanceTimersByTimeAsync(6 * HOUR));
  expect(h.retire).toHaveBeenCalledTimes(2);
  view.unmount();
  await act(() => vi.advanceTimersByTimeAsync(24 * HOUR));
  expect(h.retire).toHaveBeenCalledTimes(2);
});

it('waits while the workspace is unreadable or blocked, and does nothing in a browser', async () => {
  h.unreadable = true;
  render(<Host />);
  await act(() => vi.advanceTimersByTimeAsync(HOUR));
  expect(h.retire).not.toHaveBeenCalled();
  h.unreadable = false;
  await act(() => vi.advanceTimersByTimeAsync(6 * HOUR));
  expect(h.retire).toHaveBeenCalledTimes(1);
  cleanup();
  delete (window as { cadence?: unknown }).cadence;
  render(<Host />);
  await act(() => vi.advanceTimersByTimeAsync(12 * HOUR));
  expect(h.retire).toHaveBeenCalledTimes(1);
});
