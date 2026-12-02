import { renderHook, act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppData } from '../model';
import type { SyncBackend } from './syncBackends/types';

const mocks = vi.hoisted(() => ({
  replaceAll: vi.fn(),
  flushPendingSave: vi.fn(async () => undefined),
  blocked: false,
  backend: null as SyncBackend | null,
  backendSubscriber: null as (() => void) | null,
}));

vi.mock('../AccountContext', () => ({
  useAccount: () => ({ user: { id: 'user-1' } }),
}));

vi.mock('../AppDataContext', () => ({
  useAppData: () => ({
    replaceAll: mocks.replaceAll,
    flushPendingSave: mocks.flushPendingSave,
    isPersistBlocked: () => mocks.blocked,
    data: { version: 3 } as AppData,
  }),
}));

vi.mock('./syncBackends', () => ({
  getActiveBackend: () => mocks.backend,
  subscribeActiveBackend: (fn: () => void) => {
    mocks.backendSubscriber = fn;
    return () => {
      mocks.backendSubscriber = null;
    };
  },
}));

import { useSyncAutoSync } from './useSyncAutoSync';

function makeBackend() {
  const pull = vi.fn(async () => ({ kind: 'no-snapshot' as const }));
  const backendImpl: SyncBackend = {
    id: 'gdrive',
    displayName: 'Fake',
    e2eEncryption: true,
    status: async () => 'ready',
    pull,
    push: async () => ({ kind: 'ok', etag: '1' }),
    getRecord: () => null,
    setRecord: () => undefined,
    describe: () => 'fake',
  };
  return { backend: backendImpl, pull };
}

describe('useSyncAutoSync hook', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mocks.replaceAll.mockReset();
    mocks.flushPendingSave.mockReset();
    mocks.flushPendingSave.mockResolvedValue(undefined);
    mocks.blocked = false;
    const fake = makeBackend();
    mocks.backend = fake.backend;
  });

  afterEach(() => {
    vi.useRealTimers();
    mocks.backend = null;
    mocks.backendSubscriber = null;
  });

  it('does not register listeners when disabled', () => {
    const addSpy = vi.spyOn(window, 'addEventListener');
    renderHook(() => useSyncAutoSync({ enabled: false }));
    expect(addSpy).not.toHaveBeenCalledWith('focus', expect.any(Function));
    addSpy.mockRestore();
  });

  it('runs an initial sync when enabled', async () => {
    const fake = makeBackend();
    mocks.backend = fake.backend;
    renderHook(() => useSyncAutoSync({ enabled: true }));

    await act(async () => {
      vi.advanceTimersByTime(600);
      await Promise.resolve();
    });

    expect(fake.pull).toHaveBeenCalled();
  });

  it('stops the cycle before pushing when the local flush fails', async () => {
    const push = vi.fn(async () => ({ kind: 'ok' as const, etag: '1' }));
    const fake = makeBackend();
    mocks.backend = { ...fake.backend, push };
    mocks.flushPendingSave.mockRejectedValue(new Error('disk full'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    renderHook(() => useSyncAutoSync({ enabled: true }));
    await act(async () => {
      vi.advanceTimersByTime(600);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(fake.pull).toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    expect(mocks.replaceAll).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('does not run a cycle at all while persistence is blocked', async () => {
    const push = vi.fn(async () => ({ kind: 'ok' as const, etag: '1' }));
    const fake = makeBackend();
    mocks.backend = { ...fake.backend, push };
    mocks.blocked = true;
    renderHook(() => useSyncAutoSync({ enabled: true }));
    await act(async () => {
      vi.advanceTimersByTime(600);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(fake.pull).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    expect(mocks.replaceAll).not.toHaveBeenCalled();
  });

  it('does not push or apply when persistence becomes blocked mid-cycle, even though the flush resolves quietly', async () => {
    const push = vi.fn(async () => ({ kind: 'ok' as const, etag: '1' }));
    const fake = makeBackend();
    mocks.backend = { ...fake.backend, push };
    mocks.flushPendingSave.mockImplementation(async () => {
      mocks.blocked = true;
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    renderHook(() => useSyncAutoSync({ enabled: true }));
    await act(async () => {
      vi.advanceTimersByTime(600);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(push).not.toHaveBeenCalled();
    expect(mocks.replaceAll).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('cleans up listeners on unmount', () => {
    const removeSpy = vi.spyOn(window, 'removeEventListener');
    const { unmount } = renderHook(() => useSyncAutoSync({ enabled: true }));
    unmount();
    expect(removeSpy).toHaveBeenCalledWith('focus', expect.any(Function));
    removeSpy.mockRestore();
  });
});
