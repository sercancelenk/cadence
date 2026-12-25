import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { QuickCaptureCreateRequest } from '../../vite-env';
import { replacingWorkspace } from '../../lib/agentAccess/hold';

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

  it('does not add to a workspace that a backup is replacing; the text stays in its window', async () => {
    render(<DesktopBackgroundBridge />);
    let imported = () => {};
    const running = replacingWorkspace(() => new Promise<void>((resolve) => (imported = resolve)));
    deliver!({ requestId: 'r1', captureId: 'capture-c1', mode: 'note', text: 'typed during the import' });
    await waitFor(() => expect(result).toHaveBeenCalledWith({ requestId: 'r1', ok: false, error: 'not-ready' }));
    expect(actions.addNote).not.toHaveBeenCalled();
    imported();
    await running;
    deliver!({ requestId: 'r2', captureId: 'capture-c1', mode: 'note', text: 'typed during the import' });
    await waitFor(() => expect(actions.addNote).toHaveBeenCalledTimes(1));
  });

  it('refuses with "locked" and creates nothing when the app locks while a request is in flight', async () => {
    const { rerender } = render(<DesktopBackgroundBridge />);
    const handler = deliver!;
    handler({ requestId: 'r1', captureId: 'capture-c1', mode: 'note', text: 'secret' });
    session.phase = 'locked';
    rerender(<DesktopBackgroundBridge />);
    await waitFor(() => expect(result).toHaveBeenCalledWith({ requestId: 'r1', ok: false, error: 'locked' }));
    expect(actions.addNote).not.toHaveBeenCalled();
    expect(actions.addTodoItem).not.toHaveBeenCalled();
  });

  it('creates a note through addNote + patchNote and answers ok', async () => {
    render(<DesktopBackgroundBridge />);
    deliver!({ requestId: 'r3', captureId: 'capture-c3', mode: 'note', text: 'Idea' });
    await waitFor(() => expect(result).toHaveBeenCalledWith({ requestId: 'r3', ok: true }));
    expect(actions.addNote).toHaveBeenCalledTimes(1);
    expect(actions.patchNote).toHaveBeenCalledWith(
      'new-note',
      expect.objectContaining({ title: 'Idea', quickCaptureId: 'capture-c3' }),
    );
  });

  it('creates a task through addTodoItem and answers ok', async () => {
    render(<DesktopBackgroundBridge />);
    deliver!({ requestId: 'r4', captureId: 'capture-c4', mode: 'task', text: 'Pay rent' });
    await waitFor(() => expect(result).toHaveBeenCalledWith({ requestId: 'r4', ok: true }));
    expect(actions.addTodoItem).toHaveBeenCalledWith('g1', 'Pay rent', { quickCaptureId: 'capture-c4' });
  });

  it('after a main window reload (new bridge, empty ledger) a retry of a saved capture creates nothing', async () => {
    const first = render(<DesktopBackgroundBridge />);
    first.unmount(); // the reload: the old document and its ledger are gone
    actions.getLatestSnapshot.mockReturnValue({
      notes: [{ id: 'saved-note', quickCaptureId: 'capture-c-reload' }],
      todoGroups: [{ id: 'g1', name: 'General', sortOrder: 0, createdAt: '' }],
    } as unknown as ReturnType<typeof actions.getLatestSnapshot>);
    try {
      render(<DesktopBackgroundBridge />);
      deliver!({ requestId: 'r-retry', captureId: 'capture-c-reload', mode: 'note', text: 'Once' });
      await waitFor(() => expect(result).toHaveBeenCalledWith({ requestId: 'r-retry', ok: true }));
      expect(actions.addNote).not.toHaveBeenCalled();
      expect(actions.patchNote).not.toHaveBeenCalled();
    } finally {
      actions.getLatestSnapshot.mockReset();
      actions.getLatestSnapshot.mockImplementation(() => ({
        notes: [{ id: 'new-note' }],
        todoGroups: [{ id: 'g1', name: 'General', sortOrder: 0, createdAt: '' }],
      }));
    }
  });

  it('a retry with the same captureId (main gave up waiting) answers ok and creates once', async () => {
    render(<DesktopBackgroundBridge />);
    deliver!({ requestId: 'r6', captureId: 'capture-same', mode: 'note', text: 'Once' });
    await waitFor(() => expect(result).toHaveBeenCalledWith({ requestId: 'r6', ok: true }));
    deliver!({ requestId: 'r7', captureId: 'capture-same', mode: 'note', text: 'Once' });
    await waitFor(() => expect(result).toHaveBeenCalledWith({ requestId: 'r7', ok: true }));
    expect(actions.addNote).toHaveBeenCalledTimes(1);
    expect(actions.patchNote).toHaveBeenCalledTimes(1);
  });

  it('a retry that arrives while the first is still creating creates once', async () => {
    render(<DesktopBackgroundBridge />);
    deliver!({ requestId: 'r8', captureId: 'capture-dup', mode: 'task', text: 'Pay rent' });
    deliver!({ requestId: 'r9', captureId: 'capture-dup', mode: 'task', text: 'Pay rent' });
    await waitFor(() => {
      expect(result).toHaveBeenCalledWith({ requestId: 'r8', ok: true });
      expect(result).toHaveBeenCalledWith({ requestId: 'r9', ok: true });
    });
    expect(actions.addTodoItem).toHaveBeenCalledTimes(1);
  });

  it('a capture refused while locked is created by its retry after unlock', async () => {
    const { rerender } = render(<DesktopBackgroundBridge />);
    const handler = deliver!;
    handler({ requestId: 'r10', captureId: 'capture-later', mode: 'note', text: 'After unlock' });
    session.phase = 'locked';
    rerender(<DesktopBackgroundBridge />);
    await waitFor(() => expect(result).toHaveBeenCalledWith({ requestId: 'r10', ok: false, error: 'locked' }));
    session.phase = 'open';
    rerender(<DesktopBackgroundBridge />);
    deliver!({ requestId: 'r11', captureId: 'capture-later', mode: 'note', text: 'After unlock' });
    await waitFor(() => expect(result).toHaveBeenCalledWith({ requestId: 'r11', ok: true }));
    expect(actions.addNote).toHaveBeenCalledTimes(1);
  });

  it('answers a malformed request as invalid and stops listening on unmount', async () => {
    const { unmount } = render(<DesktopBackgroundBridge />);
    deliver!({ requestId: 'r5', captureId: 'capture-c5', mode: 'other', text: 'x' } as unknown as QuickCaptureCreateRequest);
    await waitFor(() => expect(result).toHaveBeenCalledWith({ requestId: 'r5', ok: false, error: 'invalid' }));
    unmount();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });
});
