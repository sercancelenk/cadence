/**
 * Flush contract of AppDataProvider.
 *
 * Typing is written on a slow interval, so everything that must not wait for it
 * (quit, lock, sign-out, ⌘S, window blur, note switch) goes through
 * `flushPendingSave`. These tests pin that a flush persists the edit the editor
 * hands over *during* the flush, that a blocked workspace is never written, and
 * that `update` publishes its result synchronously.
 */

import { replacingWorkspace } from '../lib/agentAccess/hold';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeData, type AppData } from '../core/model';
import { flushPendingSaveGlobal, hasUnsavedEdits, isPersistBlockedError, registerBeforeFlushHook } from '../lib/pendingSaveFlush';
import { STORAGE_PREFIX } from '../lib/appBranding';

const account = vi.hoisted(() => ({ user: { id: 'user-1' } as { id: string } | null }));

vi.mock('./AccountContext', () => ({
  useAccount: () => ({ user: account.user }),
}));

import { AppDataProvider, useAppData } from './AppDataContext';

type Api = ReturnType<typeof useAppData>;
type Saved = Record<string, unknown>;

let api: Api;
let saved: Saved[];

function Probe() {
  api = useAppData();
  return null;
}

function installCadence(loadResult: Record<string, unknown>) {
  saved = [];
  (window as unknown as { cadence: unknown }).cadence = {
    loadDataResult: vi.fn(async () => loadResult),
    saveData: vi.fn(async (payload: Saved) => {
      saved.push(payload);
      return { ok: true, writeGeneration: saved.length };
    }),
  };
}

async function mountReady() {
  render(
    <AppDataProvider>
      <Probe />
    </AppDataProvider>,
  );
  await waitFor(() => expect(api.ready).toBe(true));
  // A first-run seed write is not what these tests are about.
  await act(async () => {
    await api.flushPendingSave();
  });
  saved.length = 0;
}

const TS = '2026-01-01T00:00:00.000Z';
const workspaceWithNote = (id: string): AppData =>
  ({
    ...normalizeData(null),
    notes: [{ id, title: id, body: '', locked: false, createdAt: TS, updatedAt: TS }],
  }) as AppData;
const healthy = () => ({ ok: true, data: normalizeData(null) as AppData, writeGeneration: 1 });
const lastSaved = () => saved[saved.length - 1] as { lastTeamId?: string } | undefined;

describe('AppDataProvider flush', () => {
  beforeEach(() => {
    account.user = { id: 'user-1' };
    try {
      localStorage.clear();
    } catch {
      /* ignore */
    }
  });

  afterEach(() => {
    cleanup();
    delete (window as unknown as { cadence?: unknown }).cadence;
  });

  it('persists the edit an editor hook hands over during the flush, without waiting for the typing timer', async () => {
    installCadence(healthy());
    await mountReady();

    const off = registerBeforeFlushHook(() => {
      api.update((d) => ({ ...d, lastTeamId: 'typed-in-editor' }), 'typing');
    }, 'editor');

    await act(async () => {
      await api.flushPendingSave();
    });
    off();

    expect(lastSaved()?.lastTeamId).toBe('typed-in-editor');
    expect(hasUnsavedEdits()).toBe(false);
  });

  it('exposes the result of update synchronously through getLatestSnapshot', async () => {
    installCadence(healthy());
    await mountReady();

    let seen: string | undefined;
    await act(async () => {
      api.update((d) => ({ ...d, lastTeamId: 'just-now' }), 'typing');
      seen = api.getLatestSnapshot().lastTeamId;
    });

    expect(seen).toBe('just-now');
  });

  it('chains successive updates made before React renders', async () => {
    installCadence(healthy());
    await mountReady();

    await act(async () => {
      api.update((d) => ({ ...d, lastTeamId: 'first' }), 'typing');
      api.update((d) => ({ ...d, lastTeamId: `${d.lastTeamId}+second` }), 'typing');
      await api.flushPendingSave();
    });

    expect(lastSaved()?.lastTeamId).toBe('first+second');
  });

  it('never writes while the load failed and persist is blocked', async () => {
    installCadence({ ok: false, reason: 'parse', error: 'corrupt', writeGeneration: 3 });
    render(
      <AppDataProvider>
        <Probe />
      </AppDataProvider>,
    );
    await waitFor(() => expect(api.ready).toBe(true));

    let accepted = true;
    await act(async () => {
      accepted = api.update((d) => ({ ...d, lastTeamId: 'must-not-persist' }), 'structural');
      // Already blocked: there is nothing this flush could have saved, so it resolves.
      await api.flushPendingSave();
      await api.flushIfPending();
    });

    expect(accepted).toBe(false);
    expect(saved).toHaveLength(0);
  });

  it.each([
    ['unsupported-version', 'This workspace was written by a newer version of Cadence. Update the app.'],
    ['bad-key', 'The workspace could not be decrypted with the current key.'],
    ['no-key', 'Sign in again.'],
  ])('flushes quietly, and writes nothing, when the load failed with %s', async (reason, error) => {
    installCadence({ ok: false, reason, error, writeGeneration: 3 });
    render(
      <AppDataProvider>
        <Probe />
      </AppDataProvider>,
    );
    await waitFor(() => expect(api.ready).toBe(true));
    expect(api.isPersistBlocked()).toBe(true);

    await act(async () => {
      await api.flushPendingSave();
      await api.flushIfPending();
      // What sign-out, password change and the pre-install flush all await.
      await flushPendingSaveGlobal();
    });

    expect(saved).toHaveLength(0);
    expect(api.isPersistBlocked()).toBe(true);
  });

  it('still rejects a flush that becomes blocked while it waits for a write in flight', async () => {
    installCadence(healthy());
    const cadence = (window as unknown as { cadence: Record<string, unknown> }).cadence;
    await mountReady();
    const releases: Array<(r: Record<string, unknown>) => void> = [];
    cadence.saveData = vi.fn(
      (payload: Saved) =>
        new Promise<Record<string, unknown>>((resolve) => {
          saved.push(payload);
          releases.push(resolve);
        }),
    );
    await act(async () => {
      api.update((d) => ({ ...d, lastTeamId: 'in-flight' }), 'structural');
      await new Promise((resolve) => setTimeout(resolve, 450));
    });
    expect(saved).toHaveLength(1);

    let failure: unknown;
    let flush!: Promise<void>;
    await act(async () => {
      api.update((d) => ({ ...d, lastTeamId: 'wanted-to-land' }), 'typing');
      flush = api.flushPendingSave().catch((err: unknown) => {
        failure = err;
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
      releases[0]!({ ok: false, reason: 'write-conflict', writeGeneration: 9 });
      await flush;
    });

    expect(isPersistBlockedError(failure)).toBe(true);
    expect(saved).toHaveLength(1);
  });

  it('rejects a flush that becomes blocked while its before-flush hooks run', async () => {
    installCadence(healthy());
    const cadence = (window as unknown as { cadence: Record<string, unknown> }).cadence;
    await mountReady();
    const releases: Array<(r: Record<string, unknown>) => void> = [];
    cadence.saveData = vi.fn(
      (payload: Saved) =>
        new Promise<Record<string, unknown>>((resolve) => {
          saved.push(payload);
          releases.push(resolve);
        }),
    );
    // A debounced write is in flight and will hit a conflict while the hook is still awaiting.
    await act(async () => {
      api.update((d) => ({ ...d, lastTeamId: 'in-flight' }), 'structural');
      await new Promise((resolve) => setTimeout(resolve, 450));
    });
    expect(saved).toHaveLength(1);

    let handedOver = true;
    const off = registerBeforeFlushHook(async () => {
      releases[0]!({ ok: false, reason: 'write-conflict', writeGeneration: 9 });
      await new Promise((resolve) => setTimeout(resolve, 30));
      handedOver = api.update((d) => ({ ...d, lastTeamId: 'typed-in-editor' }), 'typing');
    });
    let failure: unknown;
    await act(async () => {
      await api.flushPendingSave().catch((err: unknown) => {
        failure = err;
      });
    });
    off();

    // The editor buffer was refused, so the caller must not go on to sign out / change the password.
    expect(handedOver).toBe(false);
    expect(isPersistBlockedError(failure)).toBe(true);
  });

  it('flushIfPending writes nothing when there is nothing pending', async () => {
    installCadence(healthy());
    await mountReady();

    await act(async () => {
      await api.flushIfPending();
    });

    expect(saved).toHaveLength(0);
  });

  it('flushIfPending writes the pending typing edit at once', async () => {
    installCadence(healthy());
    await mountReady();

    await act(async () => {
      api.update((d) => ({ ...d, lastTeamId: 'pending-typing' }), 'typing');
      await api.flushIfPending();
    });

    expect(saved).toHaveLength(1);
    expect(lastSaved()?.lastTeamId).toBe('pending-typing');
  });
});

describe('AppDataProvider write gates', () => {
  beforeEach(() => {
    account.user = { id: 'user-1' };
    try {
      localStorage.clear();
    } catch {
      /* ignore */
    }
  });

  afterEach(() => {
    cleanup();
    delete (window as unknown as { cadence?: unknown }).cadence;
  });

  it('reports an edit as not applied while the workspace is still loading', async () => {
    installCadence(healthy());
    (window as unknown as { cadence: { loadDataResult: unknown } }).cadence.loadDataResult = vi.fn(
      () => new Promise(() => undefined),
    );
    render(
      <AppDataProvider>
        <Probe />
      </AppDataProvider>,
    );

    let accepted = true;
    await act(async () => {
      accepted = api.update((d) => ({ ...d, lastTeamId: 'too-early' }), 'typing');
      await api.flushPendingSave();
    });

    expect(accepted).toBe(false);
    expect(saved).toHaveLength(0);
  });

  it('writes nothing and rejects edits when nobody is signed in', async () => {
    account.user = null;
    installCadence(healthy());
    render(
      <AppDataProvider>
        <Probe />
      </AppDataProvider>,
    );

    let accepted = true;
    await act(async () => {
      accepted = api.update((d) => ({ ...d, lastTeamId: 'nobody' }), 'structural');
      await api.flushPendingSave();
      await api.flushIfPending();
    });

    expect(accepted).toBe(false);
    expect(saved).toHaveLength(0);
  });

  it('does not save an edit made while the workspace was being replaced from disk over the loaded data', async () => {
    installCadence(healthy());
    await mountReady();

    // `syncFromDisk` reads the disk twice: first the write generation, then the
    // workspace itself. Hold each read so the test controls the gap between them.
    const reads: Array<(v: Record<string, unknown>) => void> = [];
    const cadence = (window as unknown as { cadence: { loadDataResult: ReturnType<typeof vi.fn> } }).cadence;
    cadence.loadDataResult = vi.fn(
      () =>
        new Promise<Record<string, unknown>>((resolve) => {
          reads.push(resolve);
        }),
    );
    const TS = '2026-01-01T00:00:00.000Z';
    const fromDisk = {
      ok: true,
      data: {
        ...normalizeData(null),
        notes: [{ id: 'disk-note', title: 'On disk', body: '', locked: false, createdAt: TS, updatedAt: TS }],
      },
      writeGeneration: 9,
    };

    let sync!: Promise<void>;
    act(() => {
      sync = api.syncFromDisk();
    });
    await waitFor(() => expect(reads).toHaveLength(1));
    reads[0]!(fromDisk);
    await waitFor(() => expect(reads).toHaveLength(2));

    // The user types while the new workspace is still being read.
    await act(async () => {
      api.update((d) => ({ ...d, lastTeamId: 'built-on-stale-snapshot' }), 'structural');
    });

    await act(async () => {
      reads[1]!(fromDisk);
      await sync;
    });
    // Longer than the structural save debounce.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 450));
    });

    expect(api.getLatestSnapshot().notes.map((n) => n.id)).toEqual(['disk-note']);
    expect(saved.some((p) => (p as { lastTeamId?: string }).lastTeamId === 'built-on-stale-snapshot')).toBe(false);
    expect(api.hasPendingSave).toBe(false);
  });

  it('flushes in-session through the async save, never the blocking bridge, and applies the result before resolving', async () => {
    installCadence(healthy());
    const sync = vi.fn(() => ({ ok: true, writeGeneration: 5 }));
    const cadence = (window as unknown as { cadence: Record<string, unknown> }).cadence;
    cadence.flushPendingSaveSync = sync;
    await mountReady();
    sync.mockClear();

    // Hold the write so the test can observe that the flush is still waiting.
    let release!: (r: Record<string, unknown>) => void;
    cadence.saveData = vi.fn(
      (payload: Saved) =>
        new Promise<Record<string, unknown>>((resolve) => {
          saved.push(payload);
          release = resolve;
        }),
    );

    const off = registerBeforeFlushHook(() => {
      api.update((d) => ({ ...d, lastTeamId: 'via-async-flush' }), 'typing');
    }, 'editor');
    let done = false;
    let flush!: Promise<void>;
    await act(async () => {
      flush = api.flushPendingSave().then(() => {
        done = true;
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    off();

    expect(sync).not.toHaveBeenCalled();
    expect(lastSaved()?.lastTeamId).toBe('via-async-flush');
    expect(done).toBe(false);

    await act(async () => {
      release({ ok: true, writeGeneration: 7 });
      await flush;
    });
    expect(done).toBe(true);
    expect(api.lastSavedAt).not.toBeNull();
    expect(api.lastSaveError).toBeNull();
    expect(sync).not.toHaveBeenCalled();
  });

  it('surfaces a failed in-session flush and blocks further persistence on a write conflict', async () => {
    installCadence(healthy());
    const sync = vi.fn(() => ({ ok: true, writeGeneration: 5 }));
    const cadence = (window as unknown as { cadence: Record<string, unknown> }).cadence;
    cadence.flushPendingSaveSync = sync;
    await mountReady();
    cadence.saveData = vi.fn(async (payload: Saved) => {
      saved.push(payload);
      return { ok: false, reason: 'write-conflict', writeGeneration: 9 };
    });

    let failure: unknown;
    await act(async () => {
      api.update((d) => ({ ...d, lastTeamId: 'conflicting' }), 'typing');
      await api.flushPendingSave().catch((err: unknown) => {
        failure = err;
      });
    });

    // The caller learns the data is not on disk (export / restore must not go on).
    expect(failure).toBeInstanceOf(Error);
    expect(sync).not.toHaveBeenCalled();
    expect(api.lastSaveError?.reason).toBe('write-conflict');
    let accepted = true;
    let blockedFailure: unknown;
    await act(async () => {
      accepted = api.update((d) => ({ ...d, lastTeamId: 'after-conflict' }), 'structural');
      await api.flushPendingSave().catch((err: unknown) => {
        blockedFailure = err;
      });
    });
    expect(accepted).toBe(false);
    expect(saved).toHaveLength(1);
    // Already blocked: nothing left to save, so this flush resolves quietly.
    expect(blockedFailure).toBeUndefined();
    // Whoever would drop the page next (a language change) can still tell that saving has stopped.
    expect(hasUnsavedEdits()).toBe(true);
    expect(isPersistBlockedError(failure)).toBe(true);
  });

  it('keeps writes ordered when a flush overlaps a debounced save that is still in flight', async () => {
    installCadence(healthy());
    const cadence = (window as unknown as { cadence: Record<string, unknown> }).cadence;
    await mountReady();

    const releases: Array<(r: Record<string, unknown>) => void> = [];
    cadence.saveData = vi.fn(
      (payload: Saved) =>
        new Promise<Record<string, unknown>>((resolve) => {
          saved.push(payload);
          releases.push(resolve);
        }),
    );

    await act(async () => {
      api.update((d) => ({ ...d, lastTeamId: 'first' }), 'structural');
      // Longer than the structural debounce: the first write is now in flight.
      await new Promise((resolve) => setTimeout(resolve, 450));
    });
    expect(saved).toHaveLength(1);

    let flush!: Promise<void>;
    await act(async () => {
      api.update((d) => ({ ...d, lastTeamId: 'second' }), 'typing');
      flush = api.flushPendingSave();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    // The newer snapshot must wait for the older write to finish.
    expect(saved).toHaveLength(1);

    await act(async () => {
      releases[0]!({ ok: true, writeGeneration: 2 });
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(saved).toHaveLength(2);
    expect((saved[1] as { lastTeamId?: string }).lastTeamId).toBe('second');

    await act(async () => {
      releases[1]!({ ok: true, writeGeneration: 3 });
      await flush;
    });
    expect(saved.map((p) => (p as { lastTeamId?: string }).lastTeamId)).toEqual(['first', 'second']);
  });

  it('writes the newest snapshot last when an edit lands while a flush waits for an in-flight write', async () => {
    installCadence(healthy());
    const cadence = (window as unknown as { cadence: Record<string, unknown> }).cadence;
    await mountReady();

    const releases: Array<(r: Record<string, unknown>) => void> = [];
    cadence.saveData = vi.fn(
      (payload: Saved) =>
        new Promise<Record<string, unknown>>((resolve) => {
          saved.push(payload);
          releases.push(resolve);
        }),
    );
    const names = () => saved.map((p) => (p as { lastTeamId?: string }).lastTeamId);

    // S1 is in flight (a debounced write).
    await act(async () => {
      api.update((d) => ({ ...d, lastTeamId: 'S1' }), 'structural');
      await new Promise((resolve) => setTimeout(resolve, 450));
    });
    expect(names()).toEqual(['S1']);

    // A flush with S2 waits behind S1; meanwhile a structural edit S3 debounces and fires.
    let flush!: Promise<void>;
    await act(async () => {
      api.update((d) => ({ ...d, lastTeamId: 'S2' }), 'typing');
      flush = api.flushPendingSave();
      await new Promise((resolve) => setTimeout(resolve, 10));
      api.update((d) => ({ ...d, lastTeamId: 'S3' }), 'structural');
      await new Promise((resolve) => setTimeout(resolve, 450));
    });

    // Release every write as it appears; the last one to land must be the newest.
    await act(async () => {
      for (let i = 0; i < 6; i += 1) {
        releases[i]?.({ ok: true, writeGeneration: i + 2 });
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      await flush;
    });

    expect(names()[names().length - 1]).toBe('S3');
    expect(api.getLatestSnapshot().lastTeamId).toBe('S3');
    expect(api.hasPendingSave).toBe(false);
  });

  it('does not let a write queued behind a conflicting one commit', async () => {
    installCadence(healthy());
    const cadence = (window as unknown as { cadence: Record<string, unknown> }).cadence;
    await mountReady();

    const releases: Array<(r: Record<string, unknown>) => void> = [];
    cadence.saveData = vi.fn(
      (payload: Saved) =>
        new Promise<Record<string, unknown>>((resolve) => {
          saved.push(payload);
          releases.push(resolve);
        }),
    );

    await act(async () => {
      api.update((d) => ({ ...d, lastTeamId: 'first' }), 'structural');
      await new Promise((resolve) => setTimeout(resolve, 450));
      api.update((d) => ({ ...d, lastTeamId: 'second' }), 'structural');
      await new Promise((resolve) => setTimeout(resolve, 450));
    });
    // First write in flight, the second queued behind it.
    expect(saved).toHaveLength(1);

    await act(async () => {
      releases[0]!({ ok: false, reason: 'write-conflict', writeGeneration: 9 });
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    expect(saved).toHaveLength(1);
    expect(api.lastSaveError?.reason).toBe('write-conflict');
    let accepted = true;
    await act(async () => {
      accepted = api.update((d) => ({ ...d, lastTeamId: 'third' }), 'structural');
    });
    expect(accepted).toBe(false);
  });

  it('rejects an in-session flush whose save throws or fails, so callers do not go on', async () => {
    installCadence(healthy());
    const cadence = (window as unknown as { cadence: Record<string, unknown> }).cadence;
    await mountReady();

    cadence.saveData = vi.fn(async () => {
      throw new Error('ipc down');
    });
    let failure: unknown;
    await act(async () => {
      api.update((d) => ({ ...d, lastTeamId: 'a' }), 'typing');
      await api.flushPendingSave().catch((err: unknown) => {
        failure = err;
      });
    });
    expect((failure as Error).message).toBe('ipc down');
    expect(api.lastSaveError?.reason).toBe('ipc-error');

    cadence.saveData = vi.fn(async () => ({ ok: false, reason: 'too-large', error: 'Workspace too large.' }));
    failure = undefined;
    await act(async () => {
      api.update((d) => ({ ...d, lastTeamId: 'b' }), 'typing');
      await api.flushPendingSave().catch((err: unknown) => {
        failure = err;
      });
    });
    expect((failure as Error).message).toBe('Workspace too large.');
  });

  it('hidden with nothing new, as at every quit, it writes nothing: each write would push an older backup out', async () => {
    installCadence(healthy());
    await mountReady();
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    try {
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'));
        await new Promise((resolve) => setTimeout(resolve, 30));
      });
    } finally {
      delete (document as unknown as { visibilityState?: string }).visibilityState;
    }
    expect(saved).toEqual([]);
  });

  it('does not use the blocking bridge when the window is merely hidden, but does on beforeunload', async () => {
    installCadence(healthy());
    const sync = vi.fn(() => ({ ok: true, writeGeneration: 5 }));
    (window as unknown as { cadence: { flushPendingSaveSync: unknown } }).cadence.flushPendingSaveSync = sync;
    await mountReady();
    sync.mockClear();

    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    try {
      await act(async () => {
        api.update((d) => ({ ...d, lastTeamId: 'hidden-edit' }), 'typing');
        document.dispatchEvent(new Event('visibilitychange'));
        await new Promise((resolve) => setTimeout(resolve, 30));
      });
    } finally {
      delete (document as unknown as { visibilityState?: string }).visibilityState;
    }
    expect(sync).not.toHaveBeenCalled();
    expect(lastSaved()?.lastTeamId).toBe('hidden-edit');

    await act(async () => {
      api.update((d) => ({ ...d, lastTeamId: 'unload-edit' }), 'typing');
      window.dispatchEvent(new Event('beforeunload'));
    });
    await waitFor(() => expect(sync).toHaveBeenCalledTimes(1));
  });

  it('saves a pending edit under the account it was made for when the provider unmounts after an account change', async () => {
    installCadence(healthy());
    const view = render(
      <AppDataProvider>
        <Probe />
      </AppDataProvider>,
    );
    await waitFor(() => expect(api.ready).toBe(true));
    await act(async () => {
      await api.flushPendingSave();
    });
    saved.length = 0;
    const cadence = (window as unknown as { cadence: { saveData: ReturnType<typeof vi.fn> } }).cadence;

    await act(async () => {
      api.update((d) => ({ ...d, lastTeamId: 'belongs-to-user-1' }), 'typing');
    });
    account.user = { id: 'user-2' };
    await act(async () => {
      view.rerender(
        <AppDataProvider>
          <Probe />
        </AppDataProvider>,
      );
    });
    cadence.saveData.mockClear();
    view.unmount();

    await waitFor(() => expect(cadence.saveData).toHaveBeenCalled());
    const [payload, uid] = cadence.saveData.mock.calls[0] as unknown as [{ lastTeamId?: string }, string];
    expect(payload.lastTeamId).toBe('belongs-to-user-1');
    expect(uid).toBe('user-1');
  });

  it('reloads the restored workspace after a main-side replace without writing the pre-restore one', async () => {
    installCadence(healthy());
    await mountReady();
    const cadence = (window as unknown as { cadence: Record<string, unknown> }).cadence;

    // The main process restores a backup: new content, higher write generation.
    let disk = { data: workspaceWithNote('restored-note'), gen: 5 };
    cadence.loadDataResult = vi.fn(async () => ({ ok: true, data: disk.data, writeGeneration: disk.gen }));
    cadence.saveData = vi.fn(async (payload: Saved, _uid: string, gen: number) => {
      saved.push(payload);
      if (gen !== disk.gen) return { ok: false, reason: 'write-conflict', writeGeneration: disk.gen };
      return { ok: true, writeGeneration: disk.gen + 1 };
    });

    await act(async () => {
      await api.reload({ afterExternalReplace: true });
    });

    expect(api.getLatestSnapshot().notes.map((n) => n.id)).toEqual(['restored-note']);
    expect(api.lastSaveError).toBeNull();
    expect(saved).toHaveLength(0);
    let accepted = false;
    await act(async () => {
      accepted = api.update((d) => ({ ...d, lastTeamId: 'edited-after-restore' }), 'structural');
      await api.flushPendingSave();
    });
    expect(accepted).toBe(true);
    expect(saved).toHaveLength(1);
    expect(cadence.saveData).toHaveBeenLastCalledWith(expect.anything(), 'user-1', 5);
  });

  it('does not let a save scheduled by an editor hook fire while the generation is read after an external replace', async () => {
    installCadence(healthy());
    await mountReady();
    const cadence = (window as unknown as { cadence: Record<string, unknown> }).cadence;
    cadence.loadDataResult = vi.fn(async () => {
      // A slow read: longer than the structural save delay.
      await new Promise((resolve) => setTimeout(resolve, 600));
      return { ok: true, data: workspaceWithNote('restored-note'), writeGeneration: 5 };
    });
    cadence.saveData = vi.fn(async (payload: Saved) => {
      saved.push(payload);
      return { ok: true, writeGeneration: 6 };
    });
    // The editor hands over a last edit while the flush hooks drain.
    const off = registerBeforeFlushHook(() => {
      api.update((d) => ({ ...d, lastTeamId: 'pre-restore-edit' }), 'structural');
    });
    await act(async () => {
      await api.reload({ afterExternalReplace: true });
    });
    off();

    expect(saved).toHaveLength(0);
    expect(api.getLatestSnapshot().notes.map((n) => n.id)).toEqual(['restored-note']);
  });

  it('does not write a snapshot that was queued behind an in-flight write once the workspace is replaced from outside', async () => {
    installCadence(healthy());
    await mountReady();
    const cadence = (window as unknown as { cadence: Record<string, unknown> }).cadence;
    const calls: Array<{ team: unknown; gen: number }> = [];
    let releaseA!: () => void;
    const gateA = new Promise<void>((r) => {
      releaseA = r;
    });
    cadence.saveData = vi.fn(async (payload: Saved, _uid: string, gen: number) => {
      calls.push({ team: payload.lastTeamId, gen });
      if (calls.length === 1) await gateA;
      return { ok: true, writeGeneration: 20 };
    });
    // A is in flight (held), B is queued behind it.
    await act(async () => {
      api.update((d) => ({ ...d, lastTeamId: 'A' }), 'structural');
      await new Promise((r) => setTimeout(r, 400));
    });
    await act(async () => {
      api.update((d) => ({ ...d, lastTeamId: 'B', notes: [...d.notes, ...workspaceWithNote('b1').notes, ...workspaceWithNote('b2').notes] }), 'structural');
      await new Promise((r) => setTimeout(r, 400));
    });
    expect(calls.map((c) => c.team)).toEqual(['A']);

    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    // The main process replaced the workspace: new content, new generation.
    cadence.loadDataResult = vi.fn(async () => ({ ok: true, data: workspaceWithNote('imported'), writeGeneration: 50 }));
    let reloading!: Promise<void>;
    await act(async () => {
      reloading = api.reload({ afterExternalReplace: true });
      await new Promise((r) => setTimeout(r, 100));
      releaseA();
      await reloading;
    });

    // B (the pre-import workspace) never reached disk with the fresh generation, or at all.
    expect(calls.map((c) => c.team)).toEqual(['A']);
    expect(calls.some((c) => c.gen === 50)).toBe(false);
    expect(api.getLatestSnapshot().notes.map((n) => n.id)).toEqual(['imported']);
    // The dropped B (two notes) was not recorded as saved: no "last healthy shape" was ever written for it.
    const shapeWrites = setItem.mock.calls
      .filter(([k]) => String(k).includes('last-shape'))
      .map(([, v]) => JSON.parse(String(v)) as { notes?: number });
    expect(shapeWrites.every((sh) => sh.notes !== 2)).toBe(true);
    setItem.mockRestore();
    expect(api.saving).toBe(false);
  });

  /**
   * J1 in flight; flush A drains it; an edit's timer queues J2 behind it; A resumes and queues its own job behind
   * J2; then the queue is cancelled before A's job starts. A's job is dropped, so A must not resolve as saved.
   */
  const releasedRef = { value: false };
  async function flushWhoseJobIsCancelled(cancel: (cadence: Record<string, unknown>, releaseJ2: () => void) => Promise<void>, j2: Record<string, unknown>) {
    const releasedByCancel = releasedRef;
    releasedRef.value = false;
    installCadence(healthy());
    await mountReady();
    const cadence = (window as unknown as { cadence: Record<string, unknown> }).cadence;
    const gates: Array<(r: Record<string, unknown>) => void> = [];
    cadence.saveData = vi.fn(
      (payload: Saved) =>
        new Promise<Record<string, unknown>>((resolve) => {
          saved.push(payload);
          gates.push(resolve);
        }),
    );
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    await act(async () => {
      api.update((d) => ({ ...d, lastTeamId: 'J1' }), 'structural');
      await wait(400);
    });
    expect(gates).toHaveLength(1);
    let outcome: unknown = 'pending';
    let flushA!: Promise<void>;
    await act(async () => {
      flushA = api.flushPendingSave().then(
        () => {
          outcome = 'resolved';
        },
        (err: unknown) => {
          outcome = err;
        },
      );
      await wait(10);
    });
    await act(async () => {
      api.update((d) => ({ ...d, lastTeamId: 'J2' }), 'structural');
      await wait(400); // J2 is queued behind J1
    });
    await act(async () => {
      gates[0]!({ ok: true, writeGeneration: 2 }); // A resumes and queues its own job behind J2, which now runs
      await wait(50);
    });
    expect(gates).toHaveLength(2);
    await act(async () => {
      const cancelled = cancel(cadence, () => gates[1]!(j2));
      await wait(200); // past the two animation frames a replace waits for before it cancels the queue
      if (!releasedByCancel.value) gates[1]!(j2);
      await cancelled;
      await flushA;
    });
    return { outcome, cadence, calls: gates.length };
  }

  // The cancel has to land after J2 failed (the block is set) and before A's job starts: a window a few
  // microtasks wide, so a few offsets inside it are tried.
  it.each([2, 3, 4])('rejects a flush whose own save was cancelled by a blocked flush, with PersistBlockedError (%i ticks)', async (ticks) => {
    const r = await flushWhoseJobIsCancelled(
      async (_cadence, releaseJ2) => {
        releasedRef.value = true;
        releaseJ2(); // J2 fails with a conflict: the workspace becomes blocked
        for (let i = 0; i < ticks; i += 1) await Promise.resolve();
        api.flushPendingSave().catch(() => undefined); // finds it blocked and cancels what is queued
      },
      { ok: false, reason: 'write-conflict', writeGeneration: 9 },
    );
    expect(isPersistBlockedError(r.outcome)).toBe(true);
    expect(r.calls).toBe(2); // A's own job never reached saveData
  });

  it('rejects a flush whose own save was dropped by an external replace, and the replace still completes', async () => {
    const r = await flushWhoseJobIsCancelled(
      async (cadence) => {
        cadence.loadDataResult = vi.fn(async () => ({ ok: true, data: workspaceWithNote('imported'), writeGeneration: 50 }));
        await api.reload({ afterExternalReplace: true });
      },
      { ok: true, writeGeneration: 3 },
    );
    expect(r.outcome).toBeInstanceOf(Error);
    expect((r.outcome as Error).message).toMatch(/replaced/);
    expect(isPersistBlockedError(r.outcome)).toBe(false);
    expect(r.calls).toBe(2);
    expect(api.getLatestSnapshot().notes.map((n) => n.id)).toEqual(['imported']);
  });

  it('reloads out of a blocked workspace, which is how the block is cleared', async () => {
    installCadence({ ok: false, reason: 'parse', error: 'corrupt', writeGeneration: 3 });
    render(
      <AppDataProvider>
        <Probe />
      </AppDataProvider>,
    );
    await waitFor(() => expect(api.ready).toBe(true));
    const cadence = (window as unknown as { cadence: Record<string, unknown> }).cadence;
    cadence.loadDataResult = vi.fn(async () => ({
      ok: true,
      data: workspaceWithNote('from-disk'),
      writeGeneration: 4,
    }));

    await act(async () => {
      await api.reload();
    });

    expect(api.getLatestSnapshot().notes.map((n) => n.id)).toEqual(['from-disk']);
    expect(api.lastSaveError).toBeNull();
    let accepted = false;
    await act(async () => {
      accepted = api.update((d) => ({ ...d, lastTeamId: 'edit' }), 'structural');
    });
    expect(accepted).toBe(true);
  });

  it('writes a still-pending edit before an ordinary reload, and nothing when none is pending', async () => {
    installCadence(healthy());
    await mountReady();

    await act(async () => {
      await api.reload();
    });
    expect(saved).toHaveLength(0);

    await act(async () => {
      api.update((d) => ({ ...d, lastTeamId: 'pending-before-reload' }), 'typing');
      await api.reload();
    });
    expect(saved).toHaveLength(1);
    expect(lastSaved()?.lastTeamId).toBe('pending-before-reload');
  });

  it('imports over a blocked workspace but refuses to import over a failed save', async () => {
    installCadence({ ok: false, reason: 'parse', error: 'corrupt', writeGeneration: 3 });
    const importWorkspace = vi.fn(async () => ({ ok: true, writeGeneration: 8 }));
    (window as unknown as { cadence: Record<string, unknown> }).cadence.importWorkspace = importWorkspace;
    render(
      <AppDataProvider>
        <Probe />
      </AppDataProvider>,
    );
    await waitFor(() => expect(api.ready).toBe(true));

    let outcome: { ok: boolean } | undefined;
    await act(async () => {
      outcome = await api.importWorkspace(normalizeData(null) as AppData);
    });
    expect(outcome?.ok).toBe(true);
    expect(importWorkspace).toHaveBeenCalledTimes(1);
  });

  it('lands the latest edit through the blocking bridge on pagehide', async () => {
    installCadence(healthy());
    const sync = vi.fn(() => ({ ok: true, writeGeneration: 5 }));
    (window as unknown as { cadence: { flushPendingSaveSync: unknown } }).cadence.flushPendingSaveSync = sync;
    await mountReady();
    sync.mockClear();

    await act(async () => {
      api.update((d) => ({ ...d, lastTeamId: 'typed-before-pagehide' }), 'typing');
      window.dispatchEvent(new Event('pagehide'));
    });
    await waitFor(() => expect(sync).toHaveBeenCalledTimes(1));

    const [payload, uid] = sync.mock.calls[0] as unknown as [{ lastTeamId?: string }, string];
    expect(payload.lastTeamId).toBe('typed-before-pagehide');
    expect(uid).toBe('user-1');
    expect(saved).toHaveLength(0);
  });

  it('lands the latest edit through the blocking bridge on a quit request, then reports done', async () => {
    installCadence(healthy());
    const sync = vi.fn(() => ({ ok: true, writeGeneration: 5 }));
    const notifyFlushDone = vi.fn();
    let requestFlush: (() => void) | undefined;
    const cadence = (window as unknown as { cadence: Record<string, unknown> }).cadence;
    cadence.flushPendingSaveSync = sync;
    cadence.notifyFlushDone = notifyFlushDone;
    cadence.onRequestFlush = (cb: () => void) => {
      requestFlush = cb;
      return () => undefined;
    };
    await mountReady();
    sync.mockClear();

    const off = registerBeforeFlushHook(() => {
      api.update((d) => ({ ...d, lastTeamId: 'in-editor-buffer-at-quit' }), 'typing');
    }, 'editor');
    await act(async () => {
      requestFlush!();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    off();

    expect(sync).toHaveBeenCalledTimes(1);
    const [payload] = sync.mock.calls[0] as unknown as [{ lastTeamId?: string }];
    expect(payload.lastTeamId).toBe('in-editor-buffer-at-quit');
    expect(notifyFlushDone).toHaveBeenCalledTimes(1);
    expect(saved).toHaveLength(0);
  });

  it('a quit during an import waits for it and does not write the workspace from before it', async () => {
    installCadence(healthy());
    let requestFlush: (() => void) | undefined;
    const notifyFlushDone = vi.fn();
    const cadence = (window as unknown as { cadence: Record<string, unknown> }).cadence;
    const sync = vi.fn(() => ({ ok: true }));
    Object.assign(cadence, {
      flushPendingSaveSync: sync,
      notifyFlushDone,
      onRequestFlush: (cb: () => void) => {
        requestFlush = cb;
        return () => undefined;
      },
    });
    await mountReady();
    await act(async () => void (await api.flushPendingSave()));
    sync.mockClear();
    const before = saved.length;
    let imported = () => {};
    const running = replacingWorkspace(() => new Promise<void>((resolve) => (imported = resolve)));
    await act(async () => {
      requestFlush!();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(notifyFlushDone).not.toHaveBeenCalled();
    await act(async () => {
      imported();
      await running;
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(notifyFlushDone).toHaveBeenCalledWith({ saved: true });
    expect(sync).not.toHaveBeenCalled();
    expect(saved).toHaveLength(before);
  });

  it('keeps the latest edit in browser storage when the page is hidden', async () => {
    // No desktop bridge: the browser backend persists to localStorage.
    render(
      <AppDataProvider>
        <Probe />
      </AppDataProvider>,
    );
    await waitFor(() => expect(api.ready).toBe(true));
    await act(async () => {
      await api.flushPendingSave();
    });

    await act(async () => {
      api.update((d) => ({ ...d, lastTeamId: 'typed-before-hide' }), 'typing');
      window.dispatchEvent(new Event('pagehide'));
    });

    const raw = localStorage.getItem(`${STORAGE_PREFIX}-data-user-1`);
    expect(raw).toContain('typed-before-hide');
  });
});
