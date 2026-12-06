import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LAST_EXPORT_KEY_PREFIX,
  formatLastBackup,
  readLastBackupExport,
  readStorageDurability,
  recordBackupExport,
  requestPersistentStorageOnce,
  resetPersistentStorageRequestForTests,
  shouldSuggestBackup,
  useLastBackupExport,
  usePersistentStorageRequest,
} from './storageDurability';

const DAY = 24 * 60 * 60 * 1000;
const realStorage = Object.getOwnPropertyDescriptor(navigator, 'storage');

function setStorage(value: unknown) {
  Object.defineProperty(navigator, 'storage', { configurable: true, value });
}

beforeEach(() => {
  resetPersistentStorageRequestForTests();
  window.localStorage.clear();
  window.cadence = undefined;
});

afterEach(() => {
  cleanup();
  if (realStorage) Object.defineProperty(navigator, 'storage', realStorage);
  else delete (navigator as { storage?: unknown }).storage;
  window.cadence = undefined;
});

describe('requestPersistentStorageOnce', () => {
  it('asks the browser once per session, however often it is called', async () => {
    const persist = vi.fn(async () => true);
    setStorage({ persist });
    await expect(requestPersistentStorageOnce()).resolves.toBe(true);
    await requestPersistentStorageOnce();
    expect(persist).toHaveBeenCalledTimes(1);
  });

  it('tolerates a browser without the API', async () => {
    setStorage(undefined);
    await expect(requestPersistentStorageOnce()).resolves.toBeNull();
  });

  it('never throws when the browser rejects', async () => {
    setStorage({ persist: vi.fn(async () => Promise.reject(new Error('denied'))) });
    await expect(requestPersistentStorageOnce()).resolves.toBeNull();
  });
});

describe('usePersistentStorageRequest', () => {
  it('asks after sign-in on the web, once across re-renders and users', async () => {
    const persist = vi.fn(async () => true);
    setStorage({ persist });
    const { rerender } = renderHook(({ id }: { id: string | null }) => usePersistentStorageRequest(id), {
      initialProps: { id: null as string | null },
    });
    expect(persist).not.toHaveBeenCalled();
    rerender({ id: 'u1' });
    rerender({ id: 'u2' });
    await waitFor(() => expect(persist).toHaveBeenCalledTimes(1));
  });

  it('does nothing in the desktop app', async () => {
    const persist = vi.fn(async () => true);
    setStorage({ persist });
    window.cadence = { saveData: vi.fn() } as unknown as typeof window.cadence;
    renderHook(() => usePersistentStorageRequest('u1'));
    await Promise.resolve();
    expect(persist).not.toHaveBeenCalled();
  });
});

describe('readStorageDurability', () => {
  it('reports protection and usage when the browser supports them', async () => {
    setStorage({ persisted: async () => false, estimate: async () => ({ usage: 2048, quota: 4096 }) });
    await expect(readStorageDurability()).resolves.toEqual({ persisted: false, usage: 2048, quota: 4096 });
  });

  it('reports "unknown" without the API or when it fails', async () => {
    setStorage(undefined);
    await expect(readStorageDurability()).resolves.toEqual({ persisted: null, usage: null, quota: null });
    setStorage({ persisted: async () => Promise.reject(new Error('x')), estimate: async () => Promise.reject(new Error('y')) });
    await expect(readStorageDurability()).resolves.toEqual({ persisted: null, usage: null, quota: null });
  });
});

describe('last backup export stamp', () => {
  it('is written per user and read back', () => {
    const at = Date.parse('2026-12-01T10:00:00.000Z');
    recordBackupExport('u1', at);
    expect(window.localStorage.getItem(`${LAST_EXPORT_KEY_PREFIX}u1`)).toBe('2026-12-01T10:00:00.000Z');
    expect(readLastBackupExport('u1')).toBe(at);
    expect(readLastBackupExport('u2')).toBeNull();
  });

  it('treats a damaged value as never', () => {
    window.localStorage.setItem(`${LAST_EXPORT_KEY_PREFIX}u1`, 'not a date');
    expect(readLastBackupExport('u1')).toBeNull();
  });

  it('updates an open page when a new export is recorded', () => {
    const { result } = renderHook(() => useLastBackupExport('u1'));
    expect(result.current).toBeNull();
    act(() => recordBackupExport('u1', 1_000));
    expect(result.current).toBe(1_000);
  });
});

describe('formatLastBackup', () => {
  const now = Date.parse('2026-12-06T12:00:00.000Z');
  it.each([
    [null, 'never'],
    [now - 1000, 'today'],
    [now - DAY, '1 day ago'],
    [now - 5 * DAY - 1000, '5 days ago'],
  ])('%s -> %s', (at, text) => {
    expect(formatLastBackup(at, now)).toBe(text);
  });
});

describe('shouldSuggestBackup', () => {
  const now = Date.parse('2026-12-06T12:00:00.000Z');
  it('stays quiet for an empty workspace', () => {
    expect(shouldSuggestBackup({ lastExportAt: null, workspaceEmpty: true, now })).toBe(false);
  });
  it('suggests when there has never been an export', () => {
    expect(shouldSuggestBackup({ lastExportAt: null, workspaceEmpty: false, now })).toBe(true);
  });
  it('stays quiet up to 14 days and suggests after', () => {
    expect(shouldSuggestBackup({ lastExportAt: now - 14 * DAY, workspaceEmpty: false, now })).toBe(false);
    expect(shouldSuggestBackup({ lastExportAt: now - 14 * DAY - 1, workspaceEmpty: false, now })).toBe(true);
  });
});
