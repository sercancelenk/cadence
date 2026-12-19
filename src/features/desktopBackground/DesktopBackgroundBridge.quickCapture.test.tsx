import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { QuickCaptureCreateRequest } from '../../vite-env';

const session = { phase: 'open' as 'open' | 'locked' | 'loading' };
const persist = { ready: true };
const actions = {
  addNote: vi.fn(() => 'new-note'),
  patchNote: vi.fn(() => true),
  addTodoItem: vi.fn(() => true),
  getLatestSnapshot: vi.fn(() => ({
    notes: [{ id: 'new-note' }],
    todoGroups: [{ id: 'g1', name: 'General', sortOrder: 0, createdAt: '' }],
  })),
  isPersistBlocked: vi.fn(() => false),
};

vi.mock('../../providers/AuthContext', () => ({ useSession: () => session }));
vi.mock('../../providers/AppDataContext', () => ({
  useAppDataActions: () => actions,
  useAppDataSelector: () => [],
  usePersistStatus: () => persist,
}));

import { DesktopBackgroundBridge } from './DesktopBackgroundBridge';

let deliver: ((request: QuickCaptureCreateRequest) => void) | null;
let result: ReturnType<typeof vi.fn>;
const unsubscribe = vi.fn();

beforeEach(() => {
  session.phase = 'open';
  persist.ready = true;
  deliver = null;
  result = vi.fn();
  for (const fn of Object.values(actions)) fn.mockClear();
  unsubscribe.mockClear();
  (window as unknown as { cadence: unknown }).cadence = {
    onQuickCaptureCreate: (cb: (request: QuickCaptureCreateRequest) => void) => {
      deliver = cb;
      return unsubscribe;
    },
    quickCaptureResult: result,
    setTrayFocusSummary: vi.fn(),
  };
});
afterEach(() => {
  cleanup();
  delete (window as unknown as { cadence?: unknown }).cadence;
});

describe('DesktopBackgroundBridge quick capture', () => {
  it('does not listen while the lock screen is up, and listens again after unlock', () => {
    session.phase = 'locked';
    const { rerender } = render(<DesktopBackgroundBridge />);
    expect(deliver).toBeNull();
    session.phase = 'open';
    rerender(<DesktopBackgroundBridge />);
    expect(deliver).not.toBeNull();
    session.phase = 'locked';
    rerender(<DesktopBackgroundBridge />);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('does not listen before the workspace has loaded', () => {
    persist.ready = false;
    render(<DesktopBackgroundBridge />);
    expect(deliver).toBeNull();
  });

  it('refuses with "locked" and creates nothing when the app locks while a request is in flight', async () => {
    const { rerender } = render(<DesktopBackgroundBridge />);
    const handler = deliver!;
    handler({ requestId: 'r1', mode: 'note', text: 'secret' });
    session.phase = 'locked';
    rerender(<DesktopBackgroundBridge />);
    await waitFor(() => expect(result).toHaveBeenCalledWith({ requestId: 'r1', ok: false, error: 'locked' }));
    expect(actions.addNote).not.toHaveBeenCalled();
    expect(actions.addTodoItem).not.toHaveBeenCalled();
  });

  it('creates a note through addNote + patchNote and answers ok', async () => {
    render(<DesktopBackgroundBridge />);
    deliver!({ requestId: 'r3', mode: 'note', text: 'Idea' });
    await waitFor(() => expect(result).toHaveBeenCalledWith({ requestId: 'r3', ok: true }));
    expect(actions.addNote).toHaveBeenCalledTimes(1);
    expect(actions.patchNote).toHaveBeenCalledWith('new-note', expect.objectContaining({ title: 'Idea' }));
  });

  it('creates a task through addTodoItem and answers ok', async () => {
    render(<DesktopBackgroundBridge />);
    deliver!({ requestId: 'r4', mode: 'task', text: 'Pay rent' });
    await waitFor(() => expect(result).toHaveBeenCalledWith({ requestId: 'r4', ok: true }));
    expect(actions.addTodoItem).toHaveBeenCalledWith('g1', 'Pay rent', undefined);
  });

  it('answers a malformed request as invalid and stops listening on unmount', async () => {
    const { unmount } = render(<DesktopBackgroundBridge />);
    deliver!({ requestId: 'r5', mode: 'other', text: 'x' } as unknown as QuickCaptureCreateRequest);
    await waitFor(() => expect(result).toHaveBeenCalledWith({ requestId: 'r5', ok: false, error: 'invalid' }));
    unmount();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });
});
