import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SignOutAnswer } from '../../providers/AccountContext';
import type { ExternalFileDoc, ExternalFileQuitCheck } from '../../vite-env';

const acct = vi.hoisted(() => ({
  user: { id: 'acct-1', email: 'a@example.test' } as { id: string; email: string } | null,
  guards: new Set<(accountId: string) => Promise<SignOutAnswer>>(),
  aborted: new Set<() => void>(),
}));
vi.mock('../../components/ui/Toast', () => ({
  useToast: () => ({ showSuccess: vi.fn(), showError: vi.fn(), showInfo: vi.fn(), showWarning: vi.fn() }),
}));
vi.mock('../../providers/AccountContext', () => ({
  useAccount: () => ({ user: acct.user }),
  registerSignOutGuard: (g: (accountId: string) => Promise<SignOutAnswer>) => {
    acct.guards.add(g);
    return () => acct.guards.delete(g);
  },
  registerSignOutAbortedListener: (l: () => void) => {
    acct.aborted.add(l);
    return () => acct.aborted.delete(l);
  },
  logoutInProgress: () => false,
}));

import { FileModeQuitGuard } from './FileModeQuitGuard';
import { FileModeHost } from './FileModeHost';
import {
  __resetFileSessionsForTests,
  dirtyFileSessions,
  getFileSession,
  loadFileSession,
  reloadFileSessionFromDisk,
  saveFileSession,
  setFileSessionText,
  setFileSessionsAccount,
  setShownFileId,
} from './fileSessions';

/**
 * What AccountContext.logout does: every guard must say yes, then the account logout runs (`fails`: it
 * throws), and only after it succeeded do the guards' answers take effect.
 */
async function signOutAllowed(accountId: string, fails = false): Promise<boolean> {
  const afterwards: (() => void)[] = [];
  for (const g of [...acct.guards]) {
    const answer = await g(accountId);
    if (answer === false) {
      for (const l of [...acct.aborted]) l();
      return false;
    }
    if (answer !== true) afterwards.push(answer.onSignedOut);
  }
  if (fails) {
    for (const l of [...acct.aborted]) l();
    return false;
  }
  for (const step of afterwards) step();
  return true;
}

function doc(id: string): ExternalFileDoc {
  return { id, name: `${id}.md`, dirLabel: 'Docs', text: 'base', eol: 'lf', bom: false, encoding: 'utf8', readOnly: false, hash: `h-${id}` };
}

let quitListener: ((r: ExternalFileQuitCheck) => void) | null = null;
let cancelledListener: ((e: { requestId: string }) => void) | null = null;
let openedListener: ((e: { id: string }) => void) | null = null;
const api = {
  openExternalFile: vi.fn(async ({ id }: { id: string }) => ({ ok: true, file: doc(id) })),
  saveExternalFile: vi.fn(),
  closeExternalFile: vi.fn(async () => ({ ok: true })),
  externalFileConflictChoice: vi.fn(),
  externalFileQuitAnswer: vi.fn(),
  externalFileQuitShown: vi.fn(),
  onExternalFileQuitCheck: vi.fn((cb: (r: ExternalFileQuitCheck) => void) => {
    quitListener = cb;
    return () => {
      quitListener = null;
    };
  }),
  onExternalFileQuitCancelled: vi.fn((cb: (e: { requestId: string }) => void) => {
    cancelledListener = cb;
    return () => {
      cancelledListener = null;
    };
  }),
  onExternalFileOpened: vi.fn((cb: (e: { id: string }) => void) => {
    openedListener = cb;
    return () => {
      openedListener = null;
    };
  }),
};

beforeEach(() => {
  __resetFileSessionsForTests('acct-1');
  acct.user = { id: 'acct-1', email: 'a@example.test' };
  api.saveExternalFile.mockReset();
  api.closeExternalFile.mockClear();
  api.externalFileQuitAnswer.mockReset();
  api.externalFileQuitShown.mockReset();
  (window as unknown as { cadence: typeof api }).cadence = api;
});
afterEach(() => {
  cleanup();
  delete (window as unknown as { cadence?: unknown }).cadence;
});

async function dirty(id: string, text = 'edited') {
  await loadFileSession(id);
  setFileSessionText(id, text);
}

function ask(requestId = 'q1', reason: 'quit' | 'close' = 'quit', locked = false) {
  act(() => quitListener!({ requestId, reason, locked }));
}

describe('FileModeQuitGuard', () => {
  it('lets quit go on at once when nothing is unsaved', () => {
    render(<FileModeQuitGuard />);
    ask();
    expect(api.externalFileQuitAnswer).toHaveBeenCalledWith({ requestId: 'q1', proceed: true });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Cancel keeps the app open and the text', async () => {
    await dirty('a');
    render(<FileModeQuitGuard />);
    ask();
    expect(await screen.findByText('Save changes before quitting?')).toBeTruthy();
    expect(api.externalFileQuitAnswer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(api.externalFileQuitAnswer).toHaveBeenCalledWith({ requestId: 'q1', proceed: false });
    expect(getFileSession('a')?.text).toBe('edited');
  });

  it('Save writes every unsaved file and then lets quit go on', async () => {
    await dirty('a');
    await dirty('b');
    api.saveExternalFile.mockResolvedValue({ ok: true, hash: 'new' });
    render(<FileModeQuitGuard />);
    ask('q2', 'close');
    expect(await screen.findByText('Save changes before closing?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.externalFileQuitAnswer).toHaveBeenCalledWith({ requestId: 'q2', proceed: true }));
    expect(api.saveExternalFile).toHaveBeenCalledTimes(2);
  });

  it('a failed save keeps the dialog and the text; quit waits for Cancel or Don’t save', async () => {
    await dirty('a');
    api.saveExternalFile.mockResolvedValue({ ok: false, error: 'changed-on-disk' });
    render(<FileModeQuitGuard />);
    ask();
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/changed on disk/);
    expect(api.externalFileQuitAnswer).not.toHaveBeenCalled();
    expect(getFileSession('a')?.text).toBe('edited');

    fireEvent.click(screen.getByRole('button', { name: 'Don’t save' }));
    expect(api.externalFileQuitAnswer).toHaveBeenCalledWith({ requestId: 'q1', proceed: true });
    expect(getFileSession('a')).toBeUndefined();
  });

  it('a newer check answers the older one "stay" and every check gets one answer', async () => {
    await dirty('a');
    render(<FileModeQuitGuard />);
    ask('old');
    ask('new');
    expect(api.externalFileQuitAnswer).toHaveBeenCalledWith({ requestId: 'old', proceed: false });
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(api.externalFileQuitAnswer).toHaveBeenLastCalledWith({ requestId: 'new', proceed: false });
    expect(api.externalFileQuitAnswer).toHaveBeenCalledTimes(2);
  });

  it('does not name the file (it also shows on the lock screen)', async () => {
    await dirty('secret-plan');
    render(<FileModeQuitGuard />);
    ask();
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).not.toMatch(/secret-plan/);
  });

  it('unmounting with a question open answers it "stay"', async () => {
    await dirty('a');
    const view = render(<FileModeQuitGuard />);
    ask();
    await screen.findByRole('dialog');
    view.unmount();
    expect(api.externalFileQuitAnswer).toHaveBeenCalledWith({ requestId: 'q1', proceed: false });
  });
});

describe('a save the page started is still running', () => {
  function heldSave() {
    let resolve: (v: unknown) => void = () => {};
    api.saveExternalFile.mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    return (v: unknown) => resolve(v);
  }

  it('Save waits for it and lets quit go on when it succeeds', async () => {
    await dirty('a');
    const finishPageSave = heldSave();
    void saveFileSession('a'); // ⌘S on the page, still writing
    render(<FileModeQuitGuard />);
    ask();
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }));
    await act(async () => {
      finishPageSave({ ok: true, hash: 'new' });
    });
    await waitFor(() => expect(api.externalFileQuitAnswer).toHaveBeenCalledWith({ requestId: 'q1', proceed: true }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(api.saveExternalFile).toHaveBeenCalledTimes(1);
  });

  it('text typed after that save started is saved too', async () => {
    await dirty('a');
    const finishPageSave = heldSave();
    void saveFileSession('a');
    setFileSessionText('a', 'edited, more');
    api.saveExternalFile.mockResolvedValueOnce({ ok: true, hash: 'newer' });
    render(<FileModeQuitGuard />);
    ask();
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }));
    await act(async () => {
      finishPageSave({ ok: true, hash: 'new' });
    });
    await waitFor(() => expect(api.externalFileQuitAnswer).toHaveBeenCalledWith({ requestId: 'q1', proceed: true }));
    expect(api.saveExternalFile).toHaveBeenLastCalledWith({ id: 'a', text: 'edited, more', baseHash: 'new' });
  });

  it('its failure is reported and quit waits', async () => {
    await dirty('a');
    const finishPageSave = heldSave();
    void saveFileSession('a');
    render(<FileModeQuitGuard />);
    ask();
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }));
    await act(async () => {
      finishPageSave({ ok: false, error: 'write-failed' });
    });
    expect((await screen.findByRole('alert')).textContent).toMatch(/could not be saved/);
    expect(api.externalFileQuitAnswer).not.toHaveBeenCalled();
    expect(getFileSession('a')?.text).toBe('edited');
  });
});

describe('locked, timed out', () => {
  it('while Cadence is locked: no Save, says to unlock; Don’t save and Cancel still work', async () => {
    await dirty('a');
    render(<FileModeQuitGuard />);
    ask('q1', 'quit', true);
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toMatch(/Unlock Cadence to save your changes\./);
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(api.externalFileQuitAnswer).toHaveBeenCalledWith({ requestId: 'q1', proceed: false });
    expect(getFileSession('a')?.text).toBe('edited');
  });

  it('tells main once the question is on screen (main then waits for the user with no time limit)', async () => {
    await dirty('a');
    render(<FileModeQuitGuard />);
    ask('q1');
    await screen.findByRole('dialog');
    expect(api.externalFileQuitShown).toHaveBeenCalledWith({ requestId: 'q1' });
    ask('q2', 'close');
    await waitFor(() => expect(api.externalFileQuitShown).toHaveBeenLastCalledWith({ requestId: 'q2' }));
    expect(api.externalFileQuitShown).toHaveBeenCalledTimes(2);
  });

  it('a check answered at once (nothing unsaved) is never reported as shown', () => {
    render(<FileModeQuitGuard />);
    ask('q1');
    expect(api.externalFileQuitShown).not.toHaveBeenCalled();
  });

  it('main stopped waiting: the dialog goes away with no answer and nothing changes', async () => {
    await dirty('a');
    render(<FileModeQuitGuard />);
    ask('q1');
    await screen.findByRole('dialog');
    act(() => cancelledListener!({ requestId: 'other' }));
    expect(screen.queryByRole('dialog')).not.toBeNull();
    act(() => cancelledListener!({ requestId: 'q1' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.externalFileQuitAnswer).not.toHaveBeenCalled();
    expect(getFileSession('a')?.text).toBe('edited');
  });
});

describe('sign-out and accounts', () => {
  it('nothing unsaved: sign-out goes ahead without a question and ends the open files', async () => {
    await loadFileSession('a');
    render(<FileModeQuitGuard />);
    await expect(signOutAllowed('acct-1')).resolves.toBe(true);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(getFileSession('a')).toBeUndefined();
    await waitFor(() => expect(api.closeExternalFile).toHaveBeenCalledWith({ id: 'a' }));
  });

  it('unsaved text: asks Save / Don’t save / Cancel; Cancel keeps the session and the text', async () => {
    await dirty('a');
    render(<FileModeQuitGuard />);
    let result: Promise<boolean> | null = null;
    act(() => {
      result = signOutAllowed('acct-1');
    });
    expect(await screen.findByText('Save changes before signing out?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await expect(result!).resolves.toBe(false);
    expect(getFileSession('a')?.text).toBe('edited');
    expect(api.closeExternalFile).not.toHaveBeenCalled();
  });

  it('Save writes the files, then sign-out goes ahead; a failed save keeps it open', async () => {
    await dirty('a');
    render(<FileModeQuitGuard />);
    api.saveExternalFile.mockResolvedValueOnce({ ok: false, error: 'changed-on-disk' });
    let result: Promise<boolean> | null = null;
    act(() => {
      result = signOutAllowed('acct-1');
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/changed on disk/);
    api.saveExternalFile.mockResolvedValueOnce({ ok: true, hash: 'new' });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await expect(result!).resolves.toBe(true);
    expect(api.saveExternalFile).toHaveBeenCalledTimes(2);
    // Saved, then signed out: the session ended and main forgets the file.
    expect(getFileSession('a')).toBeUndefined();
    await waitFor(() => expect(api.closeExternalFile).toHaveBeenCalledWith({ id: 'a' }));
  });

  it('Don’t save drops only that account’s text', async () => {
    await dirty('a');
    setFileSessionsAccount('acct-2');
    await dirty('b');
    setFileSessionsAccount('acct-1');
    render(<FileModeQuitGuard />);
    let result: Promise<boolean> | null = null;
    act(() => {
      result = signOutAllowed('acct-1');
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Don’t save' }));
    await expect(result!).resolves.toBe(true);
    expect(getFileSession('a')).toBeUndefined();
    await waitFor(() => expect(api.closeExternalFile).toHaveBeenCalledWith({ id: 'a' }));
    expect(api.closeExternalFile).not.toHaveBeenCalledWith({ id: 'b' });
    setFileSessionsAccount('acct-2');
    expect(getFileSession('b')?.text).toBe('edited');
  });

  it('another account’s unsaved files are never shown, counted or asked about', async () => {
    await dirty('mine-of-a');
    setFileSessionsAccount('acct-2');
    acct.user = { id: 'acct-2', email: 'b@example.test' };
    expect(getFileSession('mine-of-a')).toBeUndefined();
    expect(dirtyFileSessions()).toEqual([]);
    render(
      <MemoryRouter initialEntries={['/todos']}>
        <FileModeQuitGuard />
        <FileModeHost />
      </MemoryRouter>,
    );
    expect(screen.queryByRole('link', { name: 'mine-of-a.md' })).toBeNull();
    ask('q1');
    expect(api.externalFileQuitAnswer).toHaveBeenCalledWith({ requestId: 'q1', proceed: true });
    await expect(signOutAllowed('acct-2')).resolves.toBe(true);
    // Back as the first account, the text is there.
    setFileSessionsAccount('acct-1');
    expect(getFileSession('mine-of-a')?.text).toBe('edited');
  });

  it('FileModeHost tells the session store which account is signed in', () => {
    __resetFileSessionsForTests(null);
    acct.user = { id: 'acct-9', email: 'c@example.test' };
    render(
      <MemoryRouter initialEntries={['/todos']}>
        <FileModeHost />
      </MemoryRouter>,
    );
    return loadFileSession('x').then((res) => {
      expect(res.ok).toBe(true);
      expect(getFileSession('x')?.accountId).toBe('acct-9');
    });
  });
});

describe('unload', () => {
  function unload(): boolean {
    const ev = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(ev);
    return ev.defaultPrevented;
  }

  it('holds an unload only while text is unsaved, read at that moment', async () => {
    render(<FileModeQuitGuard />);
    expect(unload()).toBe(false);
    await dirty('a');
    expect(unload()).toBe(true);
    // "Don't save" answers main and the window closes at once: no stale hold.
    ask();
    fireEvent.click(await screen.findByRole('button', { name: 'Don’t save' }));
    expect(unload()).toBe(false);
  });
});

describe('dirty state for main', () => {
  it('tells main yes/no only when it changes', async () => {
    const sent: boolean[] = [];
    (window as unknown as { cadence: Record<string, unknown> }).cadence.externalFileDirtyState = (d: boolean) => sent.push(d);
    render(<FileModeQuitGuard />);
    await dirty('a', 'x');
    act(() => setFileSessionText('a', 'xy'));
    act(() => setFileSessionText('a', 'base'));
    expect(sent).toEqual([false, true, false]);
  });
});

describe('FileModeHost', () => {
  it('opens File mode for an id main registered and ignores anything that is not an id', () => {
    function Where() {
      return <div data-testid="where">{useLocation().pathname}</div>;
    }
    render(
      <MemoryRouter initialEntries={['/todos']}>
        <FileModeHost />
        <Where />
      </MemoryRouter>,
    );
    act(() => openedListener!({ id: '/Users/me/a.md' }));
    expect(screen.getByTestId('where').textContent).toBe('/todos');
    act(() => openedListener!({ id: 'abc' }));
    expect(screen.getByTestId('where').textContent).toBe('/file/abc');
  });

  it('no notice leads back to a left file: a file left with unsaved text is asked about instead', async () => {
    await dirty('a');
    render(
      <MemoryRouter initialEntries={['/todos']}>
        <FileModeHost />
      </MemoryRouter>,
    );
    expect(screen.queryByRole('link', { name: 'a.md' })).toBeNull();
    expect(screen.queryByText(/Unsaved changes:/)).toBeNull();
    expect(screen.getByText('Save changes to a.md?')).toBeTruthy();
  });

  it('a file opened again while its page shows adds no history entry (Back leaves it)', async () => {
    function Where() {
      const navigate = useNavigate();
      return (
        <>
          <div data-testid="where">{useLocation().pathname}</div>
          <button type="button" onClick={() => navigate(-1)}>
            Back
          </button>
        </>
      );
    }
    render(
      <MemoryRouter initialEntries={['/todos']}>
        <FileModeHost />
        <Where />
      </MemoryRouter>,
    );
    act(() => openedListener!({ id: 'abc' }));
    // A later hand-over is its own batch.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    act(() => openedListener!({ id: 'abc' }));
    expect(screen.getByTestId('where').textContent).toBe('/file/abc');
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByTestId('where').textContent).toBe('/todos');
  });

  it('opens the first of several files handed over together and lists the others', () => {
    function Where() {
      return <div data-testid="where">{useLocation().pathname}</div>;
    }
    render(
      <MemoryRouter initialEntries={['/todos']}>
        <FileModeHost />
        <Where />
      </MemoryRouter>,
    );
    act(() => {
      openedListener!({ id: 'one', name: 'one.md' } as { id: string });
      openedListener!({ id: 'two', name: 'two.md' } as { id: string });
    });
    expect(screen.getByTestId('where').textContent).toBe('/file/one');
    expect(screen.getByRole('link', { name: 'two.md' }).getAttribute('href')).toBe('/file/two');
    fireEvent.click(screen.getByRole('link', { name: 'two.md' }));
    expect(screen.getByTestId('where').textContent).toBe('/file/two');
    expect(screen.queryByRole('link', { name: 'two.md' })).toBeNull();
  });
});

describe('text kept by "Load the disk version"', () => {
  async function kept(id: string) {
    await loadFileSession(id);
    setFileSessionText(id, 'mine');
    api.externalFileConflictChoice.mockResolvedValueOnce({ ok: true, file: { ...doc(id), text: 'disk' }, recoveredBackupId: 'b1' });
    await reloadFileSessionFromDisk(id);
  }

  it('counts for main\'s dirty state and for unload', async () => {
    const sent: boolean[] = [];
    (window as unknown as { cadence: Record<string, unknown> }).cadence.externalFileDirtyState = (d: boolean) => sent.push(d);
    render(<FileModeQuitGuard />);
    await act(async () => {
      await kept('a');
    });
    expect(sent[sent.length - 1]).toBe(true);
    const ev = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
  });

  it('sign-out asks; Cancel keeps it; "Delete it and sign out" ends it and main is told', async () => {
    await kept('a');
    render(<FileModeQuitGuard />);
    let result: Promise<boolean> | null = null;
    act(() => {
      result = signOutAllowed('acct-1');
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    await expect(result!).resolves.toBe(false);
    expect(getFileSession('a')?.recoveredBackupId).toBe('b1');
    act(() => {
      result = signOutAllowed('acct-1');
    });
    expect(await screen.findByText('Delete your earlier text before signing out?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Delete it and sign out' }));
    await expect(result!).resolves.toBe(true);
    await waitFor(() => expect(api.closeExternalFile).toHaveBeenCalledWith({ id: 'a' }));
  });

  it('quit, Don’t save, then Cancel at the kept-text step: a left file is closed in main, the file on screen stays known', async () => {
    await kept('k');
    await dirty('left');
    await dirty('here');
    setShownFileId('here');
    render(<FileModeQuitGuard />);
    ask();
    fireEvent.click(await screen.findByRole('button', { name: 'Don’t save' }));
    expect(await screen.findByText('Delete your earlier text before quitting?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(api.externalFileQuitAnswer).toHaveBeenCalledWith({ requestId: 'q1', proceed: false });
    await waitFor(() => expect(api.closeExternalFile).toHaveBeenCalledWith({ id: 'left' }));
    expect(api.closeExternalFile).not.toHaveBeenCalledWith({ id: 'here' });
    expect(api.closeExternalFile).not.toHaveBeenCalledWith({ id: 'k' });
    expect(getFileSession('left')).toBeUndefined();
    // The page of the file on screen reads it again (main still knows it).
    expect(getFileSession('here')).toBeUndefined();
    expect((await loadFileSession('here')).ok).toBe(true);
    expect(getFileSession('k')?.recoveredBackupId).toBe('b1');
  });

  it('sign-out with unsaved text and a kept copy: Save leads to the kept-text step; sign-out waits for its answer', async () => {
    await kept('k');
    await dirty('a');
    api.saveExternalFile.mockResolvedValue({ ok: true, hash: 'new' });
    render(<FileModeQuitGuard />);
    let settled = false;
    let result: Promise<boolean> | null = null;
    act(() => {
      result = signOutAllowed('acct-1').then((v) => {
        settled = true;
        return v;
      });
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Delete your earlier text before signing out?')).toBeTruthy();
    expect(settled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Delete it and sign out' }));
    await expect(result!).resolves.toBe(true);
    await waitFor(() => expect(api.closeExternalFile).toHaveBeenCalledWith({ id: 'k' }));
  });

  it('sign-out with unsaved text and a kept copy: Don’t save leads to the kept-text step and keeps the copy', async () => {
    await kept('k');
    await dirty('a');
    render(<FileModeQuitGuard />);
    let result: Promise<boolean> | null = null;
    act(() => {
      result = signOutAllowed('acct-1');
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Don’t save' }));
    expect(await screen.findByText('Delete your earlier text before signing out?')).toBeTruthy();
    expect(getFileSession('k')?.recoveredBackupId).toBe('b1');
    expect(api.closeExternalFile).not.toHaveBeenCalledWith({ id: 'k' });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await expect(result!).resolves.toBe(false);
    expect(getFileSession('k')?.recoveredBackupId).toBe('b1');
  });
});
