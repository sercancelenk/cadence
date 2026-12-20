import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import type { ExternalFileDoc, ExternalFileQuitCheck } from '../../vite-env';

vi.mock('../../components/ui/Toast', () => ({
  useToast: () => ({ showSuccess: vi.fn(), showError: vi.fn(), showInfo: vi.fn(), showWarning: vi.fn() }),
}));
vi.mock('../../components/ui/ConfirmProvider', () => ({ useConfirm: () => ({ confirm: async () => true }) }));
vi.mock('../../providers/AppDataContext', () => ({
  useAppDataActions: () => ({ addNote: vi.fn(), patchNote: vi.fn(), getLatestSnapshot: () => ({ notes: [] }) }),
}));

import { registerFlushPendingSave, unregisterFlushPendingSave } from '../../lib/pendingSaveFlush';
import { AccountProvider, useAccount } from '../../providers/AccountContext';
import { FileModeHost } from './FileModeHost';
import { FileModePage } from './FileModePage';
import { FileModeQuitGuard } from './FileModeQuitGuard';
import { routeSaveShortcut } from './fileModeSaveRoute';
import {
  __resetFileSessionsForTests,
  getFileSession,
  loadFileSession,
  markFileOpenedByMain,
  reloadFileSessionFromDisk,
  saveFileSession,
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
let quitListener: ((r: ExternalFileQuitCheck) => void) | null = null;
const cadence = {
  accountSession: vi.fn(async () => ({ user: { id: 'u1', email: 'ok@cadence.app' } })),
  accountLogout: vi.fn(async () => ({ ok: true })),
  accountLogin: vi.fn(async () => ({ ok: true, user: { id: 'u1', email: 'ok@cadence.app' } })),
  accountHasLegacyData: vi.fn(async () => ({ has: false })),
  openExternalFile: vi.fn(async ({ id }: { id: string }) => ({ ok: true, file: doc(id) })),
  saveExternalFile: vi.fn(),
  closeExternalFile: vi.fn(async ({ id }: { id: string }) => {
    order.push(`close ${id}`);
    return { ok: true };
  }),
  externalFileConflictChoice: vi.fn(),
  externalFileQuitAnswer: vi.fn(),
  externalFileDirtyState: vi.fn(),
  listExternalFileBackups: vi.fn(async () => ({ ok: true, backups: [] })),
  onExternalFileQuitCheck: vi.fn((cb: (r: ExternalFileQuitCheck) => void) => {
    quitListener = cb;
    return () => {
      quitListener = null;
    };
  }),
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

const tick = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });

beforeEach(() => {
  __resetFileSessionsForTests('u1');
  order.length = 0;
  outcome = null;
  cadence.accountLogout.mockReset().mockImplementation(async () => {
    order.push('logout');
    return { ok: true };
  });
  cadence.closeExternalFile.mockClear();
  cadence.saveExternalFile.mockReset();
  cadence.accountLogin.mockClear();
  cadence.externalFileQuitAnswer.mockClear();
  cadence.externalFileDirtyState.mockClear();
  (window as unknown as { cadence: typeof cadence }).cadence = cadence;
});
afterEach(async () => {
  releaseHeld?.();
  releaseHeld = null;
  await new Promise((r) => setTimeout(r, 0));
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

  it('a reload running when Sign out is clicked: no question and no logout until it lands; then the kept copy is asked about', async () => {
    await dirty('a');
    const landA = reloadLandingLater('a');
    await renderSignedIn();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await tick();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(cadence.accountLogout).not.toHaveBeenCalled();
    expect(signOutInProgress()).toBe(false);
    await act(async () => {
      await landA();
    });
    // Main kept 'edited' as a copy; the session holds the disk text: only the kept copy is asked about.
    expect(await screen.findByText('Delete your earlier text before signing out?')).toBeTruthy();
    expect(cadence.accountLogout).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Delete it and sign out' }));
    await waitFor(() => expect(outcome?.value).toBe(true));
    expect(cadence.accountLogout).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(cadence.closeExternalFile).toHaveBeenCalledWith({ id: 'a' }));
    expect(getFileSession('a')).toBeUndefined();
  });
});

/** A promise the test settles: the account logout still running while the test acts. */
let releaseHeld: (() => void) | null = null;
function heldLogout() {
  let settle: (r: { ok: true } | Error) => void = () => {};
  // A test that fails before settling must not leave the single-flight run to the next test.
  releaseHeld = () => settle({ ok: true });
  cadence.accountLogout.mockImplementationOnce(
    () =>
      new Promise((resolve, reject) => {
        settle = (r) => (r instanceof Error ? reject(r) : resolve(r));
      }),
  );
  return (r: { ok: true } | Error) => settle(r);
}

/** "Load the disk version" for `id`, started now; main answers when the test says so. */
function reloadLandingLater(id: string) {
  let land: () => void = () => {};
  cadence.externalFileConflictChoice.mockImplementationOnce(
    () =>
      new Promise((r) => {
        land = () => r({ ok: true, file: doc(id, { text: 'disk' }), recoveredBackupId: 'b2' });
      }),
  );
  const reload = reloadFileSessionFromDisk(id);
  return async () => {
    land();
    await reload;
  };
}

async function signOutDontSave() {
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Don’t save' }));
  await waitFor(() => expect(cadence.accountLogout).toHaveBeenCalledTimes(1));
  expect(signOutInProgress()).toBe(true);
}

describe('quit or window close during the sign-out hold', () => {
  it('only text answered "Don’t save": no question, nothing written, the quit goes ahead', async () => {
    await dirty('a');
    const settleLogout = heldLogout();
    await renderSignedIn();
    await signOutDontSave();
    // Main is told nothing needs an answer.
    expect(cadence.externalFileDirtyState).toHaveBeenLastCalledWith(false);
    act(() => quitListener!({ requestId: 'q1', reason: 'quit' }));
    expect(cadence.externalFileQuitAnswer).toHaveBeenCalledWith({ requestId: 'q1', proceed: true });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(cadence.saveExternalFile).not.toHaveBeenCalled();
    // Left as it was: what the sign-out does with it is unchanged.
    expect(getFileSession('a')?.text).toBe('edited');
    await act(async () => {
      settleLogout({ ok: true });
    });
    await waitFor(() => expect(outcome?.value).toBe(true));
  });

  it('a file read during the hold (handed over from Finder) is clean: quit is not asked, nothing written', async () => {
    await dirty('a');
    const settleLogout = heldLogout();
    await renderSignedIn();
    await signOutDontSave();
    await act(async () => {
      await loadFileSession('n');
    });
    expect(getFileSession('n')?.text).toBe('base');
    // The hold refuses typing: the new file stays clean.
    act(() => setFileSessionText('n', 'typed during the hold'));
    expect(getFileSession('n')?.text).toBe('base');
    expect(cadence.externalFileDirtyState).toHaveBeenLastCalledWith(false);
    act(() => quitListener!({ requestId: 'q1', reason: 'quit' }));
    expect(cadence.externalFileQuitAnswer).toHaveBeenCalledWith({ requestId: 'q1', proceed: true });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(cadence.saveExternalFile).not.toHaveBeenCalled();
    await act(async () => {
      settleLogout({ ok: true });
    });
    await waitFor(() => expect(outcome?.value).toBe(true));
  });
  it('a sign-out that failed: the hold is off and quit asks about the text again, as before', async () => {
    await dirty('a');
    const settleLogout = heldLogout();
    await renderSignedIn();
    await signOutDontSave();
    await act(async () => {
      settleLogout(new Error('ipc down'));
    });
    await waitFor(() => expect(outcome?.error).toBeInstanceOf(Error));
    expect(signOutInProgress()).toBe(false);
    expect(cadence.externalFileDirtyState).toHaveBeenLastCalledWith(true);
    act(() => quitListener!({ requestId: 'q2', reason: 'quit' }));
    expect(await screen.findByText('Save changes before quitting?')).toBeTruthy();
    expect(cadence.externalFileQuitAnswer).not.toHaveBeenCalled();
  });
});

function Elsewhere() {
  const loc = useLocation();
  return <div data-testid="where">{loc.pathname}</div>;
}

function SidebarNotes() {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => navigate('/notes')}>
      Sidebar Notes
    </button>
  );
}

/** The real account, quit guard, shell and page; `locked` unmounts the shell as the lock screen does. */
function Shell({ locked }: { locked: boolean }) {
  return (
    <MemoryRouter initialEntries={['/todos', '/file/a']} initialIndex={1}>
      <AccountProvider>
        <FileModeQuitGuard />
        <SignOut />
        {locked ? null : (
          <>
            <FileModeHost />
            <SidebarNotes />
            <Routes>
              <Route path="/file/:id" element={<FileModePage />} />
              <Route path="*" element={<Elsewhere />} />
            </Routes>
          </>
        )}
      </AccountProvider>
    </MemoryRouter>
  );
}

const editor = () => screen.getByRole('textbox', { name: /Text of/ }) as HTMLTextAreaElement;

describe('the sign-out hold with the real pieces', () => {
  it('lock and unlock during the logout keep the hold; the logout fails: the editor edits and saves again', async () => {
    const settleLogout = heldLogout();
    cadence.saveExternalFile.mockResolvedValue({ ok: true, hash: 'h2' });
    const view = render(<Shell locked={false} />);
    await screen.findByRole('heading', { name: 'a.md' });
    fireEvent.change(editor(), { target: { value: 'edited' } });
    await signOutDontSave();
    view.rerender(<Shell locked />);
    view.rerender(<Shell locked={false} />);
    await waitFor(() => expect(editor().value).toBe('edited'));
    expect(signOutInProgress()).toBe(true);
    expect(editor().readOnly).toBe(true);
    await act(async () => {
      routeSaveShortcut();
    });
    expect(cadence.saveExternalFile).not.toHaveBeenCalled();
    await act(async () => {
      settleLogout(new Error('ipc down'));
    });
    await waitFor(() => expect(outcome?.error).toBeInstanceOf(Error));
    expect(signOutInProgress()).toBe(false);
    expect(editor().readOnly).toBe(false);
    fireEvent.change(editor(), { target: { value: 'edited more' } });
    await act(async () => {
      routeSaveShortcut();
    });
    await waitFor(() =>
      expect(cadence.saveExternalFile).toHaveBeenCalledWith(expect.objectContaining({ id: 'a', text: 'edited more' })),
    );
  });

  it('leaving the file page during the hold, then the logout succeeds: the answered file ends', async () => {
    const settleLogout = heldLogout();
    render(<Shell locked={false} />);
    await screen.findByRole('heading', { name: 'a.md' });
    fireEvent.change(editor(), { target: { value: 'edited' } });
    await signOutDontSave();
    fireEvent.click(screen.getByRole('button', { name: 'Sidebar Notes' }));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/notes'));
    // No leave question during the hold; the session is still there until the sign-out happened.
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(getFileSession('a')?.text).toBe('edited');
    await act(async () => {
      settleLogout({ ok: true });
    });
    await waitFor(() => expect(outcome?.value).toBe(true));
    await waitFor(() => expect(cadence.closeExternalFile).toHaveBeenCalledWith({ id: 'a' }));
    expect(getFileSession('a')).toBeUndefined();
    expect(cadence.saveExternalFile).not.toHaveBeenCalled();
  });

  it('"Load the disk version" running: the editor is read-only until main answers, then editable again', async () => {
    render(<Shell locked={false} />);
    await screen.findByRole('heading', { name: 'a.md' });
    fireEvent.change(editor(), { target: { value: 'edited' } });
    const landA = reloadLandingLater('a');
    await tick();
    expect(editor().readOnly).toBe(true);
    fireEvent.change(editor(), { target: { value: 'edited, typed on' } });
    expect(getFileSession('a')?.text).toBe('edited');
    await act(async () => {
      await landA();
    });
    expect(editor().readOnly).toBe(false);
    expect(editor().value).toBe('disk');
    expect(cadence.externalFileConflictChoice).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'a', choice: 'reload-from-disk', text: 'edited' }),
    );
  });
});

/** A save of `id` that main answers when the test says so (with `text` written). */
function saveLandingLater(id: string) {
  let land: () => void = () => {};
  cadence.saveExternalFile.mockImplementationOnce(
    () =>
      new Promise((r) => {
        land = () => r({ ok: true, hash: `h-saved-${id}` });
      }),
  );
  const save = saveFileSession(id);
  return async () => {
    land();
    await save;
  };
}

describe('the sign-out waits for running file work, then asks about what is not answered yet', () => {
  /**
   * The trace, with c's ⌘S started while the question for a is open (the menu's ⌘S reaches the page then):
   * c: typed T0, saving, typed back to "base". "Don't save" answers for a. The sign-out waits for c's save;
   * it lands (base T0, text "base"): c is unsaved text nobody was asked about, so the question comes again,
   * for c only, before the account logout.
   */
  async function reAskForC() {
    await dirty('a');
    await loadFileSession('c');
    await renderSignedIn();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByText(/A file opened from Finder has unsaved changes/)).toBeTruthy();
    let landC: () => Promise<void> = async () => {};
    act(() => {
      setFileSessionText('c', 'T0');
      landC = saveLandingLater('c');
      setFileSessionText('c', 'base');
    });
    expect(getFileSession('c')?.saving).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Don’t save' }));
    await tick();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(cadence.accountLogout).not.toHaveBeenCalled();
    expect(signOutInProgress()).toBe(false);
    await act(async () => {
      await landC();
    });
    expect(getFileSession('c')?.baseText).toBe('T0');
    expect(getFileSession('c')?.text).toBe('base');
    expect(await screen.findByText(/A file opened from Finder has unsaved changes/)).toBeTruthy();
    expect(cadence.accountLogout).not.toHaveBeenCalled();
  }

  it('trace, re-asked: Save writes c’s text, then the sign-out goes ahead', async () => {
    await reAskForC();
    cadence.saveExternalFile.mockResolvedValueOnce({ ok: true, hash: 'h-c2' });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(outcome?.value).toBe(true));
    expect(cadence.saveExternalFile).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'c', text: 'base' }));
    expect(cadence.saveExternalFile).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(cadence.closeExternalFile).toHaveBeenCalledTimes(2));
    expect(getFileSession('a')).toBeUndefined();
    expect(getFileSession('c')).toBeUndefined();
  });

  it('trace, re-asked: Don’t save lets c go too; both end once signed out', async () => {
    await reAskForC();
    fireEvent.click(screen.getByRole('button', { name: 'Don’t save' }));
    await waitFor(() => expect(outcome?.value).toBe(true));
    expect(cadence.accountLogout).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(cadence.closeExternalFile).toHaveBeenCalledTimes(2));
    expect(getFileSession('a')).toBeUndefined();
    expect(getFileSession('c')).toBeUndefined();
    expect(cadence.saveExternalFile).toHaveBeenCalledTimes(1);
  });

  it('trace, re-asked: Cancel keeps everything, stays signed in; the next sign-out asks about both again', async () => {
    await reAskForC();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(outcome?.value).toBe(false));
    expect(cadence.accountLogout).not.toHaveBeenCalled();
    expect(signOutInProgress()).toBe(false);
    expect(screen.getByTestId('user').textContent).toBe('ok@cadence.app');
    expect(getFileSession('a')?.text).toBe('edited');
    expect(getFileSession('c')?.text).toBe('base');
    // Nothing of the cancelled sign-out's answers is left: both are asked about.
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByText(/2 files opened from Finder have unsaved changes/)).toBeTruthy();
  });

  it('a save running when Sign out is clicked: no question until it lands, then every unsaved file at once', async () => {
    await dirty('a');
    await loadFileSession('c');
    setFileSessionText('c', 'T0');
    const landC = saveLandingLater('c');
    setFileSessionText('c', 'base');
    await renderSignedIn();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await tick();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(cadence.accountLogout).not.toHaveBeenCalled();
    await act(async () => {
      await landC();
    });
    expect(await screen.findByText(/2 files opened from Finder have unsaved changes/)).toBeTruthy();
    expect(cadence.accountLogout).not.toHaveBeenCalled();
  });

  it('typed while the sign-out waits: that text is asked about', async () => {
    await loadFileSession('a');
    setFileSessionText('a', 'T1');
    const landA = saveLandingLater('a');
    await loadFileSession('b');
    await renderSignedIn();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await tick();
    expect(screen.queryByRole('dialog')).toBeNull();
    // Not on hold: the user can still type.
    act(() => setFileSessionText('b', 'typed while waiting'));
    expect(getFileSession('b')?.text).toBe('typed while waiting');
    await act(async () => {
      await landA();
    });
    // a is saved (clean); b is asked about.
    expect(await screen.findByText(/A file opened from Finder has unsaved changes/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Don’t save' }));
    await waitFor(() => expect(outcome?.value).toBe(true));
    await waitFor(() => expect(cadence.closeExternalFile).toHaveBeenCalledTimes(2));
    expect(getFileSession('a')).toBeUndefined();
    expect(getFileSession('b')).toBeUndefined();
  });

  it('nothing running, nothing unsaved: yes at once, no question', async () => {
    await loadFileSession('c');
    await renderSignedIn();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(outcome?.value).toBe(true));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(cadence.accountLogout).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(cadence.closeExternalFile).toHaveBeenCalledWith({ id: 'c' }));
  });

  it('a clean file ends on sign-out together with the answered one, as before', async () => {
    await dirty('a');
    await loadFileSession('c');
    await renderSignedIn();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Don’t save' }));
    await waitFor(() => expect(outcome?.value).toBe(true));
    await waitFor(() => expect(cadence.closeExternalFile).toHaveBeenCalledTimes(2));
    expect(cadence.closeExternalFile).toHaveBeenCalledWith({ id: 'a' });
    expect(cadence.closeExternalFile).toHaveBeenCalledWith({ id: 'c' });
    expect(getFileSession('a')).toBeUndefined();
    expect(getFileSession('c')).toBeUndefined();
  });

  it('window close during the hold with only answered text: no question, nothing written, the close goes ahead', async () => {
    await dirty('a');
    await dirty('b');
    const settleLogout = heldLogout();
    await renderSignedIn();
    await signOutDontSave();
    act(() => quitListener!({ requestId: 'c1', reason: 'close' }));
    expect(cadence.externalFileQuitAnswer).toHaveBeenCalledWith({ requestId: 'c1', proceed: true });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(getFileSession('a')?.text).toBe('edited');
    expect(getFileSession('b')?.text).toBe('edited');
    expect(cadence.saveExternalFile).not.toHaveBeenCalled();
    await act(async () => {
      settleLogout({ ok: true });
    });
    await waitFor(() => expect(outcome?.value).toBe(true));
  });
});

function SignedInShell() {
  const { user } = useAccount();
  if (!user) return null;
  return (
    <>
      <FileModeHost />
      <Routes>
        <Route path="/file/:id" element={<FileModePage />} />
        <Route path="*" element={<Elsewhere />} />
      </Routes>
    </>
  );
}

function SignIn() {
  const { login } = useAccount();
  return (
    <button type="button" onClick={() => void login('ok@cadence.app', 'pw')}>
      Sign in
    </button>
  );
}

describe('after a successful sign-out and a new sign-in', () => {
  it('new unsaved text equal to the earlier answered text is asked about at quit (no stale answer)', async () => {
    await dirty('a');
    // The shell mounts only once signed in again (ProtectedShell); before that the account is signed in
    // without File mode pages, as in the other sign-out tests here.
    const tree = (shell: boolean) => (
      <MemoryRouter initialEntries={['/notes']}>
        <AccountProvider>
          <FileModeQuitGuard />
          <SignOut />
          <SignIn />
          {shell ? <SignedInShell /> : null}
        </AccountProvider>
      </MemoryRouter>
    );
    const view = render(tree(false));
    await waitFor(() => expect(screen.getByTestId('user').textContent).toBe('ok@cadence.app'));
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Don’t save' }));
    await waitFor(() => expect(outcome?.value).toBe(true));
    view.rerender(tree(true));
    await waitFor(() => expect(getFileSession('a')).toBeUndefined());
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(screen.getByTestId('user').textContent).toBe('ok@cadence.app'));
    expect(signOutInProgress()).toBe(false);
    // The same file, opened again, with the same text the user let go last time.
    act(() => markFileOpenedByMain('a'));
    await act(async () => {
      await loadFileSession('a');
    });
    act(() => setFileSessionText('a', 'edited'));
    expect(cadence.externalFileDirtyState).toHaveBeenLastCalledWith(true);
    act(() => quitListener!({ requestId: 'q9', reason: 'quit' }));
    expect(await screen.findByText('Save changes before quitting?')).toBeTruthy();
    expect(cadence.externalFileQuitAnswer).not.toHaveBeenCalled();
  });
});

describe('a quit question opened while the sign-out waits (reviewer S4)', () => {
  /**
   * a is being saved when Sign out is clicked: the sign-out waits, nothing on screen. b holds unsaved text.
   * Quit is requested meanwhile: its question opens. a's save lands: the sign-out would now ask about b, but
   * the quit question is on screen, so the sign-out answers no and the quit question stays as it is.
   */
  async function quitQuestionWhileSignOutWaits() {
    await loadFileSession('a');
    setFileSessionText('a', 'T1');
    const landA = saveLandingLater('a');
    await dirty('b');
    await renderSignedIn();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await tick();
    expect(screen.queryByRole('dialog')).toBeNull();
    act(() => quitListener!({ requestId: 'q1', reason: 'quit' }));
    expect(await screen.findByText('Save changes before quitting?')).toBeTruthy();
    await act(async () => {
      await landA();
    });
    await waitFor(() => expect(outcome?.value).toBe(false));
    await tick();
    expect(cadence.accountLogout).not.toHaveBeenCalled();
    expect(signOutInProgress()).toBe(false);
    expect(screen.getByTestId('user').textContent).toBe('ok@cadence.app');
    // The quit question is still the one on screen, unanswered; no sign-out question.
    expect(screen.getByText('Save changes before quitting?')).toBeTruthy();
    expect(screen.queryByText('Save changes before signing out?')).toBeNull();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(cadence.externalFileQuitAnswer).not.toHaveBeenCalled();
    expect(getFileSession('a')?.text).toBe('T1');
    expect(getFileSession('b')?.text).toBe('edited');
  }

  it('the sign-out says no; Cancel on the quit question then keeps the app open and the text', async () => {
    await quitQuestionWhileSignOutWaits();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(cadence.externalFileQuitAnswer).toHaveBeenCalledWith({ requestId: 'q1', proceed: false });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(getFileSession('b')?.text).toBe('edited');
  });

  it('the sign-out says no; Save on the quit question writes the unsaved file and quits', async () => {
    await quitQuestionWhileSignOutWaits();
    cadence.saveExternalFile.mockResolvedValueOnce({ ok: true, hash: 'h-b2' });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(cadence.externalFileQuitAnswer).toHaveBeenCalledWith({ requestId: 'q1', proceed: true }));
    expect(cadence.saveExternalFile).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'b', text: 'edited' }));
    expect(cadence.saveExternalFile).toHaveBeenCalledTimes(2);
  });

  it('the sign-out says no; Don’t save on the quit question lets the text go and quits', async () => {
    await quitQuestionWhileSignOutWaits();
    fireEvent.click(screen.getByRole('button', { name: 'Don’t save' }));
    expect(cadence.externalFileQuitAnswer).toHaveBeenCalledWith({ requestId: 'q1', proceed: true });
    expect(getFileSession('b')).toBeUndefined();
    expect(cadence.saveExternalFile).toHaveBeenCalledTimes(1);
  });
});

