import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeData } from '../../core/model';
import { patchNote as patchNoteFn } from '../../core/actions';
import type { AppData, Note } from '../../model';
import type { StickyContentRequest, StickyToggleTaskRequest } from '../../vite-env';
import { resetStickiesStoreForTests, refreshPinnedStickies } from './stickiesStore';
import { onlyTaskCheckedDiffers } from './stickyToggleTask';

const session = { phase: 'open' as 'open' | 'locked' | 'loading' };
const persist = { ready: true };
const store: { data: AppData; blocked: boolean } = { data: normalizeData(null), blocked: false };
const listeners = new Set<() => void>();

const actions = {
  getLatestSnapshot: () => store.data,
  isPersistBlocked: () => store.blocked,
  isWorkspaceUnreadable: () => false,
  patchNote: vi.fn((id: string, patch: Parameters<typeof patchNoteFn>[2]) => {
    if (store.blocked) return false;
    store.data = patchNoteFn(store.data, id, patch);
    for (const l of listeners) l();
    return true;
  }),
};

vi.mock('../../providers/AuthContext', () => ({ useSession: () => session }));
vi.mock('../../providers/AppDataContext', async () => {
  const { useSyncExternalStore } = await import('react');
  return {
    useAppDataActions: () => actions,
    useAppDataSelector: <T,>(sel: (d: AppData) => T) =>
      useSyncExternalStore(
        (l) => {
          listeners.add(l);
          return () => listeners.delete(l);
        },
        () => sel(store.data),
      ),
    usePersistStatus: () => persist,
  };
});

import { STICKY_CONTENT_DEBOUNCE_MS, StickiesBridge } from './StickiesBridge';

const taskBody = JSON.stringify({
  type: 'doc',
  content: [
    {
      type: 'taskList',
      content: [
        { type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'one' }] }] },
        { type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'two' }] }] },
      ],
    },
  ],
});

function note(id: string, over: Partial<Note> = {}): Note {
  return {
    id,
    title: id,
    body: taskBody,
    bodyFormat: 'prosemirror',
    locked: false,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-19T10:00:00.000Z',
    ...over,
  };
}

function setNotes(notes: Note[]) {
  store.data = { ...store.data, notes };
  for (const l of listeners) l();
}

let pinned: string[];
let content: ReturnType<typeof vi.fn>;
let deleted: ReturnType<typeof vi.fn>;
let toggleResult: ReturnType<typeof vi.fn>;
let requestContent: ((r: StickyContentRequest) => void) | null;
let toggleTask: ((r: StickyToggleTaskRequest) => void) | null;

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(async () => {
  vi.useFakeTimers();
  session.phase = 'open';
  persist.ready = true;
  store.blocked = false;
  store.data = { ...normalizeData(null), notes: [note('a'), note('b')] };
  actions.patchNote.mockClear();
  pinned = ['a'];
  content = vi.fn();
  deleted = vi.fn();
  toggleResult = vi.fn();
  requestContent = null;
  toggleTask = null;
  (window as unknown as { cadence: unknown }).cadence = {
    windowChrome: { platform: 'darwin' },
    stickiesList: async () => [...pinned],
    stickiesPin: async () => ({ ok: true }),
    stickiesUnpin: async () => ({ ok: true }),
    stickiesContent: content,
    stickiesDeleted: deleted,
    stickiesToggleResult: toggleResult,
    onStickiesRequestContent: (cb: (r: StickyContentRequest) => void) => {
      requestContent = cb;
      return () => {
        requestContent = null;
      };
    },
    onStickiesToggleTask: (cb: (r: StickyToggleTaskRequest) => void) => {
      toggleTask = cb;
      return () => {
        toggleTask = null;
      };
    },
  };
  resetStickiesStoreForTests();
  await refreshPinnedStickies();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  delete (window as unknown as { cadence?: unknown }).cadence;
});

describe('StickiesBridge content', () => {
  it('sends pinned notes once they settle, and only pinned ones', async () => {
    render(<StickiesBridge />);
    await flush();
    expect(content).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(STICKY_CONTENT_DEBOUNCE_MS));
    expect(content).toHaveBeenCalledTimes(1);
    const push = content.mock.calls[0]![0];
    expect(push.noteId).toBe('a');
    expect(push.revision).toBe('2026-12-19T10:00:00.000Z');
    expect(push.model.blocks.map((b: { taskIndex?: number }) => b.taskIndex)).toEqual([0, 1]);

    // Same content again: nothing is sent.
    act(() => setNotes([note('a'), note('b', { title: 'changed' })]));
    act(() => vi.advanceTimersByTime(STICKY_CONTENT_DEBOUNCE_MS));
    expect(content).toHaveBeenCalledTimes(1);
  });

  it('sends nothing while locked, nor before the workspace has loaded', async () => {
    session.phase = 'locked';
    const { rerender } = render(<StickiesBridge />);
    await flush();
    act(() => vi.advanceTimersByTime(STICKY_CONTENT_DEBOUNCE_MS * 3));
    expect(content).not.toHaveBeenCalled();
    expect(requestContent).toBeNull();
    expect(toggleTask).toBeNull();

    session.phase = 'open';
    persist.ready = false;
    rerender(<StickiesBridge />);
    act(() => vi.advanceTimersByTime(STICKY_CONTENT_DEBOUNCE_MS * 3));
    expect(content).not.toHaveBeenCalled();
  });

  it('answers request-content at once, and sends everything again after a lock', async () => {
    const { rerender } = render(<StickiesBridge />);
    await flush();
    act(() => vi.advanceTimersByTime(STICKY_CONTENT_DEBOUNCE_MS));
    expect(content).toHaveBeenCalledTimes(1);

    session.phase = 'locked';
    rerender(<StickiesBridge />);
    session.phase = 'open';
    rerender(<StickiesBridge />);
    await flush();
    requestContent!({ noteIds: ['a', 'b'] });
    await flush();
    // 'b' is not pinned: not sent.
    expect(content).toHaveBeenCalledTimes(2);
    expect(content.mock.calls[1]![0].noteId).toBe('a');
  });

  it('closes the sticky of a note that is deleted, archived or locked, and never of one it never saw', async () => {
    pinned = ['a', 'b', 'other-account'];
    await refreshPinnedStickies();
    render(<StickiesBridge />);
    await flush();
    act(() => vi.advanceTimersByTime(STICKY_CONTENT_DEBOUNCE_MS));
    expect(deleted).not.toHaveBeenCalled();

    act(() => setNotes([note('b', { archived: true, archivedAt: '2026-12-19T11:00:00.000Z' })]));
    act(() => vi.advanceTimersByTime(STICKY_CONTENT_DEBOUNCE_MS));
    expect(deleted.mock.calls.map((c) => c[0])).toEqual([{ noteId: 'a' }, { noteId: 'b' }]);
  });

  it('does not judge notes gone from a workspace whose saving is blocked', async () => {
    render(<StickiesBridge />);
    await flush();
    act(() => vi.advanceTimersByTime(STICKY_CONTENT_DEBOUNCE_MS));
    store.blocked = true;
    act(() => setNotes([]));
    act(() => vi.advanceTimersByTime(STICKY_CONTENT_DEBOUNCE_MS));
    expect(deleted).not.toHaveBeenCalled();
  });
});

describe('StickiesBridge task ticks', () => {
  const request = (over: Partial<StickyToggleTaskRequest> = {}): StickyToggleTaskRequest => ({
    requestId: 'r1',
    noteId: 'a',
    taskIndex: 1,
    checked: true,
    baseRevision: '2026-12-19T10:00:00.000Z',
    ...over,
  });

  it('ticks through patchNote, changing only that task, answers ok and pushes fresh content', async () => {
    render(<StickiesBridge />);
    await flush();
    const before = store.data.notes[0]!;
    act(() => toggleTask!(request()));
    expect(toggleResult).toHaveBeenCalledWith({ requestId: 'r1', ok: true });
    expect(actions.patchNote).toHaveBeenCalledTimes(1);
    expect(Object.keys(actions.patchNote.mock.calls[0]![1])).toEqual(['body']);
    const after = store.data.notes[0]!;
    expect(onlyTaskCheckedDiffers(before.body, after.body, 1, true)).toBe(true);
    expect(after.bodyFormat).toBe(before.bodyFormat);
    expect(after.title).toBe(before.title);
    expect(store.data.notes[1]).toEqual(note('b'));
    const pushed = content.mock.calls.at(-1)![0];
    expect(pushed.revision).toBe(after.updatedAt);
    expect(pushed.model.blocks[1].checked).toBe(true);
  });

  it('refuses a stale tick, writes nothing and pushes the note as it is', async () => {
    render(<StickiesBridge />);
    await flush();
    act(() => toggleTask!(request({ baseRevision: '2026-01-01T00:00:00.000Z' })));
    expect(toggleResult).toHaveBeenCalledWith({ requestId: 'r1', ok: false, error: 'stale' });
    expect(actions.patchNote).not.toHaveBeenCalled();
    expect(content).toHaveBeenCalledTimes(1);
  });

  it('refuses a locked note and a malformed request without writing', async () => {
    act(() => setNotes([note('a', { locked: true, body: '' })]));
    render(<StickiesBridge />);
    await flush();
    act(() => toggleTask!(request()));
    expect(toggleResult).toHaveBeenLastCalledWith({ requestId: 'r1', ok: false, error: 'locked' });
    act(() => toggleTask!({ requestId: 'r2', noteId: 'a', taskIndex: -3 } as unknown as StickyToggleTaskRequest));
    expect(toggleResult).toHaveBeenLastCalledWith({ requestId: 'r2', ok: false, error: 'invalid' });
    expect(actions.patchNote).not.toHaveBeenCalled();
  });

  it('stops listening when the app locks', async () => {
    const { rerender } = render(<StickiesBridge />);
    await flush();
    expect(toggleTask).not.toBeNull();
    session.phase = 'locked';
    rerender(<StickiesBridge />);
    expect(toggleTask).toBeNull();
  });
});
