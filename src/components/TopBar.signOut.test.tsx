import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

const account = vi.hoisted(() => ({ logout: vi.fn<() => Promise<void>>() }));
const flush = vi.hoisted(() => ({ flushPendingSave: vi.fn<() => Promise<void>>() }));

vi.mock('../AccountContext', () => ({
  useAccount: () => ({ user: { id: 'u1', email: 'a@example.test' }, logout: account.logout }),
}));
const toasts = vi.hoisted(() => ({ showError: vi.fn() }));
vi.mock('./ui/Toast', () => ({ useToast: () => ({ showError: toasts.showError }) }));
vi.mock('../AuthContext', () => ({
  useSession: () => ({ pinEnabled: false, lockSession: () => {} }),
}));
vi.mock('../ThemeContext', () => ({
  useTheme: () => ({ theme: 'light', toggle: () => {} }),
}));
vi.mock('../lib/runtime', async (orig) => ({
  ...(await orig<typeof import('../lib/runtime')>()),
  useMobileWeb: () => false,
}));
vi.mock('../AppDataContext', () => ({
  useAppDataActions: () => ({
    rememberTeam: () => {},
    toggleFavoriteTeam: () => {},
    updateTeam: () => {},
    flushPendingSave: flush.flushPendingSave,
  }),
  usePersistStatus: () => ({ lastSaveError: null, saving: false, hasPendingSave: false }),
  useAppDataSelector: <T,>(select: (d: unknown) => T) =>
    select({ profile: { displayName: 'Me', favoriteTeamIds: [] }, teams: [], people: [] }),
}));

import { TopBar } from './TopBar';

function renderBar() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<TopBar navCollapsed={false} onToggleNav={() => {}} />} />
        <Route path="/login" element={<p>login page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  account.logout.mockReset();
  flush.flushPendingSave.mockReset();
  toasts.showError.mockReset();
});

describe('TopBar sign out', () => {
  it('stays signed in, without an unhandled rejection, when logout fails to save', async () => {
    flush.flushPendingSave.mockRejectedValue(new Error('disk full'));
    account.logout.mockRejectedValue(new Error('disk full'));
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      renderBar();
      fireEvent.click(screen.getByRole('button', { name: /Sign out/ }));
      await waitFor(() => expect(consoleError).toHaveBeenCalled());
      await new Promise((r) => setTimeout(r, 0));
      expect(account.logout).toHaveBeenCalledTimes(1);
      expect(screen.queryByText('login page')).toBeNull();
      expect(toasts.showError).toHaveBeenCalledWith('Not signed out', expect.stringMatching(/still signed in/));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('navigates to login when logout succeeds', async () => {
    flush.flushPendingSave.mockResolvedValue(undefined);
    account.logout.mockResolvedValue(undefined);
    renderBar();
    fireEvent.click(screen.getByRole('button', { name: /Sign out/ }));
    expect(await screen.findByText('login page')).toBeTruthy();
  });
});
