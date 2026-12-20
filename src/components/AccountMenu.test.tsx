import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../hooks/useAppVersion', () => ({ useAppVersion: () => '2026.12.1' }));
const features = vi.hoisted(() => ({ managed: false }));
vi.mock('../lib/features', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/features')>()),
  useFeatures: () => ({ features: {}, managed: features.managed, source: undefined }),
}));
vi.mock('../lib/appProfileLabel', () => ({
  resolveAppProfileLabel: () => ({ label: 'Personal', badgeLabel: 'Personal', managed: features.managed, preset: 'personal' }),
}));

const account = vi.hoisted(() => ({ logout: vi.fn<() => Promise<boolean>>(), running: false }));
const flush = vi.hoisted(() => ({ flushPendingSave: vi.fn<() => Promise<void>>() }));
const session = vi.hoisted(() => ({ pinEnabled: false, lockSession: vi.fn() }));

vi.mock('../AccountContext', () => ({
  useAccount: () => ({ user: { id: 'u1', email: 'a@example.test' }, logout: account.logout }),
  logoutInProgress: () => account.running,
}));
const toasts = vi.hoisted(() => ({ showError: vi.fn() }));
vi.mock('./ui/Toast', () => ({ useToast: () => ({ showError: toasts.showError }) }));
vi.mock('../AuthContext', () => ({
  useSession: () => ({ pinEnabled: session.pinEnabled, lockSession: session.lockSession }),
}));
vi.mock('../AppDataContext', () => ({
  useAppDataActions: () => ({ flushPendingSave: flush.flushPendingSave }),
  useAppDataSelector: <T,>(select: (d: unknown) => T) => select({ profile: { displayName: 'Sam', favoriteTeamIds: [] } }),
}));

import { AccountMenu } from './AccountMenu';

function renderMenu(initialPath = '/') {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <Routes>
        <Route
          path="/"
          element={
            <>
              <AccountMenu />
              <Link to="/elsewhere">go elsewhere</Link>
              <button type="button">outside</button>
            </>
          }
        />
        <Route path="/elsewhere" element={<><AccountMenu /><p>elsewhere page</p></>} />
        <Route path="/settings" element={<><AccountMenu /><p>settings page</p></>} />
        <Route path="/login" element={<p>login page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

const trigger = () => screen.getByRole('button', { name: 'Account menu' });
const openMenu = () => fireEvent.click(trigger());

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  account.logout.mockReset();
  account.running = false;
  flush.flushPendingSave.mockReset();
  toasts.showError.mockReset();
  session.pinEnabled = false;
  session.lockSession.mockReset();
  features.managed = false;
});

describe('AccountMenu', () => {
  it('lists Profile and Sign out, Lock only with a PIN, and leaves Settings to the footer icon', () => {
    renderMenu();
    expect(screen.queryByRole('link', { name: /Profile/ })).toBeNull();
    openMenu();
    expect(screen.getByRole('link', { name: /Profile/ }).getAttribute('href')).toBe('/profile');
    expect(screen.queryByRole('link', { name: /settings/i })).toBeNull();
    expect(screen.getByRole('button', { name: /Sign out/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Lock session/ })).toBeNull();
    expect(screen.getByText('a@example.test')).toBeTruthy();
    cleanup();
    session.pinEnabled = true;
    renderMenu();
    openMenu();
    expect(screen.getByRole('button', { name: /Lock session \(PIN\)/ })).toBeTruthy();
  });

  it('ends with the app profile and version links, divided from the actions, reaching the same Settings anchors', () => {
    renderMenu();
    openMenu();
    const panel = document.querySelector('.account-menu__panel') as HTMLElement;
    const meta = panel.querySelector('.account-menu__meta') as HTMLElement;
    expect(panel.lastElementChild).toBe(meta);
    const profile = within(meta).getByRole('link', { name: 'Personal' });
    expect(profile.getAttribute('href')).toBe('/settings#app-profile');
    expect(profile.getAttribute('title')).toBe('Change app profile in Settings');
    expect(profile.classList.contains('account-menu__meta-profile--managed')).toBe(false);
    const version = within(meta).getByRole('link', { name: /2026/ });
    expect(version.getAttribute('href')).toBe('/settings#version');
    expect(version.getAttribute('title')).toMatch(/2026\.12\.1/);
    // Both are plain links: in the tab order, not removed from it.
    expect(profile.tabIndex).toBe(0);
    expect(version.tabIndex).toBe(0);
  });

  it('marks a managed app profile', () => {
    features.managed = true;
    renderMenu();
    openMenu();
    expect(screen.getByRole('link', { name: 'Personal' }).classList.contains('account-menu__meta-profile--managed')).toBe(true);
  });

  it('closes when the profile or version link is clicked', () => {
    renderMenu();
    openMenu();
    fireEvent.click(screen.getByRole('link', { name: 'Personal' }));
    expect(screen.getByText('settings page')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Sign out/ })).toBeNull();
  });

  it.each([
    ['profile', 'Personal'],
    ['version', /2026/],
  ] as const)('closes on a hash-only jump when already on Settings (%s link)', (_which, name) => {
    // Same pathname, so the route-change effect does not fire; only the link's own close() can.
    renderMenu('/settings');
    openMenu();
    fireEvent.click(screen.getByRole('link', { name }));
    expect(screen.getByText('settings page')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Sign out/ })).toBeNull();
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
  });

  it('locks the session with the same handler and closes', () => {
    session.pinEnabled = true;
    renderMenu();
    openMenu();
    fireEvent.click(screen.getByRole('button', { name: /Lock session/ }));
    expect(session.lockSession).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: /Sign out/ })).toBeNull();
  });

  it('exposes its state on the avatar-only trigger', () => {
    renderMenu();
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
    expect(trigger().getAttribute('title')).toMatch(/Account menu/);
    expect(document.querySelector('.account-menu__name')).toBeNull();
    openMenu();
    expect(trigger().getAttribute('aria-expanded')).toBe('true');
    // Disclosure, not an ARIA menu: the panel holds plain links and buttons.
    expect(trigger().hasAttribute('aria-haspopup')).toBe(false);
    const panel = document.querySelector('.account-menu__panel') as HTMLElement;
    expect(trigger().getAttribute('aria-controls')).toBe(panel.id);
  });

  it('closes on Escape and returns focus to the trigger', () => {
    renderMenu();
    openMenu();
    within(document.querySelector('.account-menu__panel') as HTMLElement).getByRole('link', { name: /Profile/ }).focus();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('button', { name: /Sign out/ })).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it('closes on an outside click and when focus leaves the menu', () => {
    renderMenu();
    openMenu();
    fireEvent.mouseDown(screen.getByRole('button', { name: 'outside' }));
    expect(screen.queryByRole('button', { name: /Sign out/ })).toBeNull();
    openMenu();
    const link = screen.getByRole('link', { name: /Profile/ });
    link.focus();
    fireEvent.blur(link, { relatedTarget: screen.getByRole('button', { name: 'outside' }) });
    expect(screen.queryByRole('button', { name: /Sign out/ })).toBeNull();
  });

  it('closes on a route change', () => {
    renderMenu();
    openMenu();
    fireEvent.click(screen.getByRole('link', { name: 'go elsewhere' }));
    expect(screen.getByText('elsewhere page')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Sign out/ })).toBeNull();
  });
});

describe('AccountMenu sign out', () => {
  it('stays signed in, without an unhandled rejection, when logout fails to save', async () => {
    flush.flushPendingSave.mockRejectedValue(new Error('disk full'));
    account.logout.mockRejectedValue(new Error('disk full'));
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      renderMenu();
      openMenu();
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

  it('a seal failure shows its own words (what to do about the note) in the toast', async () => {
    const { SignOutSealError } = await import('../lib/pendingSaveFlush');
    flush.flushPendingSave.mockResolvedValue(undefined);
    account.logout.mockRejectedValue(new SignOutSealError('A note could not be saved, so you were not signed out.'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    renderMenu();
    openMenu();
    fireEvent.click(screen.getByRole('button', { name: /Sign out/ }));
    await waitFor(() =>
      expect(toasts.showError).toHaveBeenCalledWith('Not signed out', 'A note could not be saved, so you were not signed out.'),
    );
  });

  it('flushes the pending save before logging out, then navigates to login', async () => {
    const order: string[] = [];
    flush.flushPendingSave.mockImplementation(async () => {
      order.push('flush');
    });
    account.logout.mockImplementation(async () => {
      order.push('logout');
      return true;
    });
    renderMenu();
    openMenu();
    fireEvent.click(screen.getByRole('button', { name: /Sign out/ }));
    expect(await screen.findByText('login page')).toBeTruthy();
    expect(order).toEqual(['flush', 'logout']);
  });

  it('stays signed in and does not navigate when sign-out was cancelled (unsaved File mode text)', async () => {
    flush.flushPendingSave.mockResolvedValue(undefined);
    account.logout.mockResolvedValue(false);
    renderMenu();
    openMenu();
    fireEvent.click(screen.getByRole('button', { name: /Sign out/ }));
    await waitFor(() => expect(account.logout).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('login page')).toBeNull();
  });

  it('a second Sign out while a sign-out runs does nothing: no flush, no second logout, no toast', async () => {
    account.running = true;
    renderMenu();
    openMenu();
    fireEvent.click(screen.getByRole('button', { name: /Sign out/ }));
    await new Promise((r) => setTimeout(r, 0));
    expect(flush.flushPendingSave).not.toHaveBeenCalled();
    expect(account.logout).not.toHaveBeenCalled();
    expect(toasts.showError).not.toHaveBeenCalled();
    expect(screen.queryByText('login page')).toBeNull();
    // The menu closed as on any click.
    expect(screen.queryByRole('button', { name: /Sign out/ })).toBeNull();
  });
});
