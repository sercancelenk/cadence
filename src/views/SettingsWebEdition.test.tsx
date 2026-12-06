/**
 * Settings in the web build is a lighter edition: nothing desktop-only is shown as if it worked, the version,
 * privacy, terms and desktop download are reachable, and the user sees where the data lives. The desktop app
 * renders as before.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeData } from '../core/model';
import { STORAGE_PREFIX } from '../lib/appBranding';
import { PRESETS } from '../lib/features';
import { LAST_EXPORT_KEY_PREFIX } from '../lib/storageDurability';

const TS = '2026-06-01T12:00:00.000Z';
const h = vi.hoisted(() => ({ workspace: { current: null as unknown } }));

vi.mock('../components/ui/Toast', () => ({
  useToast: () => ({ showSuccess: vi.fn(), showError: vi.fn(), showWarning: vi.fn(), showInfo: vi.fn() }),
}));
vi.mock('../components/ui/ConfirmProvider', () => ({ useConfirm: () => ({ confirm: vi.fn(async () => true) }) }));
vi.mock('../AccountContext', () => ({ useAccount: () => ({ user: { id: 'u1' } }) }));
vi.mock('../AuthContext', () => ({
  useSession: () => ({ pinEnabled: false, refresh: vi.fn(async () => undefined), lockSession: vi.fn() }),
}));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn(), useLocation: () => ({ hash: '', pathname: '/settings' }) }));
vi.mock('../AppDataContext', () => ({
  useAppData: () => ({
    data: h.workspace.current,
    importWorkspace: vi.fn(),
    syncFromDisk: vi.fn(),
    flushPendingSave: vi.fn(async () => undefined),
    getLatestSnapshot: () => h.workspace.current,
    isWorkspaceUnreadable: () => false,
    reload: vi.fn(),
  }),
}));
vi.mock('../lib/features', async (orig) => ({
  ...(await orig<typeof import('../lib/features')>()),
  useFeatures: () => ({
    features: { ...PRESETS.personal, ai: false, dataExport: true, updateCheck: true },
    managed: false,
    source: { kind: 'default' },
    setPreset: vi.fn(),
  }),
}));
// Every panel except the account one (its sections talk to the session APIs), with the lead and descriptions.
vi.mock('../components/settings/PreferencesShell', () => ({
  PreferencesShell: ({ lead, panels }: { lead: string; panels: { id: string; description?: string; content: ReactNode }[] }) => (
    <div>
      <p data-testid="lead">{lead}</p>
      {panels
        .filter((p) => p.id !== 'account' && p.id !== 'appearance')
        .map((p) => (
          <section key={p.id} data-testid={`panel-${p.id}`}>
            {p.description ? <p data-testid={`desc-${p.id}`}>{p.description}</p> : null}
            {p.content}
          </section>
        ))}
    </div>
  ),
}));
vi.mock('../components/settings/SaveDiagnosticsSection', () => ({ SaveDiagnosticsSection: () => null }));
vi.mock('../components/settings/BackupRetentionSettings', () => ({ BackupRetentionSettings: () => null }));

import { Settings } from './Settings';

const realStorage = Object.getOwnPropertyDescriptor(navigator, 'storage');
const OPEN = ['backups', 'storage', 'version', 'updates', 'app-profile', 'reminders'];

function desktop() {
  window.cadence = {
    saveData: vi.fn(),
    getAppVersion: vi.fn(async () => '2026.12.93'),
    dataListSources: vi.fn(async () => ({ live: null, legacy: null, backups: [], otherUsers: [] })),
    backupMirrorGet: vi.fn(async () => ({ ok: true, prefs: { mirrorDir: null } })),
    backupRetentionGet: vi.fn(async () => ({ ok: false })),
    onSaveError: vi.fn(() => () => undefined),
    cacheStats: vi.fn(async () => ({ ok: false, error: 'n/a' })),
    clearChromiumCache: vi.fn(),
    reminderSyncStatus: vi.fn(async () => null),
    onUpdaterEvent: vi.fn(() => () => undefined),
  } as unknown as typeof window.cadence;
}

beforeEach(() => {
  h.workspace.current = normalizeData({ notes: [{ id: 'n1', title: 'A', body: '', createdAt: TS, updatedAt: TS }] });
  for (const id of OPEN) window.localStorage.setItem(`${STORAGE_PREFIX}:settings:section:${id}`, '1');
  window.cadence = undefined;
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia;
  vi.stubEnv('CADENCE_WEB_VERSION', '2026.12.93');
  Object.defineProperty(navigator, 'storage', {
    configurable: true,
    value: { persisted: async () => true, estimate: async () => ({ usage: 1024 * 1024, quota: 100 * 1024 * 1024 }) },
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  window.cadence = undefined;
  window.localStorage.clear();
  if (realStorage) Object.defineProperty(navigator, 'storage', realStorage);
  else delete (navigator as { storage?: unknown }).storage;
});

describe('Settings on the web', () => {
  it('hides the updater and the "Auto updates" profile chip', () => {
    render(<Settings />);
    expect(screen.queryByText('Auto updates (GitHub Releases)')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Check for updates' })).toBeNull();
    expect(screen.queryByText('Auto updates')).toBeNull();
    expect(screen.getAllByText('AI assistant').length).toBeGreaterThan(0);
  });

  it('uses browser wording instead of file and OS wording', () => {
    render(<Settings />);
    expect(screen.getByTestId('lead').textContent).toMatch(/stored in this browser/);
    expect(screen.getByTestId('lead').textContent).not.toMatch(/workspace file/);
    expect(screen.getByTestId('desc-integrations').textContent).toBe('AI assistant and browser reminders.');
    expect(screen.getByText(/shows a browser notification for that slot/)).toBeTruthy();
    expect(screen.queryByText(/schedules a\s+desktop notification/)).toBeNull();
  });

  it('names the desktop-only features once, with a link to the download section', () => {
    render(<Settings />);
    const note = screen.getByRole('complementary', { name: 'Available in the desktop app' });
    expect(note.textContent).toMatch(/version history.*automatic backups.*app lock.*disk diagnostics/);
    const link = within(note).getByRole('link', { name: 'Get the desktop app' });
    expect(link.getAttribute('href')).toMatch(/\/#download$/);
    expect(screen.queryByText(/only kept in the desktop app/)).toBeNull();
    expect(screen.queryByText(/Disk diagnostics are only available/)).toBeNull();
  });

  it('shows the web app version with privacy and terms links instead of an empty installed release', () => {
    render(<Settings />);
    expect(screen.getByText('Web app version')).toBeTruthy();
    expect(screen.queryByText('Application version')).toBeNull();
    expect(screen.queryByText(/Installed release/)).toBeNull();
    expect(screen.getByText(/Web app version:/).textContent).toMatch(/2026\.12\.93/);
    const privacy = screen.getByRole('link', { name: 'Privacy' });
    expect(privacy.getAttribute('href')).toBe('https://github.com/sercancelenk/cadence/blob/main/PRIVACY.md');
    expect(privacy.getAttribute('target')).toBe('_blank');
    expect(privacy.getAttribute('rel')).toMatch(/noopener/);
    expect(screen.getByRole('link', { name: 'Terms' }).getAttribute('href')).toBe(
      'https://github.com/sercancelenk/cadence/blob/main/TERMS.md',
    );
  });

  it('shows whether the browser protects the data and how much space it uses', async () => {
    render(<Settings />);
    await waitFor(() => expect(screen.getByText('Protected from automatic clean-up:').parentElement!.textContent).toMatch(/yes$/));
    expect(screen.getByText('Browser storage:').parentElement!.textContent).toMatch(/1\.0 MB used of 100\.0 MB available/);
  });

  it('says "not supported" when the browser cannot tell', async () => {
    Object.defineProperty(navigator, 'storage', { configurable: true, value: undefined });
    render(<Settings />);
    await waitFor(() =>
      expect(screen.getByText('Protected from automatic clean-up:').parentElement!.textContent).toMatch(/not supported$/),
    );
  });

  it('shows the last backup, where the data lives, and a quiet notice when there is none', () => {
    render(<Settings />);
    expect(screen.getByText('Last backup:').parentElement!.textContent).toMatch(/never$/);
    expect(screen.getByText(/lives only in this browser\. Clearing this site.s data removes it\./)).toBeTruthy();
    expect(screen.getByRole('status').textContent).toMatch(/No backup yet/);
  });

  it('stays quiet after a recent export, and for an empty workspace', () => {
    window.localStorage.setItem(`${LAST_EXPORT_KEY_PREFIX}u1`, new Date(Date.now() - 2 * 86_400_000).toISOString());
    render(<Settings />);
    expect(screen.getByText('Last backup:').parentElement!.textContent).toMatch(/2 days ago$/);
    expect(screen.queryByText(/No backup yet|more than two weeks old/)).toBeNull();
    cleanup();
    window.localStorage.removeItem(`${LAST_EXPORT_KEY_PREFIX}u1`);
    h.workspace.current = normalizeData(null);
    render(<Settings />);
    expect(screen.queryByText(/No backup yet/)).toBeNull();
  });

  it('suggests a new export when the last one is older than two weeks', () => {
    window.localStorage.setItem(`${LAST_EXPORT_KEY_PREFIX}u1`, new Date(Date.now() - 15 * 86_400_000).toISOString());
    render(<Settings />);
    expect(screen.getByText(/more than two weeks old/)).toBeTruthy();
  });
});

describe('Settings in the desktop app', () => {
  it('keeps the updater, the profile chip, the installed release and the file wording', async () => {
    desktop();
    render(<Settings />);
    expect(screen.getByText('Auto updates (GitHub Releases)')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Check for updates' })).toBeTruthy();
    expect(screen.getAllByText('Auto updates').length).toBeGreaterThan(0);
    expect(screen.getByText('Application version')).toBeTruthy();
    await waitFor(() => expect(screen.getByText(/Installed release/)).toBeTruthy());
    expect(screen.getByTestId('lead').textContent).toMatch(/workspace file/);
    expect(screen.queryByTestId('desc-integrations')).toBeNull();
    expect(screen.getByText(/schedules a\s+desktop notification/)).toBeTruthy();
  });

  it('shows none of the web-only pieces', () => {
    desktop();
    render(<Settings />);
    expect(screen.queryByRole('complementary', { name: 'Available in the desktop app' })).toBeNull();
    expect(screen.queryByText('Web app version')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Privacy' })).toBeNull();
    expect(screen.queryByText('Last backup:')).toBeNull();
    expect(screen.queryByText('Protected from automatic clean-up:')).toBeNull();
  });
});
