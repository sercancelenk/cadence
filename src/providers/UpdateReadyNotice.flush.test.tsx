/**
 * The update notice's Reload against the real browser AppDataProvider: typing still held by the editor's
 * debounce (a before-flush hook, invisible to `hasPendingSave`) is in storage before the page reloads.
 */

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appDataToPersistJson, normalizeData, type AppData } from '../core/model';
import { STORAGE_PREFIX } from '../lib/appBranding';
import { registerBeforeFlushHook } from '../lib/pendingSaveFlush';
import { resetServiceWorkerUpdateForTests, watchServiceWorkerUpdates } from '../pwa';

vi.mock('./AccountContext', () => ({
  useAccount: () => ({ user: { id: 'user-1' } }),
}));

import { AppDataProvider, useAppData } from './AppDataContext';
import { UpdateReadyNotice } from '../components/UpdateReadyNotice';

const DATA_KEY = `${STORAGE_PREFIX}-data-user-1`;
const TS = '2026-01-01T00:00:00.000Z';

let api: ReturnType<typeof useAppData>;
function Probe() {
  api = useAppData();
  return null;
}

const storedNoteIds = () =>
  ((JSON.parse(localStorage.getItem(DATA_KEY) ?? '{}') as { notes?: Array<{ id: string }> }).notes ?? []).map((n) => n.id);

beforeEach(() => {
  delete (window as unknown as { cadence?: unknown }).cadence;
  localStorage.clear();
  localStorage.setItem(DATA_KEY, appDataToPersistJson(normalizeData(null)));
  resetServiceWorkerUpdateForTests();
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('UpdateReadyNotice Reload with typing held by the editor', () => {
  it('writes the held keystrokes to storage before it reloads', async () => {
    const storedAtReload: string[][] = [];
    const reload = vi.fn(() => {
      storedAtReload.push(storedNoteIds());
    });
    const sw = new EventTarget();
    watchServiceWorkerUpdates(Object.assign(sw, { controller: {} }) as unknown as ServiceWorkerContainer);
    render(
      <AppDataProvider>
        <Probe />
        <UpdateReadyNotice reload={reload} />
      </AppDataProvider>,
    );
    await waitFor(() => expect(api.ready).toBe(true));

    // The editor's debounce: the typed note reaches AppData only when a flush drains the hook.
    const unregister = registerBeforeFlushHook(async () => {
      await new Promise((r) => setTimeout(r, 30));
      api.update(
        (d: AppData) =>
          ({ ...d, notes: [...d.notes, { id: 'typed', title: 'typed', body: 'last keys', locked: false, createdAt: TS, updatedAt: TS }] }) as AppData,
        'typing',
      );
    }, 'editor');
    try {
      act(() => {
        sw.dispatchEvent(new Event('controllerchange'));
      });
      expect(storedNoteIds()).not.toContain('typed');
      fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
      await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
      expect(storedAtReload[0]).toContain('typed');
    } finally {
      unregister();
    }
  });
});
