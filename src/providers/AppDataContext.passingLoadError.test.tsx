/**
 * A workspace that fails to open once (a busy disk, a key that is not there yet) and opens again a moment later.
 *
 * What is on screen meanwhile is an empty scaffold. The main process cannot tell it from a real edit: the file is
 * readable again, the generation matches, and one new note is enough to pass its empty-overwrite rule. So nothing
 * the user can press may let that scaffold be saved. The fake bridge keeps a disk and applies the REAL rule.
 */
import { createRequire } from 'node:module';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyData, type AppData } from '../core/model';

vi.mock('./AccountContext', () => {
  const account = { user: { id: 'user-1' } };
  return { useAccount: () => account };
});

import { AppDataProvider, useAppData } from './AppDataContext';

const { isCatastrophicEmptyOverwrite } = createRequire(import.meta.url)(
  '../../electron/persistence/dataIntegrity.cjs',
) as { isCatastrophicEmptyOverwrite: (a: unknown, b: unknown) => boolean };

type Api = ReturnType<typeof useAppData>;
let api: Api;
function Probe() {
  api = useAppData();
  return null;
}

const TS = '2026-01-01T00:00:00.000Z';
const withNotes = (n: number) =>
  ({
    ...emptyData(),
    notes: Array.from({ length: n }, (_, i) => ({
      id: `n${i}`, title: `n${i}`, body: 'text', locked: false, createdAt: TS, updatedAt: TS,
    })),
  }) as unknown as AppData;
const SHAPE_KEY = 'cadence-last-shape-user-1';

let disk: AppData;
/** Load failures still to come, oldest first. */
let failures: string[];

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

beforeEach(() => {
  localStorage.clear();
  disk = withNotes(200);
  failures = [];
  let generation = 5;
  const write = (payload: AppData, _uid?: string, gen?: number) => {
    if (typeof gen === 'number' && gen !== generation) return { ok: false, reason: 'write-conflict', writeGeneration: generation };
    if (isCatastrophicEmptyOverwrite(disk, payload)) {
      return { ok: false, reason: 'suspicious-empty-overwrite', writeGeneration: generation };
    }
    disk = clone(payload);
    generation += 1;
    return { ok: true, writeGeneration: generation };
  };
  (window as unknown as { cadence: unknown }).cadence = {
    loadDataResult: vi.fn(async () => {
      const reason = failures.shift();
      return reason
        ? { ok: false, reason, writeGeneration: generation }
        : { ok: true, data: clone(disk), writeGeneration: generation };
    }),
    saveData: vi.fn(async (...args: Parameters<typeof write>) => write(...args)),
    flushPendingSaveSync: vi.fn(write),
  };
});
afterEach(() => {
  cleanup();
  delete (window as unknown as { cadence?: unknown }).cadence;
});

async function start() {
  const view = render(
    <AppDataProvider>
      <Probe />
    </AppDataProvider>,
  );
  await waitFor(() => expect(api.ready).toBe(true));
  return view;
}

/** One healthy session first, so that this device remembers how much the workspace held. */
async function startAfterAHealthySession() {
  const first = await start();
  act(() => { api.addNote(); });
  await act(async () => { await api.flushPendingSave(); });
  expect(disk.notes).toHaveLength(201);
  expect(localStorage.getItem(SHAPE_KEY)).toContain('201');
  first.unmount();
}

async function typeANoteAndSave() {
  act(() => { api.addNote(); });
  await act(async () => { await api.flushPendingSave().catch(() => undefined); });
}

describe('a load that fails once', () => {
  // The last two: a failure with no reason of its own, and one nobody has thought of yet.
  it.each(['io', 'bad-key', 'no-key', 'parse', 'missing', 'load-failed', 'a-reason-from-the-future'])('%s: dismissing and typing never reaches the healthy file', async (reason) => {
    await startAfterAHealthySession();
    failures = [reason];
    await start();
    // Nothing was read, so there is no smaller workspace to report or to accept.
    expect(api.dataLossSuspicion).toBeNull();
    expect(api.lastSaveError).toMatchObject({ reason, unreadable: true });

    act(() => { api.dismissDataLossSuspicion(); });
    act(() => { api.clearSaveError(); });
    await typeANoteAndSave();

    expect(disk.notes).toHaveLength(201);
    expect(api.isPersistBlocked()).toBe(true);
    expect(localStorage.getItem(SHAPE_KEY)).toContain('201');
  });

  it('reading again brings the workspace back, and saving works', async () => {
    await startAfterAHealthySession();
    failures = ['io'];
    await start();
    expect(api.data!.notes).toHaveLength(0);

    await act(async () => { await api.reload(); });
    expect(api.data!.notes).toHaveLength(201);
    expect(api.lastSaveError).toBeNull();
    expect(api.dataLossSuspicion).toBeNull();
    await typeANoteAndSave();
    expect(disk.notes).toHaveLength(202);
  });

  it('reading again in vain keeps the message and the block', async () => {
    failures = Array.from({ length: 20 }, () => 'io'); // every read, the one for the write generation included
    await start();
    await act(async () => { await api.reload(); });
    expect(api.lastSaveError).toMatchObject({ reason: 'io', unreadable: true });
    await typeANoteAndSave();
    expect(disk.notes).toHaveLength(200);
  });

  it('reading again finds a much smaller workspace: that is reported and not saved over, as at any start', async () => {
    await startAfterAHealthySession();
    disk = withNotes(3);
    failures = ['io'];
    await start();
    await act(async () => { await api.reload(); });
    expect(api.dataLossSuspicion).toMatchObject({ current: { notes: 3 }, previous: { notes: 201 } });
    expect(api.isPersistBlocked()).toBe(true);
    expect(localStorage.getItem(SHAPE_KEY)).toContain('201');
  });

  it('an import that fails leaves the message, so the user is not left with an empty app and no word', async () => {
    failures = Array.from({ length: 20 }, () => 'io');
    (window as unknown as { cadence: Record<string, unknown> }).cadence.importWorkspace = vi.fn(async () => ({ ok: false, error: 'full' }));
    await start();
    await act(async () => { await api.importWorkspace(withNotes(1)); });
    expect(api.lastSaveError).toMatchObject({ reason: 'io', unreadable: true });
    expect(api.isPersistBlocked()).toBe(true);
  });

  it('a restored smaller snapshot is what the user chose: no report', async () => {
    await startAfterAHealthySession();
    failures = ['io'];
    await start();
    disk = withNotes(3);
    await act(async () => { await api.reload({ afterExternalReplace: true }); });
    expect(api.dataLossSuspicion).toBeNull();
    expect(api.isPersistBlocked()).toBe(false);
  });
});

it('a brand-new user has no file, which is not a failure: the first note is saved', async () => {
  const cadence = (window as unknown as { cadence: Record<string, unknown> }).cadence;
  let saved: AppData | null = null;
  cadence.loadDataResult = vi.fn(async () => ({ ok: true, data: saved, writeGeneration: 0 }));
  cadence.saveData = vi.fn(async (payload: AppData) => { saved = clone(payload); return { ok: true, writeGeneration: 1 }; });
  await start();
  expect(api.isPersistBlocked()).toBe(false);
  expect(api.lastSaveError).toBeNull();
  await typeANoteAndSave();
  expect(saved!.notes).toHaveLength(1);
});

it('a workspace that opened and is much smaller can still be accepted, and is then saved', async () => {
  await startAfterAHealthySession();
  disk = withNotes(3);
  await start();
  expect(api.dataLossSuspicion).not.toBeNull();
  expect(api.isPersistBlocked()).toBe(true);
  act(() => { api.dismissDataLossSuspicion(); });
  expect(api.isPersistBlocked()).toBe(false);
  await typeANoteAndSave();
  expect(disk.notes).toHaveLength(4);
});
