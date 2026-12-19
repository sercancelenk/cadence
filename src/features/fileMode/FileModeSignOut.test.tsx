import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExternalFileDoc } from '../../vite-env';

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => ({ showSuccess: vi.fn(), showError: vi.fn(), showInfo: vi.fn(), showWarning: vi.fn() }),
}));

import { registerFlushPendingSave, unregisterFlushPendingSave } from '../../lib/pendingSaveFlush';
import { AccountProvider, useAccount } from '../../providers/AccountContext';
import { FileModeQuitGuard } from './FileModeQuitGuard';
import {
  __resetFileSessionsForTests,
  getFileSession,
  loadFileSession,
  reloadFileSessionFromDisk,
  setFileSessionText,
  signOutInProgress,
} from './fileSessions';

/**
 * The real sign-out (AccountContext.logout) with File mode's guard: what the user let go is dropped only
 * after the account is signed out; a sign-out that fails later leaves everything as it was.
 */

function doc(id: string, over: Partial<ExternalFileDoc> = {}): ExternalFileDoc {
  return { id, name: `${id}.md`, dirLabel: 'Docs', text: 'base', eol: 'lf', bom: false, encoding: 'utf8', readOnly: false, hash: `h-${id}`, ...over };
}

const order: string[] = [];
const cadence = {
  accountSession: vi.fn(async () => ({ user: { id: 'u1', email: 'ok@cadence.app' } })),
  accountLogout: vi.fn(async () => ({ ok: true })),
  accountHasLegacyData: vi.fn(async () => ({ has: false })),
  openExternalFile: vi.fn(async ({ id }: { id: string }) => ({ ok: true, file: doc(id) })),
  saveExternalFile: vi.fn(),
  closeExternalFile: vi.fn(async ({ id }: { id: string }) => {
    order.push(`close ${id}`);
    return { ok: true };
  }),
  externalFileConflictChoice: vi.fn(),
  externalFileQuitAnswer: vi.fn(),
  onExternalFileQuitCheck: vi.fn(() => () => {}),
  onExternalFileQuitCancelled: vi.fn(() => () => {}),
};

let outcome: { value?: boolean; error?: unknown } | null = null;
function SignOut() {
  const a = useAccount();
  return (
    <>
      <div data-testid="user">{a.user ? a.user.email : ''}</div>
      <button
        type="button"
        onClick={() => {
          outcome = null;
          a.logout().then(
            (value) => {
              outcome = { value };
            },
            (error: unknown) => {
              outcome = { error };
            },
          );
        }}
      >
        Sign out
      </button>
    </>
  );
}

async function renderSignedIn() {
  render(
    <AccountProvider>
      <FileModeQuitGuard />
      <SignOut />
    </AccountProvider>,
  );
  await waitFor(() => expect(screen.getByTestId('user').textContent).toBe('ok@cadence.app'));
}

async function dirty(id: string) {
  await loadFileSession(id);
  setFileSessionText(id, 'edited');
}

async function kept(id: string) {
  await loadFileSession(id);
  setFileSessionText(id, 'mine');
  cadence.externalFileConflictChoice.mockResolvedValueOnce({ ok: true, file: doc(id, { text: 'disk' }), recoveredBackupId: 'b1' });
  await reloadFileSessionFromDisk(id);
}

beforeEach(() => {
  __resetFileSessionsForTests('u1');
  order.length = 0;
  outcome = null;
  cadence.accountLogout.mockReset().mockImplementation(async () => {
    order.push('logout');
    return { ok: true };
  });
  cadence.closeExternalFile.mockClear();
  (window as unknown as { cadence: typeof cadence }).cadence = cadence;
});
afterEach(() => {
  cleanup();
  unregisterFlushPendingSave();
  delete (window as unknown as { cadence?: unknown }).cadence;
});

describe('sign-out and File mode', () => {
  it('"Don’t save", then the notes flush throws: still signed in, the text is there, main closed nothing', async () => {
    await dirty('a');
    registerFlushPendingSave(async () => {
      throw new Error('disk full');
    });
    await renderSignedIn();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Don’t save' }));
    await waitFor(() => expect(outcome?.error).toBeInstanceOf(Error));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(screen.getByTestId('user').textContent).toBe('ok@cadence.app');
    expect(getFileSession('a')?.text).toBe('edited');
    expect(cadence.closeExternalFile).not.toHaveBeenCalled();
    expect(signOutInProgress()).toBe(false);
    // The next sign-out asks again.
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByText('Save changes before signing out?')).toBeTruthy();
  });

  it('"Delete it and sign out", then the account logout throws: the kept copy and the session stay', async () => {
    await kept('k');
    cadence.accountLogout.mockRejectedValueOnce(new Error('ipc down'));
    await renderSignedIn();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete it and sign out' }));
    await waitFor(() => expect(outcome?.error).toBeInstanceOf(Error));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(screen.getByTestId('user').textContent).toBe('ok@cadence.app');
    expect(getFileSession('k')?.recoveredBackupId).toBe('b1');
    expect(getFileSession('k')?.text).toBe('disk');
    expect(cadence.closeExternalFile).not.toHaveBeenCalled();
    expect(signOutInProgress()).toBe(false);
  });

  it('a sign-out that succeeds ends the sessions only after the account logout resolved', async () => {
    await dirty('a');
    await kept('k');
    let sessionsAtLogout: string[] = [];
    let quietAtLogout = false;
    cadence.accountLogout.mockImplementationOnce(async () => {
      sessionsAtLogout = ['a', 'k'].filter((id) => getFileSession(id) !== undefined);
      // File pages stay quiet while the sign-out runs.
      quietAtLogout = signOutInProgress();
      order.push('logout');
      return { ok: true };
    });
    await renderSignedIn();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Don’t save' }));
    // Only the kept copy is counted here, not the unsaved text just answered for.
    expect(await screen.findByText(/disk version of a file opened from Finder is in Backups/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Delete it and sign out' }));
    await waitFor(() => expect(outcome?.value).toBe(true));
    await waitFor(() => expect(order).toHaveLength(3));
    expect(sessionsAtLogout).toEqual(['a', 'k']);
    expect(quietAtLogout).toBe(true);
    expect(order[0]).toBe('logout');
    expect(order.slice(1).sort()).toEqual(['close a', 'close k']);
    expect(getFileSession('a')).toBeUndefined();
    expect(getFileSession('k')).toBeUndefined();
    expect(screen.getByTestId('user').textContent).toBe('');
  });

  it('a file whose text changed after the answer (a disk version landing during the logout) is kept, not closed', async () => {
    await dirty('a');
    let landDiskVersion: (v: unknown) => void = () => {};
    cadence.externalFileConflictChoice.mockImplementationOnce(
      () =>
        new Promise((r) => {
          landDiskVersion = r;
        }),
    );
    // "Load the disk version" started before the sign-out; main answers while the account logout runs.
    const reload = reloadFileSessionFromDisk('a');
    cadence.accountLogout.mockImplementationOnce(async () => {
      landDiskVersion({ ok: true, file: doc('a', { text: 'disk' }), recoveredBackupId: 'b2' });
      await reload;
      order.push('logout');
      return { ok: true };
    });
    await renderSignedIn();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Don’t save' }));
    await waitFor(() => expect(outcome?.value).toBe(true));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    // The user answered for 'edited'; the text is now the disk version with a new kept copy: not let go.
    expect(getFileSession('a')?.text).toBe('disk');
    expect(getFileSession('a')?.recoveredBackupId).toBe('b2');
    expect(cadence.closeExternalFile).not.toHaveBeenCalled();
  });
});
