import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../hooks/useAppVersion', () => ({ useAppVersion: () => '2026.12.1' }));
vi.mock('../lib/features', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/features')>()),
  useFeatures: () => ({ features: {}, managed: false, source: undefined }),
}));
vi.mock('../lib/appProfileLabel', () => ({
  resolveAppProfileLabel: () => ({ label: 'Personal', badgeLabel: 'Personal', managed: false, preset: 'personal' }),
}));

const theme = vi.hoisted(() => ({ value: 'light' as 'light' | 'dark', toggle: vi.fn() }));
const persist = vi.hoisted(() => ({ lastSaveError: null as { reason?: string; error?: string } | null, saving: false, hasPendingSave: false }));
vi.mock('../ThemeContext', () => ({ useTheme: () => ({ theme: theme.value, toggle: theme.toggle }) }));
vi.mock('../AppDataContext', () => ({
  usePersistStatus: () => persist,
  useAppDataActions: () => ({ flushPendingSave: () => Promise.resolve() }),
  useAppDataSelector: <T,>(select: (d: unknown) => T) => select({ profile: { displayName: 'Sam', favoriteTeamIds: [] } }),
}));
vi.mock('../AccountContext', () => ({ useAccount: () => ({ user: { id: 'u1', email: 'a@example.test' }, logout: vi.fn() }) }));
vi.mock('../AuthContext', () => ({ useSession: () => ({ pinEnabled: true, lockSession: vi.fn() }) }));
vi.mock('./ui/Toast', () => ({ useToast: () => ({ showError: vi.fn() }) }));

import { AppSidebarFooter } from './AppSidebarFooter';

afterEach(() => {
  cleanup();
  theme.value = 'light';
  theme.toggle.mockReset();
  persist.lastSaveError = null;
  persist.saving = false;
  persist.hasPendingSave = false;
});

function mount(path: string, collapsed = false) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppSidebarFooter collapsed={collapsed} />
    </MemoryRouter>,
  );
}

describe('AppSidebarFooter account row', () => {
  it('offers Archive and Settings as icon links with a name and a tooltip; Profile lives in the account menu', () => {
    mount('/todos');
    const row = document.querySelector('.app-sidebar__foot-links') as HTMLElement;
    const links = within(row).getAllByRole('link');
    expect(links.map((a) => a.getAttribute('aria-label'))).toEqual(['Archive', 'Settings']);
    expect(links.map((a) => a.getAttribute('title'))).toEqual(['Archive', 'Settings']);
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/archive', '/settings']);
    for (const a of links) expect(a.textContent).toBe('');
    expect(screen.queryByRole('link', { name: 'Profile' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Account menu' }));
    expect(screen.getByRole('link', { name: /Profile/ })).toBeTruthy();
  });

  it('marks the open account page', () => {
    mount('/archive');
    expect(screen.getByRole('link', { name: 'Archive' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: 'Settings' }).getAttribute('aria-current')).toBeNull();
  });

  it('no longer renders the profile label or the version in the footer; they live in the account menu', () => {
    mount('/todos');
    const foot = document.querySelector('.app-sidebar__foot') as HTMLElement;
    expect(foot.querySelector('.app-sidebar__foot-profile, .app-sidebar__foot-version, .app-sidebar__foot-row')).toBeNull();
    expect(within(foot).queryByText('Personal')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Account menu' }));
    expect(within(foot).getByText('Personal')).toBeTruthy();
  });

  it('puts the avatar-only account button first in the icon row, with the name in its tooltip', () => {
    mount('/todos');
    const row = document.querySelector('.app-sidebar__foot-links')!;
    const trigger = screen.getByRole('button', { name: 'Account menu' });
    expect(row.firstElementChild?.contains(trigger)).toBe(true);
    expect(trigger.getAttribute('title')).toBe('Account menu · Sam');
    expect(trigger.textContent).not.toContain('Sam');
  });

  it('switches the theme, naming the theme it switches to', () => {
    mount('/todos');
    fireEvent.click(screen.getByRole('button', { name: 'Switch to dark theme' }));
    expect(theme.toggle).toHaveBeenCalledTimes(1);
    cleanup();
    theme.value = 'dark';
    mount('/todos');
    expect(screen.getByRole('button', { name: 'Switch to light theme' }).getAttribute('title')).toBe('Switch to light theme');
  });

  it('is a single toolbar row with the save status as its last, right-most item', () => {
    mount('/todos');
    const foot = document.querySelector('.app-sidebar__foot') as HTMLElement;
    expect(foot.children).toHaveLength(1);
    const row = foot.firstElementChild as HTMLElement;
    expect(row.classList.contains('app-sidebar__foot-links')).toBe(true);
    expect(within(row).getAllByRole('status')).toHaveLength(1);
    expect(row.lastElementChild?.classList.contains('app-sidebar__foot-status')).toBe(true);
    expect(row.lastElementChild?.querySelector('[role="status"]')).toBeTruthy();
  });

  it('shows the save status, and the failure state, in the footer', () => {
    mount('/todos');
    expect(screen.getByRole('status').getAttribute('data-state')).toBe('saved');
    cleanup();
    persist.lastSaveError = { reason: 'disk', error: 'full' };
    mount('/todos');
    expect(screen.getByRole('status').getAttribute('data-state')).toBe('error');
  });
});

describe('AppSidebarFooter rail', () => {
  it('stacks account, save status, theme, Archive and Settings, each with a name and a tooltip', () => {
    mount('/todos', true);
    const foot = document.querySelector('.app-sidebar__foot') as HTMLElement;
    const controls = [...foot.querySelectorAll<HTMLElement>('button, a')];
    expect(controls.map((c) => c.getAttribute('aria-label'))).toEqual(['Account menu', 'Switch to dark theme', 'Archive', 'Settings']);
    for (const c of controls) expect(c.getAttribute('title')).toBeTruthy();
    expect(within(foot).getByRole('status')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Settings' }).getAttribute('title')).toMatch(/^Settings · .+ · .+/);
    expect(document.querySelector('.app-sidebar__foot-version')).toBeNull();
    expect(document.querySelector('.account-menu__name')).toBeNull();
  });

  it('keeps the save failure visible on the rail', () => {
    persist.lastSaveError = { reason: 'disk', error: 'full' };
    mount('/todos', true);
    const status = screen.getAllByRole('status');
    expect(status).toHaveLength(1);
    expect(status[0].getAttribute('data-state')).toBe('error');
  });
});
