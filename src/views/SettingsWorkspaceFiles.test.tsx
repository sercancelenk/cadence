/**
 * The page-level file actions of Settings: JSON export, folder export, folder import.
 *  - An unreadable workspace (the in-memory one is an empty scaffold) is never exported.
 *  - A folder import writes everything typed so far before main takes its safety copy.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeData } from '../core/model';
import { STORAGE_PREFIX } from '../lib/appBranding';
import { PersistBlockedError } from '../lib/pendingSaveFlush';

const WORKSPACE = normalizeData(null);

const h = vi.hoisted(() => ({
  toast: { showSuccess: vi.fn(), showError: vi.fn(), showWarning: vi.fn(), showInfo: vi.fn() },
  confirm: vi.fn(async (_o: unknown) => true),
  order: [] as string[],
  flush: vi.fn(async () => undefined),
  prepare: vi.fn(async () => undefined),
  sync: vi.fn(async () => undefined),
  unreadable: { current: false },
  snapshot: { current: null as unknown },
  importWorkspace: vi.fn(async (_w: unknown) => ({ ok: true })),
}));

vi.mock('../components/ui/Toast', () => ({ useToast: () => h.toast }));
vi.mock('../components/ui/ConfirmProvider', () => ({ useConfirm: () => ({ confirm: h.confirm }) }));
vi.mock('../AccountContext', () => ({ useAccount: () => ({ user: { id: 'u1' } }) }));
vi.mock('../AuthContext', () => ({
  useSession: () => ({ pinEnabled: false, refresh: vi.fn(), lockSession: vi.fn() }),
}));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn(), useLocation: () => ({ hash: '', pathname: '/settings' }) }));
vi.mock('../AppDataContext', () => ({
  useAppData: () => ({
    data: WORKSPACE,
    importWorkspace: h.importWorkspace,
    syncFromDisk: h.sync,
    flushPendingSave: h.flush,
    getLatestSnapshot: () => (h.snapshot.current ?? WORKSPACE) as typeof WORKSPACE,
    isWorkspaceUnreadable: () => h.unreadable.current,
    reload: vi.fn(),
  }),
}));
vi.mock('../lib/syncApplyGuard', () => ({ prepareForRemoteApply: h.prepare }));
vi.mock('../lib/features', async (orig) => ({
  ...(await orig<typeof import('../lib/features')>()),
  useFeatures: () => ({ features: { dataExport: true, ai: false }, managed: false, source: 'default', setPreset: vi.fn() }),
}));
vi.mock('../components/settings/PreferencesShell', () => ({
  PreferencesShell: ({ panels }: { panels: { id: string; content: ReactNode }[] }) => (
    <div>{panels.find((p) => p.id === 'data')?.content}</div>
  ),
}));
vi.mock('../components/settings/SaveDiagnosticsSection', () => ({ SaveDiagnosticsSection: () => null }));
vi.mock('../components/settings/BackupRetentionSettings', () => ({ BackupRetentionSettings: () => null }));

import { Settings } from './Settings';

type Cad = Record<string, ReturnType<typeof vi.fn>>;
let cad: Cad;

beforeEach(() => {
  Object.values(h.toast).forEach((f) => f.mockClear());
  h.order.length = 0;
  h.unreadable.current = false;
  h.snapshot.current = null;
  h.importWorkspace.mockClear();
  h.sync.mockReset();
  h.sync.mockImplementation(async () => undefined);
  h.flush.mockReset();
  h.flush.mockImplementation(async () => {
    h.order.push('flush');
  });
  h.prepare.mockClear();
  h.confirm.mockResolvedValue(true);
  cad = {
    saveData: vi.fn(),
    exportDataBundle: vi.fn(async () => ({ ok: true, path: '/x/folder' })),
    importDataBundle: vi.fn(async () => {
      h.order.push('import');
      return { ok: false, error: 'stop here' };
    }),
    backupArchiveOpen: vi.fn(),
    dataListSources: vi.fn(async () => ({ live: null, legacy: null, backups: [], otherUsers: [] })),
    backupMirrorGet: vi.fn(async () => ({ ok: true, prefs: { mirrorDir: null } })),
    backupRetentionGet: vi.fn(async () => ({ ok: false })),
    onSaveError: vi.fn(() => () => undefined),
  };
  window.cadence = cad as unknown as typeof window.cadence;
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  cleanup();
  window.cadence = undefined;
  window.localStorage.clear();
});

async function openAdvanced() {
  window.localStorage.setItem(`${STORAGE_PREFIX}:settings:section:backups`, '1');
  render(<Settings />);
  fireEvent.click(await screen.findByText('Advanced'));
}

describe('Settings file actions when the workspace could not be opened', () => {
  it.each(['Export as a folder', 'Export JSON'])('%s is refused with the explanation and writes nothing', async (label) => {
    h.unreadable.current = true;
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    await openAdvanced();
    fireEvent.click(screen.getByRole('button', { name: label }));
    await waitFor(() =>
      expect(h.toast.showError).toHaveBeenCalledWith(
        'Nothing was exported',
        expect.stringMatching(/could not be opened.*not changed.*Backup & recovery/s),
      ),
    );
    expect(cad.exportDataBundle).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    click.mockRestore();
  });

  it('still exports a workspace that opened', async () => {
    await openAdvanced();
    fireEvent.click(screen.getByRole('button', { name: 'Export as a folder' }));
    await waitFor(() => expect(cad.exportDataBundle).toHaveBeenCalledTimes(1));
    expect(h.toast.showSuccess).toHaveBeenCalled();
  });
});

describe('Settings folder import', () => {
  it('writes what was typed before main takes its safety copy', async () => {
    await openAdvanced();
    fireEvent.click(screen.getByRole('button', { name: 'Import a backup folder' }));
    await waitFor(() => expect(cad.importDataBundle).toHaveBeenCalledTimes(1));
    expect(h.order).toEqual(['flush', 'import']);
    expect(h.prepare).toHaveBeenCalled();
  });

  it('imports over a workspace that is blocked, because replacing it is how the block is cleared', async () => {
    h.flush.mockRejectedValueOnce(new PersistBlockedError());
    await openAdvanced();
    fireEvent.click(screen.getByRole('button', { name: 'Import a backup folder' }));
    await waitFor(() => expect(cad.importDataBundle).toHaveBeenCalledTimes(1));
  });

  it('does not import when the pending edits could not be saved', async () => {
    h.flush.mockRejectedValueOnce(new Error('disk full'));
    await openAdvanced();
    fireEvent.click(screen.getByRole('button', { name: 'Import a backup folder' }));
    await waitFor(() =>
      expect(h.toast.showError).toHaveBeenCalledWith('Import failed', expect.stringMatching(/nothing was imported/)),
    );
    expect(cad.importDataBundle).not.toHaveBeenCalled();
  });
});

describe('Settings folder import followed by a refresh that cannot open the result', () => {
  const WITH_KEY = { ...WORKSPACE, aiSettings: { provider: 'openai', apiKey: 'sk-local-secret' } } as unknown as typeof WORKSPACE;
  const WITHOUT_KEY = { ...WORKSPACE, aiSettings: { provider: 'openai', apiKey: '' } } as unknown as typeof WORKSPACE;

  it('puts the AI keys back through importWorkspace when the refresh opened the imported data', async () => {
    h.snapshot.current = WITH_KEY;
    h.sync.mockImplementation(async () => {
      h.snapshot.current = WITHOUT_KEY;
    });
    cad.importDataBundle!.mockResolvedValue({ ok: true });
    await openAdvanced();
    fireEvent.click(screen.getByRole('button', { name: 'Import a backup folder' }));
    await waitFor(() => expect(h.importWorkspace).toHaveBeenCalledTimes(1));
  });

  it('does not commit the empty scaffold over the imported data, and says so', async () => {
    h.snapshot.current = WITH_KEY;
    h.sync.mockImplementation(async () => {
      h.snapshot.current = WITHOUT_KEY;
      h.unreadable.current = true;
    });
    cad.importDataBundle!.mockResolvedValue({ ok: true });
    await openAdvanced();
    fireEvent.click(screen.getByRole('button', { name: 'Import a backup folder' }));
    await waitFor(() =>
      expect(h.toast.showWarning).toHaveBeenCalledWith(
        'Backup imported, but not opened',
        expect.stringMatching(/saved on this device.*not put back.*Backup & recovery/s),
      ),
    );
    expect(h.importWorkspace).not.toHaveBeenCalled();
    expect(h.toast.showSuccess).not.toHaveBeenCalled();
  });
});
