import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const persist = vi.hoisted(() => ({
  saving: false,
  hasPendingSave: false,
  lastSaveError: null as { reason?: string } | null,
  dataLossSuspicion: null as unknown,
}));
const flushPendingSave = vi.hoisted(() => vi.fn(() => Promise.resolve()));

vi.mock('../AppDataContext', () => ({
  useAppDataActions: () => ({ flushPendingSave }),
  usePersistStatus: () => persist,
}));

import { UpdateReadyNotice } from './UpdateReadyNotice';
import { resetServiceWorkerUpdateForTests, watchServiceWorkerUpdates } from '../pwa';

/** A ServiceWorkerContainer stand-in that can fire `controllerchange`. */
function fakeContainer(controlled: boolean) {
  const target = new EventTarget();
  const container = Object.assign(target, { controller: controlled ? {} : null });
  return { container: container as unknown as ServiceWorkerContainer, fire: () => target.dispatchEvent(new Event('controllerchange')) };
}

beforeEach(() => {
  resetServiceWorkerUpdateForTests();
  persist.saving = false;
  persist.hasPendingSave = false;
  persist.lastSaveError = null;
  persist.dataLossSuspicion = null;
  flushPendingSave.mockReset();
  flushPendingSave.mockImplementation(() => Promise.resolve());
});
afterEach(() => {
  cleanup();
  delete (window as unknown as { cadence?: unknown }).cadence;
});

describe('UpdateReadyNotice', () => {
  it('appears when a new service worker takes over a controlled page, and does not reload by itself', () => {
    const reload = vi.fn();
    const sw = fakeContainer(true);
    watchServiceWorkerUpdates(sw.container);
    render(<UpdateReadyNotice reload={reload} />);
    expect(screen.queryByText(/new version of Cadence is ready/i)).toBeNull();
    act(() => {
      sw.fire();
    });
    expect(screen.getByText(/new version of Cadence is ready/i)).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
  });

  it('ignores the first install (no worker controlled the page before)', () => {
    const sw = fakeContainer(false);
    watchServiceWorkerUpdates(sw.container);
    render(<UpdateReadyNotice reload={vi.fn()} />);
    act(() => {
      sw.fire();
    });
    expect(screen.queryByText(/new version/i)).toBeNull();
  });

  it('reloads only when the user chooses Reload, after a flush', async () => {
    const reload = vi.fn();
    const sw = fakeContainer(true);
    watchServiceWorkerUpdates(sw.container);
    sw.fire();
    render(<UpdateReadyNotice reload={reload} />);
    expect(reload).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    });
    // Flushed even though nothing looked pending: the editor may hold typing the status does not show.
    expect(flushPendingSave).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('saves pending changes before reloading', async () => {
    const reload = vi.fn();
    persist.hasPendingSave = true;
    const sw = fakeContainer(true);
    watchServiceWorkerUpdates(sw.container);
    sw.fire();
    render(<UpdateReadyNotice reload={reload} />);
    expect(screen.getByText(/latest changes will be saved first/i)).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    });
    expect(flushPendingSave).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does not reload when the save fails, and says so', async () => {
    const reload = vi.fn();
    persist.hasPendingSave = true;
    flushPendingSave.mockImplementation(() => Promise.reject(new Error('disk full')));
    const sw = fakeContainer(true);
    watchServiceWorkerUpdates(sw.container);
    sw.fire();
    render(<UpdateReadyNotice reload={reload} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    });
    expect(reload).not.toHaveBeenCalled();
    expect(screen.getByText(/could not be saved/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reload anyway' })).toBeTruthy();
  });

  it('never shows in the desktop app', () => {
    (window as unknown as { cadence?: unknown }).cadence = { saveData: () => undefined };
    const sw = fakeContainer(true);
    watchServiceWorkerUpdates(sw.container);
    sw.fire();
    render(<UpdateReadyNotice reload={vi.fn()} />);
    expect(screen.queryByText(/new version/i)).toBeNull();
  });
});
