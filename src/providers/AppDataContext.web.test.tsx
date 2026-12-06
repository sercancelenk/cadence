/**
 * Browser (no Electron bridge) persistence of AppDataProvider: a full browser storage is a named state, a write
 * never replaces a newer write from another tab, and an import moves the generation other tabs watch.
 */

import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appDataToPersistJson, normalizeData, type AppData } from '../core/model';
import { STORAGE_PREFIX } from '../lib/appBranding';

const account = vi.hoisted(() => ({ user: { id: 'user-1' } as { id: string } | null }));

vi.mock('./AccountContext', () => ({
  useAccount: () => ({ user: account.user }),
}));

import {
  AppDataProvider,
  STORAGE_FULL_DETAIL,
  STORAGE_FULL_REASON,
  useAppData,
  usePersistStatus,
} from './AppDataContext';

type Api = ReturnType<typeof useAppData>;
type Status = ReturnType<typeof usePersistStatus>;

const DATA_KEY = `${STORAGE_PREFIX}-data-user-1`;
const GEN_KEY = `${STORAGE_PREFIX}-gen-user-1`;

const probes: Record<string, { api: Api; status: Status }> = {};

function Probe({ name }: { name: string }) {
  probes[name] = { api: useAppData(), status: usePersistStatus() };
  return null;
}

async function mount(names: string[]) {
  render(
    <>
      {names.map((n) => (
        <AppDataProvider key={n}>
          <Probe name={n} />
        </AppDataProvider>
      ))}
    </>,
  );
  for (const n of names) await waitFor(() => expect(probes[n].api.ready).toBe(true));
}

const TS = '2026-01-01T00:00:00.000Z';
/** One note whose id marks which tab's workspace this is. */
const withMarker = (d: AppData, marker: string): AppData =>
  ({ ...d, notes: [{ id: marker, title: marker, body: '', locked: false, createdAt: TS, updatedAt: TS }] }) as AppData;
const markerOf = (d: AppData | { notes?: Array<{ id: string }> }) => d.notes?.[0]?.id;
const storedMarker = () => markerOf(JSON.parse(localStorage.getItem(DATA_KEY) ?? '{}') as { notes?: Array<{ id: string }> });
const storedGen = () => Number.parseInt(localStorage.getItem(GEN_KEY) ?? '0', 10);

function quotaError(): Error {
  const e = new Error("Failed to execute 'setItem' on 'Storage': Setting the value of 'x' exceeded the quota.");
  e.name = 'QuotaExceededError';
  return e;
}

beforeEach(() => {
  account.user = { id: 'user-1' };
  delete (window as unknown as { cadence?: unknown }).cadence;
  localStorage.clear();
  // Every tab starts from the same stored workspace and generation, as tabs opened on one workspace do.
  localStorage.setItem(DATA_KEY, appDataToPersistJson(normalizeData(null)));
  localStorage.setItem(GEN_KEY, '3');
});

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
  localStorage.clear();
  for (const k of Object.keys(probes)) delete probes[k];
});

describe('browser storage full', () => {
  it('names the state in plain words and keeps the edit in memory', async () => {
    await mount(['a']);
    const { api } = probes.a;
    const realSetItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if (key === DATA_KEY) throw quotaError();
      return realSetItem.call(this, key, value);
    });

    let failure: unknown;
    await act(async () => {
      api.update((d) => withMarker(d, 'typed-while-full'), 'typing');
      await api.flushPendingSave().catch((err: unknown) => {
        failure = err;
      });
    });

    expect(failure).toBeInstanceOf(Error);
    const err = probes.a.status.lastSaveError;
    expect(err?.reason).toBe(STORAGE_FULL_REASON);
    expect(err?.error).toBe(STORAGE_FULL_DETAIL);
    expect(err?.error).not.toMatch(/exceeded the quota|QuotaExceeded|setItem/);
    expect(markerOf(probes.a.api.getLatestSnapshot())).toBe('typed-while-full');
  });

  it('detects the legacy quota codes as well', async () => {
    await mount(['a']);
    const realSetItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if (key === DATA_KEY) throw Object.assign(new Error('NS_ERROR_DOM_QUOTA_REACHED'), { code: 1014 });
      return realSetItem.call(this, key, value);
    });
    await act(async () => {
      await probes.a.api.flushPendingSave().catch(() => undefined);
    });
    expect(probes.a.status.lastSaveError?.reason).toBe(STORAGE_FULL_REASON);
  });
});

describe('compare before write', () => {
  it('refuses to write when another tab saved a newer generation, and says how to keep this tab', async () => {
    await mount(['a']);
    localStorage.setItem(DATA_KEY, appDataToPersistJson(withMarker(normalizeData(null), 'other-tab')));
    localStorage.setItem(GEN_KEY, String(storedGen() + 5));

    await act(async () => {
      probes.a.api.update((d) => withMarker(d, 'this-tab'), 'typing');
      await probes.a.api.flushPendingSave().catch(() => undefined);
    });

    expect(storedMarker()).toBe('other-tab');
    expect(probes.a.status.lastSaveError?.reason).toBe('write-conflict');
    expect(probes.a.status.lastSaveError?.error).toMatch(/export a backup first, then reload/i);
    expect(probes.a.api.isPersistBlocked()).toBe(true);
    // The edit is still in memory, so an export can carry it out of the tab.
    expect(markerOf(probes.a.api.getLatestSnapshot())).toBe('this-tab');
  });

  it('skips the pagehide write when the stored generation is ahead', async () => {
    await mount(['a']);
    act(() => {
      probes.a.api.update((d) => withMarker(d, 'this-tab'), 'typing');
    });
    localStorage.setItem(DATA_KEY, appDataToPersistJson(withMarker(normalizeData(null), 'other-tab')));
    localStorage.setItem(GEN_KEY, String(storedGen() + 5));

    await act(async () => {
      window.dispatchEvent(new Event('pagehide'));
    });

    expect(storedMarker()).toBe('other-tab');
    expect(probes.a.status.lastSaveError?.reason).toBe('write-conflict');
  });

  it('still writes on pagehide when nothing newer is stored', async () => {
    await mount(['a']);
    const before = storedGen();
    act(() => {
      probes.a.api.update((d) => withMarker(d, 'this-tab'), 'typing');
    });
    await act(async () => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(storedMarker()).toBe('this-tab');
    expect(storedGen()).toBeGreaterThan(before);
  });
});

describe('import in one tab', () => {
  const imported = (): AppData => withMarker(normalizeData(null), 'imported');
  const notifyOtherTabs = () =>
    act(async () => {
      window.dispatchEvent(new StorageEvent('storage', { key: GEN_KEY, newValue: localStorage.getItem(GEN_KEY) }));
    });

  it('advances the stored generation, and a clean second tab adopts it', async () => {
    await mount(['a', 'b']);
    const writes: Array<{ key: string; value: string }> = [];
    const realSetItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      writes.push({ key, value });
      return realSetItem.call(this, key, value);
    });

    await act(async () => {
      const r = await probes.a.api.importWorkspace(imported());
      expect(r.ok).toBe(true);
    });
    // The import's own data write is followed by a higher generation (the flush before it has its own).
    const importWrite = writes.findIndex((w) => w.key === DATA_KEY && w.value.includes('"imported"'));
    expect(importWrite).toBeGreaterThanOrEqual(0);
    const genBefore = Math.max(3, ...writes.slice(0, importWrite).filter((w) => w.key === GEN_KEY).map((w) => Number(w.value)));
    const genAfter = writes.slice(importWrite + 1).filter((w) => w.key === GEN_KEY).map((w) => Number(w.value));
    expect(genAfter.length).toBeGreaterThan(0);
    expect(Math.max(...genAfter)).toBeGreaterThan(genBefore);
    expect(storedGen()).toBe(Math.max(...genAfter));
    expect(storedMarker()).toBe('imported');

    await notifyOtherTabs();
    await waitFor(() => expect(markerOf(probes.b.api.getLatestSnapshot())).toBe('imported'));
    expect(probes.b.status.lastSaveError).toBeNull();
  });

  it('blocks a second tab with unsaved edits instead of letting it write over the import', async () => {
    await mount(['a', 'b']);
    act(() => {
      probes.b.api.update((d) => withMarker(d, 'b-typing'), 'typing');
    });
    await act(async () => {
      await probes.a.api.importWorkspace(imported());
    });

    await notifyOtherTabs();
    await waitFor(() => expect(probes.b.status.lastSaveError?.reason).toBe('write-conflict'));
    expect(markerOf(probes.b.api.getLatestSnapshot())).toBe('b-typing');
    await act(async () => {
      await probes.b.api.flushPendingSave().catch(() => undefined);
    });
    expect(storedMarker()).toBe('imported');
  });

  it('refuses the second tab\'s pre-import write even when the storage event never arrives', async () => {
    await mount(['a', 'b']);
    await act(async () => {
      await probes.a.api.importWorkspace(imported());
    });
    await act(async () => {
      probes.b.api.update((d) => withMarker(d, 'b-stale'), 'typing');
      await probes.b.api.flushPendingSave().catch(() => undefined);
    });
    expect(storedMarker()).toBe('imported');
    expect(probes.b.status.lastSaveError?.reason).toBe('write-conflict');
  });

  it('does not let a later write from another tab silently replace a blocked tab\'s memory', async () => {
    await mount(['a', 'b']);
    // b conflicts first and is blocked with its edit in memory.
    localStorage.setItem(GEN_KEY, String(storedGen() + 1));
    await act(async () => {
      probes.b.api.update((d) => withMarker(d, 'b-keep'), 'typing');
      await probes.b.api.flushPendingSave().catch(() => undefined);
    });
    expect(probes.b.api.isPersistBlocked()).toBe(true);
    // Another tab then writes again; b must keep its memory so the user can export it.
    localStorage.setItem(GEN_KEY, String(storedGen() + 1));
    await notifyOtherTabs();
    expect(markerOf(probes.b.api.getLatestSnapshot())).toBe('b-keep');
    expect(probes.b.status.lastSaveError?.reason).toBe('write-conflict');
  });
});

describe('with Web Locks (granted after a task boundary, as in browsers)', () => {
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const installLocks = (request: (name: string, cb: () => unknown) => Promise<unknown>) =>
    Object.defineProperty(navigator, 'locks', { configurable: true, value: { request } });
  const asyncGrant = (_name: string, cb: () => unknown) =>
    new Promise((res) => setTimeout(() => res(cb()), 30));
  const hideTab = () => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  };

  afterEach(() => {
    delete (navigator as unknown as { locks?: unknown }).locks;
    delete (document as unknown as { visibilityState?: unknown }).visibilityState;
  });

  it('a newer write by this same tab supersedes the queued one: no conflict, and the older payload is not written', async () => {
    installLocks(asyncGrant);
    await mount(['a']);
    const dataWrites: string[] = [];
    const realSetItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if (key === DATA_KEY) dataWrites.push(markerOf(JSON.parse(value) as AppData) ?? '');
      return realSetItem.call(this, key, value);
    });

    await act(async () => {
      probes.a.api.update((d) => withMarker(d, 'older'), 'typing');
      void probes.a.api.flushPendingSave().catch(() => undefined); // e.g. window blur; now waits for the lock
      await wait(5);
      probes.a.api.update((d) => withMarker(d, 'newer'), 'typing');
      hideTab(); // synchronous write of the newer snapshot while the queued job still waits
      await wait(150);
    });

    expect(storedMarker()).toBe('newer');
    expect(dataWrites.indexOf('older')).toBe(-1);
    expect(probes.a.status.lastSaveError).toBeNull();
    expect(probes.a.api.isPersistBlocked()).toBe(false);
  });

  it('a skipped save is in storage: the hide write that superseded it holds every note it carried', async () => {
    installLocks(asyncGrant);
    await mount(['a']);
    const note = (id: string) => ({ id, title: id, body: '', locked: false, createdAt: TS, updatedAt: TS });
    let flushOutcome = 'pending';

    await act(async () => {
      probes.a.api.update((d) => ({ ...d, notes: [...d.notes, note('first')] }) as AppData, 'typing');
      void probes.a.api.flushPendingSave().then(
        () => { flushOutcome = 'resolved'; },
        () => { flushOutcome = 'rejected'; },
      );
      await wait(5);
      probes.a.api.update((d) => ({ ...d, notes: [...d.notes, note('second')] }) as AppData, 'typing');
      hideTab();
      await wait(150);
    });

    expect(flushOutcome).toBe('resolved');
    const ids = (JSON.parse(localStorage.getItem(DATA_KEY) ?? '{}') as { notes?: Array<{ id: string }> }).notes?.map((n) => n.id);
    expect(ids).toEqual(expect.arrayContaining(['first', 'second']));
    expect(probes.a.status.lastSaveError).toBeNull();
  });

  it('another tab\'s write seen by this tab while its save waits for the lock: conflict, never a silent "saved"', async () => {
    installLocks(asyncGrant);
    await mount(['a']);
    const savedAtBefore = probes.a.status.lastSavedAt;
    let flushOutcome = 'pending';

    await act(async () => {
      probes.a.api.update((d) => withMarker(d, 'this-tab'), 'typing');
      void probes.a.api.flushPendingSave().then(
        () => { flushOutcome = 'resolved'; },
        () => { flushOutcome = 'rejected'; },
      );
      await wait(5); // the save now waits for the lock
      // Tab B saves; then this tab is hidden: its synchronous write sees B's generation, refuses, and blocks.
      localStorage.setItem(DATA_KEY, appDataToPersistJson(withMarker(normalizeData(null), 'other-tab')));
      localStorage.setItem(GEN_KEY, String(storedGen() + 1));
      hideTab();
      await wait(150);
    });

    expect(storedMarker()).toBe('other-tab');
    expect(flushOutcome).toBe('rejected');
    expect(probes.a.status.lastSavedAt).toBe(savedAtBefore);
    expect(probes.a.status.lastSaveError?.reason).toBe('write-conflict');
    expect(probes.a.api.isPersistBlocked()).toBe(true);
    expect(markerOf(probes.a.api.getLatestSnapshot())).toBe('this-tab');
  });

  it('a write by another tab while this one waits for the lock is still a conflict', async () => {
    installLocks(asyncGrant);
    await mount(['a']);

    await act(async () => {
      probes.a.api.update((d) => withMarker(d, 'this-tab'), 'typing');
      void probes.a.api.flushPendingSave().catch(() => undefined);
      await wait(5);
      localStorage.setItem(DATA_KEY, appDataToPersistJson(withMarker(normalizeData(null), 'other-tab')));
      localStorage.setItem(GEN_KEY, String(storedGen() + 1));
      await wait(80);
    });

    expect(storedMarker()).toBe('other-tab');
    expect(probes.a.status.lastSaveError?.reason).toBe('write-conflict');
    expect(markerOf(probes.a.api.getLatestSnapshot())).toBe('this-tab');
  });

  it('falls back to the plain compare when the lock is refused', async () => {
    installLocks(async () => {
      throw new Error('SecurityError: locks are not available here');
    });
    await mount(['a']);
    const before = storedGen();
    await act(async () => {
      probes.a.api.update((d) => withMarker(d, 'typed'), 'typing');
      await probes.a.api.flushPendingSave();
    });
    expect(storedMarker()).toBe('typed');
    expect(storedGen()).toBe(before + 1);
    expect(probes.a.status.lastSaveError).toBeNull();
  });
});

describe('without a lock, another tab publishing during this tab\'s write', () => {
  it('does not move the generation backwards, and blocks this tab', async () => {
    await mount(['a']);
    const realSetItem = Storage.prototype.setItem;
    let raced = false;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      realSetItem.call(this, key, value);
      if (key === DATA_KEY && !raced) {
        raced = true;
        realSetItem.call(this, GEN_KEY, '9'); // another tab wrote twice and published 9 meanwhile
      }
    });
    await act(async () => {
      probes.a.api.update((d) => withMarker(d, 'this-tab'), 'typing');
      await probes.a.api.flushPendingSave().catch(() => undefined);
    });
    expect(storedGen()).toBe(9);
    expect(probes.a.status.lastSaveError?.reason).toBe('write-conflict');
    expect(probes.a.api.isPersistBlocked()).toBe(true);
  });
});
