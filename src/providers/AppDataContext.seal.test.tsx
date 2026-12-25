/**
 * What the workspace counts as "already written" (`lastWrittenRef`) and what a sealed workspace refuses,
 * at the provider level (T028 D6, review F1). Electron bridge and browser storage both.
 */

import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appDataToPersistJson, normalizeData, type AppData } from '../core/model';
import { STORAGE_PREFIX } from '../lib/appBranding';
import {
  DRAFT_UNSAVED,
  registerBeforeFlushHook,
  trackUserOperation,
  sealWorkspaceForSignOut,
  unsealWorkspace,
  userOperationsInFlight,
} from '../lib/pendingSaveFlush';

const account = vi.hoisted(() => ({ user: { id: 'user-1' } as { id: string } | null }));

vi.mock('./AccountContext', () => ({
  useAccount: () => ({ user: account.user }),
}));

import { AppDataProvider, useAppData } from './AppDataContext';

type Api = ReturnType<typeof useAppData>;
let api: Api;
function Probe() {
  api = useAppData();
  return null;
}

async function mount() {
  const view = render(
    <AppDataProvider>
      <Probe />
    </AppDataProvider>,
  );
  await waitFor(() => expect(api.ready).toBe(true));
  return view;
}

const settle = () => act(async () => {
  await new Promise((r) => setTimeout(r, 30));
});

const TS = '2026-01-01T00:00:00.000Z';
const withMarker = (d: AppData, marker: string): AppData =>
  ({ ...d, notes: [{ id: marker, title: marker, body: '', locked: false, createdAt: TS, updatedAt: TS }] }) as AppData;
const markerOf = (d: { notes?: Array<{ id: string }> }) => d.notes?.[0]?.id;
/** Stored JSON that loading leaves unchanged (normalising the empty scaffold settles after one round). */
const storedJson = (marker: string) =>
  appDataToPersistJson(normalizeData(JSON.parse(appDataToPersistJson(withMarker(normalizeData(null), marker)))));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  unsealWorkspace();
  delete (window as unknown as { cadence?: unknown }).cadence;
});

describe('Electron: unmount writes only what is not on disk', () => {
  function install(raw: unknown) {
    const saves: Array<string | undefined> = [];
    let requestFlush: (() => void) | null = null;
    const cadence = {
      loadDataResult: vi.fn(async () => ({ ok: true, data: raw, writeGeneration: 1 })),
      saveData: vi.fn(async (payload: Record<string, unknown>) => {
        saves.push(markerOf(payload as { notes?: Array<{ id: string }> }));
        return { ok: true, writeGeneration: saves.length + 1 };
      }),
      flushPendingSaveSync: vi.fn((payload: Record<string, unknown>) => {
        saves.push(markerOf(payload as { notes?: Array<{ id: string }> }));
        return { ok: true, writeGeneration: saves.length + 1 };
      }),
      onRequestFlush: vi.fn((cb: () => void) => {
        requestFlush = cb;
        return () => {
          requestFlush = null;
        };
      }),
      notifyFlushDone: vi.fn(),
    };
    (window as unknown as { cadence: typeof cadence }).cadence = cadence;
    return { saves, cadence, quit: () => requestFlush?.() };
  }

  it('a workspace loaded exactly as stored and not edited: the unmount (account switch) writes nothing', async () => {
    const stored = JSON.parse(storedJson('stored')) as unknown;
    const { saves } = install(stored);
    const view = await mount();
    view.unmount();
    await settle();
    expect(saves).toEqual([]);
  });

  it('a workspace changed only by loading (migrated / normalised): the unmount still writes it', async () => {
    // An older shape: no version and collections missing, so loading fills them in.
    const { saves } = install({ notes: [{ id: 'old', title: 'old', body: '', locked: false, createdAt: TS, updatedAt: TS }] });
    const view = await mount();
    view.unmount();
    await settle();
    expect(saves).toEqual(['old']);
  });

  it('an edit written by the quit (synchronous) write is not written again by the unmount', async () => {
    const stored = JSON.parse(storedJson('stored')) as unknown;
    const { saves, cadence, quit } = install(stored);
    const view = await mount();
    await act(async () => {
      api.update((d) => withMarker(d, 'typed'), 'typing');
    });
    await act(async () => {
      quit();
    });
    await waitFor(() => expect(cadence.notifyFlushDone).toHaveBeenCalled());
    expect(saves).toEqual(['typed']);
    view.unmount();
    await settle();
    expect(saves).toEqual(['typed']);
  });

  it('an unsaved edit at unmount is written', async () => {
    const stored = JSON.parse(storedJson('stored')) as unknown;
    const { saves } = install(stored);
    const view = await mount();
    await act(async () => {
      api.update((d) => withMarker(d, 'typed'), 'typing');
    });
    view.unmount();
    await settle();
    expect(saves).toEqual(['typed']);
  });

  it('a reload that reads a workspace changed by loading: the unmount writes it (review D6c)', async () => {
    const stored = JSON.parse(storedJson('stored')) as unknown;
    const { saves, cadence } = install(stored);
    const view = await mount();
    // Another writer left an older shape on disk; the reload migrates it in memory only.
    cadence.loadDataResult.mockImplementation(async () => ({
      ok: true,
      data: { notes: [{ id: 'old', title: 'old', body: '', locked: false, createdAt: TS, updatedAt: TS }] },
      writeGeneration: 2,
    }));
    await act(async () => {
      await api.syncFromDisk();
    });
    expect(markerOf(api.getLatestSnapshot() as { notes?: Array<{ id: string }> })).toBe('old');
    expect(saves).toEqual([]);
    view.unmount();
    await settle();
    expect(saves).toEqual(['old']);
  });

  it('a reload that reads the workspace exactly as stored: the unmount writes nothing', async () => {
    const stored = JSON.parse(storedJson('stored')) as unknown;
    const { saves, cadence } = install(stored);
    const view = await mount();
    const again = JSON.parse(storedJson('reloaded')) as unknown;
    cadence.loadDataResult.mockImplementation(async () => ({ ok: true, data: again, writeGeneration: 2 }));
    await act(async () => {
      await api.syncFromDisk();
    });
    expect(markerOf(api.getLatestSnapshot() as { notes?: Array<{ id: string }> })).toBe('reloaded');
    view.unmount();
    await settle();
    expect(saves).toEqual([]);
  });

  it('moving a document tab to a note is a user operation until it has written', async () => {
    const stored = JSON.parse(storedJson('stored')) as unknown;
    install(stored);
    await mount();
    let inFlightDuringDrain = -1;
    const off = registerBeforeFlushHook(() => {
      inFlightDuringDrain = userOperationsInFlight();
    });
    try {
      await act(async () => {
        await api.moveDocumentTabToNote('missing-tab');
      });
    } finally {
      off();
    }
    expect(inFlightDuringDrain).toBe(1);
    expect(userOperationsInFlight()).toBe(0);
  });

  describe('the answer to a quit', () => {
    const io = { ok: false, reason: 'io', error: 'disk full' } as never;
    async function ready() {
      const fake = install(JSON.parse(storedJson('stored')) as unknown);
      await mount();
      await act(async () => void api.update((d) => withMarker(d, 'typed'), 'typing'));
      return fake;
    }
    const answer = async ({ cadence, quit }: Awaited<ReturnType<typeof ready>>) => {
      await act(async () => quit());
      await waitFor(() => expect(cadence.notifyFlushDone).toHaveBeenCalled());
      return cadence.notifyFlushDone.mock.calls.at(-1);
    };

    it('says saved once the last edit is on disk, and closing the window writes it no second time', async () => {
      const fake = await ready();
      expect(await answer(fake)).toEqual([{ saved: true }]);
      await act(async () => {
        window.dispatchEvent(new Event('beforeunload'));
        window.dispatchEvent(new Event('pagehide'));
      });
      expect(fake.saves).toEqual(['typed']);
    });

    it('says not saved when the last write fails; the edit stays and the next save has it', async () => {
      const fake = await ready();
      fake.cadence.flushPendingSaveSync.mockReturnValueOnce(io);
      expect(await answer(fake)).toEqual([{ saved: false }]);
      expect(fake.saves).toEqual([]);
      // Back at work: leaving the window saves only what still waits, and this does.
      await act(async () => void window.dispatchEvent(new Event('blur')));
      await waitFor(() => expect(fake.saves).toEqual(['typed']));
    });

    it('after "Quit anyway" the closing window tries once more', async () => {
      const fake = await ready();
      fake.cadence.flushPendingSaveSync.mockReturnValueOnce(io);
      await answer(fake);
      await act(async () => void window.dispatchEvent(new Event('beforeunload')));
      expect(fake.saves).toEqual(['typed']);
    });

    it('says not saved while an editor holds a draft it could not hand over', async () => {
      const fake = await ready();
      const off = registerBeforeFlushHook(() => DRAFT_UNSAVED);
      expect(await answer(fake)).toEqual([{ saved: false }]);
      off();
      expect(await answer(fake)).toEqual([{ saved: true }]);
    });

    it('waits for an image that is still being stored, with the text already on disk', async () => {
      const fake = await ready();
      let stored!: () => void;
      void trackUserOperation(async () => {
        await new Promise<void>((r) => (stored = r));
        api.update((d) => withMarker(d, 'with image'), 'typing');
      });
      await act(async () => fake.quit());
      expect(fake.saves).toEqual(['typed']);
      expect(fake.cadence.notifyFlushDone).not.toHaveBeenCalled();
      await act(async () => stored());
      await waitFor(() => expect(fake.cadence.notifyFlushDone).toHaveBeenCalledWith({ saved: true }));
      expect(fake.saves).toEqual(['typed', 'with image']);
    });
  });

  it('a seal that fails leaves the workspace unsealed by itself (no unseal call needed)', async () => {
    const stored = JSON.parse(storedJson('stored')) as unknown;
    const { cadence } = install(stored);
    await mount();
    cadence.saveData.mockResolvedValueOnce({ ok: false, reason: 'io', error: 'disk full' } as never);
    await act(async () => {
      await expect(sealWorkspaceForSignOut()).rejects.toThrow();
    });
    let ok: boolean | undefined;
    await act(async () => {
      ok = api.update((d) => withMarker(d, 'after'), 'typing');
    });
    expect(ok).toBe(true);
  });
});

describe('browser storage', () => {
  const DATA_KEY = `${STORAGE_PREFIX}-data-user-1`;
  const GEN_KEY = `${STORAGE_PREFIX}-gen-user-1`;
  const storedGen = () => Number.parseInt(localStorage.getItem(GEN_KEY) ?? '0', 10);
  const storedMarker = () => markerOf(JSON.parse(localStorage.getItem(DATA_KEY) ?? '{}') as { notes?: Array<{ id: string }> });
  const hideTab = () => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  };
  const showTab = () => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  };
  function recordDataWrites(): string[] {
    const writes: string[] = [];
    const realSetItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if (key === DATA_KEY) writes.push(markerOf(JSON.parse(value) as { notes?: Array<{ id: string }> }) ?? '');
      return realSetItem.call(this, key, value);
    });
    return writes;
  }

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem(DATA_KEY, storedJson('stored'));
    localStorage.setItem(GEN_KEY, '3');
  });

  afterEach(() => {
    localStorage.clear();
    delete (navigator as unknown as { locks?: unknown }).locks;
    delete (document as unknown as { visibilityState?: unknown }).visibilityState;
  });

  it('loaded exactly as stored and not edited: the unmount writes nothing', async () => {
    const view = await mount();
    const writes = recordDataWrites();
    view.unmount();
    await settle();
    expect(writes).toEqual([]);
  });

  it('changed only by loading (an older shape in storage): the unmount writes it (review D6b)', async () => {
    localStorage.setItem(
      DATA_KEY,
      JSON.stringify({ notes: [{ id: 'old', title: 'old', body: '', locked: false, createdAt: TS, updatedAt: TS }] }),
    );
    const view = await mount();
    const writes = recordDataWrites();
    view.unmount();
    await settle();
    expect(writes).toEqual(['old']);
  });

  it('a queued write superseded by the hide write: the older payload is never written, the unmount writes nothing more', async () => {
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: { request: (_n: string, cb: () => unknown) => new Promise((res) => setTimeout(() => res(cb()), 30)) },
    });
    const view = await mount();
    const writes = recordDataWrites();
    await act(async () => {
      api.update((d) => withMarker(d, 'older'), 'typing');
      void api.flushPendingSave().catch(() => undefined);
      await new Promise((r) => setTimeout(r, 5));
      api.update((d) => withMarker(d, 'newer'), 'typing');
      hideTab();
      await new Promise((r) => setTimeout(r, 120));
    });
    showTab();
    // The hide write, then the visibility handler's own follow-up flush; the older payload is never written.
    expect(writes).toEqual(['newer', 'newer']);
    const before = writes.length;
    view.unmount();
    await settle();
    expect(writes.length).toBe(before);
    expect(storedMarker()).toBe('newer');
  });

  it('sealed: hiding the tab writes nothing (everything is in storage already)', async () => {
    await mount();
    await act(async () => {
      api.update((d) => withMarker(d, 'typed'), 'typing');
      await sealWorkspaceForSignOut();
    });
    expect(storedMarker()).toBe('typed');
    const writes = recordDataWrites();
    await act(async () => {
      hideTab();
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(writes).toEqual([]);
  });

  it('sealed: another tab\'s write is not adopted into this tab\'s memory', async () => {
    await mount();
    await act(async () => {
      await sealWorkspaceForSignOut();
    });
    const before = api.getLatestSnapshot();
    localStorage.setItem(DATA_KEY, appDataToPersistJson(withMarker(normalizeData(null), 'other-tab')));
    localStorage.setItem(GEN_KEY, String(storedGen() + 5));
    await act(async () => {
      window.dispatchEvent(new StorageEvent('storage', { key: GEN_KEY, newValue: localStorage.getItem(GEN_KEY) }));
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(api.getLatestSnapshot()).toBe(before);
    expect(storedMarker()).toBe('other-tab');
  });
});
