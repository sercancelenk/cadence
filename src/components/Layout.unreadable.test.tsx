/** What the shell says when the workspace did not open: read it again, never "dismiss" down to an empty app. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  reload: vi.fn(() => Promise.resolve()),
  persist: { lastSaveError: null as unknown, dataLossSuspicion: null, clearSaveError: vi.fn() },
}));
vi.mock('../AccountContext', () => ({ useAccount: () => ({ user: { id: 'u1' } }) }));
vi.mock('../AppDataContext', () => ({
  useAppDataActions: () => ({ flushPendingSave: () => Promise.resolve(), reload: h.reload }),
  usePersistStatus: () => h.persist,
}));
vi.mock('./TopBar', () => ({ TopBar: () => null }));
vi.mock('./AppSidebar', () => ({ AppSidebar: () => null }));
vi.mock('./MobileTabBar', () => ({ MobileTabBar: () => null }));
vi.mock('./BackToTopFab', () => ({ BackToTopFab: () => null }));

import { Layout } from './Layout';

const mount = () =>
  render(
    <MemoryRouter initialEntries={['/x']}>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/x" element={null} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );

beforeEach(() => {
  h.reload.mockClear();
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {},
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the save message', () => {
  it('a workspace that did not open: says so, reads again on request, and cannot be closed', () => {
    h.persist.lastSaveError = { reason: 'io', error: 'EIO', at: 1, unreadable: true };
    mount();
    expect(screen.getByText('Your workspace could not be opened.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(h.reload).toHaveBeenCalledTimes(1);
    // Without "replaced" options: a workspace that is really smaller is still reported.
    expect(h.reload).toHaveBeenCalledWith();
  });

  it('reads once at a time, and can be asked again afterwards', async () => {
    let finish!: () => void;
    h.reload.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    h.persist.lastSaveError = { reason: 'io', error: 'EIO', at: 1, unreadable: true };
    mount();
    const button = screen.getByRole('button', { name: 'Try again' }) as HTMLButtonElement;
    fireEvent.click(button);
    fireEvent.click(button);
    expect(h.reload).toHaveBeenCalledTimes(1);
    finish();
    await waitFor(() => expect(button.disabled).toBe(false));
    fireEvent.click(button);
    expect(h.reload).toHaveBeenCalledTimes(2);
  });

  it('a file of a newer version keeps its own message: reading it again cannot help', () => {
    h.persist.lastSaveError = { reason: 'unsupported-version', error: 'Update Cadence.', at: 1, unreadable: true };
    mount();
    expect(screen.getByText(/Update Cadence\./)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('a failed save is unchanged', () => {
    h.persist.lastSaveError = { reason: 'io', error: 'disk full', at: 1 };
    mount();
    expect(screen.getByText('Autosave failed.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeTruthy();
  });
});
