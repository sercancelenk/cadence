import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SignOutAnswer } from '../../providers/AccountContext';
import type { ExternalFileDoc } from '../../vite-env';

const h = vi.hoisted(() => ({
  toast: { showSuccess: vi.fn(), showError: vi.fn(), showInfo: vi.fn(), showWarning: vi.fn() },
  confirm: { impl: async (): Promise<boolean> => true },
  guards: new Set<(accountId: string) => Promise<SignOutAnswer>>(),
  aborted: new Set<() => void>(),
  /** What AccountContext.logoutInProgress answers. */
  logoutRunning: false,
}));
vi.mock('../../components/ui/Toast', () => ({ useToast: () => h.toast }));
vi.mock('../../components/ui/ConfirmProvider', () => ({ useConfirm: () => ({ confirm: () => h.confirm.impl() }) }));
vi.mock('../../providers/AppDataContext', () => ({
  useAppDataActions: () => ({ addNote: vi.fn(), patchNote: vi.fn(), getLatestSnapshot: () => ({ notes: [] }) }),
}));
vi.mock('../../providers/AccountContext', () => ({
  useAccount: () => ({ user: { id: 'acct-1', email: 'a@example.test' } }),
  registerSignOutGuard: (g: (accountId: string) => Promise<SignOutAnswer>) => {
    h.guards.add(g);
    return () => h.guards.delete(g);
  },
  registerSignOutAbortedListener: (l: () => void) => {
    h.aborted.add(l);
    return () => h.aborted.delete(l);
  },
  logoutInProgress: () => h.logoutRunning,
}));

import type { ExternalFileQuitCheck } from '../../vite-env';
import { FileModeHost, fileIdFromPath } from './FileModeHost';
import { FileModePage } from './FileModePage';
import { FileModeQuitGuard } from './FileModeQuitGuard';
import { routeSaveShortcut } from './fileModeSaveRoute';
import {
  __resetFileSessionsForTests,
  dirtyFileSessions,
  endFileSession,
  getFileSession,
  holdForSignOut,
  signOutInProgress,
  waitingFiles,
} from './fileSessions';

function doc(id: string, over: Partial<ExternalFileDoc> = {}): ExternalFileDoc {
  return { id, name: `${id}.md`, dirLabel: 'Docs', text: 'base', eol: 'lf', bom: false, encoding: 'utf8', readOnly: false, hash: `h-${id}`, ...over };
}

let openedListener: ((e: { id: string; name?: string }) => void) | null = null;
let quitListener: ((r: ExternalFileQuitCheck) => void) | null = null;
const api = {
  openExternalFile: vi.fn(),
  saveExternalFile: vi.fn(),
  closeExternalFile: vi.fn(),
  externalFileConflictChoice: vi.fn(),
  externalFileQuitAnswer: vi.fn(),
  listExternalFileBackups: vi.fn(async () => ({ ok: true, backups: [] })),
  onExternalFileQuitCheck: vi.fn((cb: (r: ExternalFileQuitCheck) => void) => {
    quitListener = cb;
    return () => {
      quitListener = null;
    };
  }),
  onExternalFileOpened: vi.fn((cb: (e: { id: string; name?: string }) => void) => {
    openedListener = cb;
    return () => {
      openedListener = null;
    };
  }),
};

/** Stands in for the sidebar, a link or a shortcut: any navigation the File mode page does not start. */
function Elsewhere() {
  const navigate = useNavigate();
  const loc = useLocation();
  return (
    <>
      <div data-testid="where">{loc.pathname}</div>
      <button type="button" onClick={() => navigate(-1)}>
        Browser back
      </button>
    </>
  );
}

function Nav() {
  const navigate = useNavigate();
  return (
    <>
      <button type="button" onClick={() => navigate('/notes')}>
        Sidebar Notes
      </button>
      <button type="button" onClick={() => navigate(-1)}>
        Back
      </button>
    </>
  );
}

function App({ entries, index, guard = false }: { entries: string[]; index?: number; guard?: boolean }) {
  return (
    <MemoryRouter initialEntries={entries} initialIndex={index ?? entries.length - 1}>
      {guard ? <FileModeQuitGuard /> : null}
      <FileModeHost />
      <Nav />
      <Routes>
        <Route path="/file/:id" element={<FileModePage />} />
        <Route path="*" element={<Elsewhere />} />
      </Routes>
    </MemoryRouter>
  );
}

const editor = () => screen.getByRole('textbox', { name: /Text of/ }) as HTMLTextAreaElement;

/**
 * What AccountContext.logout does: every guard must say yes, then the account logout runs (`fails`: it
 * throws), and only after it succeeded do the guards' answers take effect.
 */
async function signOutAllowed(accountId: string, fails = false): Promise<boolean> {
  const afterwards: (() => void)[] = [];
  for (const g of [...h.guards]) {
    const answer = await g(accountId);
    if (answer === false) {
      for (const l of [...h.aborted]) l();
      return false;
    }
    if (answer !== true) afterwards.push(answer.onSignedOut);
  }
  if (fails) {
    for (const l of [...h.aborted]) l();
    return false;
  }
  for (const step of afterwards) step();
  return true;
}
const where = () => screen.getByTestId('where').textContent;

async function openAndEdit(text = 'mine') {
  await screen.findByRole('heading', { name: 'f1.md' });
  fireEvent.change(editor(), { target: { value: text } });
}

beforeEach(() => {
  __resetFileSessionsForTests('acct-1');
  for (const fn of [api.openExternalFile, api.saveExternalFile, api.closeExternalFile, api.externalFileConflictChoice, api.externalFileQuitAnswer]) {
    fn.mockReset();
  }
  for (const fn of Object.values(h.toast)) fn.mockReset();
  h.confirm.impl = async () => true;
  h.logoutRunning = false;
  api.openExternalFile.mockImplementation(async ({ id }: { id: string }) => ({ ok: true, file: doc(id) }));
  api.closeExternalFile.mockResolvedValue({ ok: true });
  (window as unknown as { cadence: typeof api }).cadence = api;
});
afterEach(() => {
  cleanup();
  delete (window as unknown as { cadence?: unknown }).cadence;
});

describe('fileIdFromPath', () => {
  it('reads only a File mode URL with a valid id', () => {
    expect(fileIdFromPath('/file/abc_1')).toBe('abc_1');
    expect(fileIdFromPath('/file/abc/')).toBe('abc');
    expect(fileIdFromPath('/notes')).toBeNull();
    expect(fileIdFromPath('/file/a%2Fb')).toBeNull();
    expect(fileIdFromPath('/file/%E0%A4%A')).toBeNull();
  });
});

describe('leaving a clean file', () => {
  it('ends the session and tells main to forget the file', async () => {
    render(<App entries={['/notes', '/file/f1']} />);
    await screen.findByRole('heading', { name: 'f1.md' });
    fireEvent.click(screen.getByRole('button', { name: 'Sidebar Notes' }));
    expect(where()).toBe('/notes');
    await waitFor(() => expect(api.closeExternalFile).toHaveBeenCalledWith({ id: 'f1' }));
    expect(getFileSession('f1')).toBeUndefined();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('back / forward counts as leaving', async () => {
    render(<App entries={['/todos', '/file/f1']} />);
    await screen.findByRole('heading', { name: 'f1.md' });
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(where()).toBe('/todos');
    await waitFor(() => expect(api.closeExternalFile).toHaveBeenCalledTimes(1));
  });

  it('Close ends it as well', async () => {
    render(<App entries={['/todos', '/file/f1']} />);
    await screen.findByRole('heading', { name: 'f1.md' });
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    // Where Close lands is the page's own rule (FileModePage tests); here: off the file page.
    expect(where()).not.toMatch(/^\/file\//);
    await waitFor(() => expect(api.closeExternalFile).toHaveBeenCalledWith({ id: 'f1' }));
  });
});

describe('leaving a file with unsaved text', () => {
  it('asks over the new page; Cancel goes back to the file with the text, main is not told', async () => {
    render(<App entries={['/todos', '/file/f1']} />);
    await openAndEdit();
    fireEvent.click(screen.getByRole('button', { name: 'Sidebar Notes' }));
    expect(where()).toBe('/notes');
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Save changes to f1.md?')).toBeTruthy();
    // No hidden "unsaved files" notice: the question is the only place the text is reachable from.
    expect(screen.queryByText(/Unsaved changes:/)).toBeNull();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(editor().value).toBe('mine'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.closeExternalFile).not.toHaveBeenCalled();
    expect(api.openExternalFile).toHaveBeenCalledTimes(1);
  });

  it('Escape is Cancel, never "Don’t save"', async () => {
    render(<App entries={['/todos', '/file/f1']} />);
    await openAndEdit();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(editor().value).toBe('mine'));
    expect(api.closeExternalFile).not.toHaveBeenCalled();
  });

  it('Don’t save drops the text, stays on the new page and tells main', async () => {
    render(<App entries={['/todos', '/file/f1']} />);
    await openAndEdit();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Don’t save' }));
    expect(where()).toBe('/todos');
    expect(getFileSession('f1')).toBeUndefined();
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(api.closeExternalFile).toHaveBeenCalledWith({ id: 'f1' }));
    expect(api.saveExternalFile).not.toHaveBeenCalled();
  });

  it('Save writes the file, stays on the new page, then ends the session', async () => {
    api.saveExternalFile.mockResolvedValue({ ok: true, hash: 'h1' });
    render(<App entries={['/todos', '/file/f1']} />);
    await openAndEdit();
    fireEvent.click(screen.getByRole('button', { name: 'Sidebar Notes' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.closeExternalFile).toHaveBeenCalledWith({ id: 'f1' }));
    expect(api.saveExternalFile).toHaveBeenCalledWith({ id: 'f1', text: 'mine', baseHash: 'h-f1' });
    expect(where()).toBe('/notes');
    expect(getFileSession('f1')).toBeUndefined();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it.each([
    ['a failed save', { ok: false, error: 'backup-failed' }],
    ['a changed-on-disk conflict', { ok: false, error: 'changed-on-disk' }],
  ])('%s keeps the user on the file with the text, and main is not told', async (_label, answer) => {
    api.saveExternalFile.mockResolvedValue(answer);
    render(<App entries={['/todos', '/file/f1']} />);
    await openAndEdit();
    fireEvent.click(screen.getByRole('button', { name: 'Sidebar Notes' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(editor().value).toBe('mine'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(h.toast.showError).toHaveBeenCalledWith('File not saved', expect.stringMatching(/Your text is still here/));
    expect(screen.getAllByRole('alert').length).toBeGreaterThan(0);
    expect(api.closeExternalFile).not.toHaveBeenCalled();
  });

  it('opening another file from Finder asks about the one with unsaved text', async () => {
    render(<App entries={['/todos', '/file/f1']} />);
    await openAndEdit();
    act(() => openedListener!({ id: 'f2', name: 'f2.md' }));
    await screen.findByRole('heading', { name: 'f2.md' });
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Save changes to f1.md?')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Don’t save' }));
    expect(screen.getByRole('heading', { name: 'f2.md' })).toBeTruthy();
    await waitFor(() => expect(api.closeExternalFile).toHaveBeenCalledWith({ id: 'f1' }));
    expect(api.closeExternalFile).not.toHaveBeenCalledWith({ id: 'f2' });
  });

  it('a "Show differences" answer that lands after another file took the page opens nothing there', async () => {
    render(<App entries={['/todos', '/file/f1']} />);
    await openAndEdit();
    api.saveExternalFile.mockResolvedValueOnce({ ok: false, error: 'changed-on-disk' });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    let answer: (v: unknown) => void = () => {};
    api.externalFileConflictChoice.mockImplementationOnce(
      () =>
        new Promise((r) => {
          answer = r;
        }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Show differences' }));
    act(() => openedListener!({ id: 'f2', name: 'f2.md' }));
    await screen.findByRole('heading', { name: 'f2.md' });
    await act(async () => {
      answer({ ok: true, diskText: 'disk of f1' });
    });
    await settle();
    expect(screen.queryByText('Differences')).toBeNull();
    expect(screen.getByRole('heading', { name: 'f2.md' })).toBeTruthy();
  });
});

describe('the lock screen', () => {
  it('unmounting while the URL still shows the file keeps the text and ends nothing', async () => {
    const view = render(<App entries={['/todos', '/file/f1']} />);
    await openAndEdit();
    view.unmount();
    render(<App entries={['/todos', '/file/f1']} />);
    await waitFor(() => expect(editor().value).toBe('mine'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.closeExternalFile).not.toHaveBeenCalled();
  });

  it('a URL that changed while locked counts as leaving: the question comes after unlock', async () => {
    const view = render(<App entries={['/todos', '/file/f1']} />);
    await openAndEdit();
    view.unmount();
    render(<App entries={['/todos']} />);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Save changes to f1.md?')).toBeTruthy();
    expect(dirtyFileSessions().map((s) => s.text)).toEqual(['mine']);
    expect(api.closeExternalFile).not.toHaveBeenCalled();
  });
});

describe('several files opened together', () => {
  it('the first opens; the others are links that hold no text until shown', async () => {
    render(<App entries={['/todos']} />);
    act(() => {
      openedListener!({ id: 'one', name: 'one.md' });
      openedListener!({ id: 'two', name: 'two.md' });
    });
    await screen.findByRole('heading', { name: 'one.md' });
    expect(api.openExternalFile).toHaveBeenCalledTimes(1);
    expect(getFileSession('two')).toBeUndefined();
    const link = screen.getByRole('link', { name: 'two.md' });
    expect(link.getAttribute('href')).toBe('/file/two');

    fireEvent.click(link);
    await screen.findByRole('heading', { name: 'two.md' });
    expect(screen.queryByRole('link', { name: 'two.md' })).toBeNull();
    // Leaving the first ended it.
    await waitFor(() => expect(api.closeExternalFile).toHaveBeenCalledWith({ id: 'one' }));
    expect(getFileSession('one')).toBeUndefined();
  });
});

/** A hand-over from main in its own batch (the Host groups those that arrive in one tick). */
async function handOver(id: string) {
  act(() => openedListener!({ id, name: `${id}.md` }));
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe('pages that name a file that has ended', () => {
  // Electron's window history has more than one entry once the app navigated.
  beforeEach(() => window.history.pushState({}, ''));
  afterEach(() => window.history.replaceState(null, ''));

  it('Close on the second of two files opened one after the other lands on the page before them', async () => {
    render(<App entries={['/todos']} />);
    await handOver('f1');
    await screen.findByRole('heading', { name: 'f1.md' });
    await handOver('f2');
    await screen.findByRole('heading', { name: 'f2.md' });
    await waitFor(() => expect(api.closeExternalFile).toHaveBeenCalledWith({ id: 'f1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(await screen.findByTestId('where')).toBeTruthy();
    expect(where()).toBe('/todos');
    expect(screen.queryByText('Could not open this file')).toBeNull();
    expect(api.openExternalFile.mock.calls.map(([p]) => p.id)).toEqual(['f1', 'f2']);
  });

  it('Back onto a file left earlier goes to a page with a notice, not the error card', async () => {
    render(<App entries={['/todos', '/file/f1']} />);
    await screen.findByRole('heading', { name: 'f1.md' });
    fireEvent.click(screen.getByRole('button', { name: 'Sidebar Notes' }));
    await waitFor(() => expect(api.closeExternalFile).toHaveBeenCalledWith({ id: 'f1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByTestId('where')).toBeTruthy();
    expect(where()).toBe('/notes');
    expect(h.toast.showInfo).toHaveBeenCalledWith('This file is no longer open', expect.any(String));
    expect(screen.queryByText('Could not open this file')).toBeNull();
    expect(api.openExternalFile).toHaveBeenCalledTimes(1);
  });
});

describe('Cancel or a failed save, when the page left to is another file', () => {
  it.each([
    ['Cancel', null],
    ['a failed save', { ok: false, error: 'write-failed' }],
  ])('%s: that file goes under "Also opened" and stays open in main', async (_label, saveAnswer) => {
    render(<App entries={['/todos', '/file/f1']} />);
    await openAndEdit();
    await handOver('f2');
    await screen.findByRole('heading', { name: 'f2.md' });
    const dialog = await screen.findByRole('dialog');
    if (saveAnswer) {
      api.saveExternalFile.mockResolvedValue(saveAnswer);
      fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    } else {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    }
    await waitFor(() => expect(editor().value).toBe('mine'));
    const link = await screen.findByRole('link', { name: 'f2.md' });
    expect(link.getAttribute('href')).toBe('/file/f2');
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(api.closeExternalFile).not.toHaveBeenCalled();
    expect(getFileSession('f2')).toBeUndefined(); // no text held for it
  });
});

describe('leaving while a conflict action runs', () => {
  it('waits for "Load the disk version": the question is busy, then the clean session ends and main is told', async () => {
    let answer: (v: unknown) => void = () => {};
    api.externalFileConflictChoice.mockImplementation(
      () =>
        new Promise((r) => {
          answer = r;
        }),
    );
    api.saveExternalFile.mockResolvedValue({ ok: false, error: 'changed-on-disk' });
    render(<App entries={['/todos', '/file/f1']} />);
    await openAndEdit();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Load the disk version' }));
    await waitFor(() => expect(api.externalFileConflictChoice).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: 'Sidebar Notes' }));
    const dialog = await screen.findByRole('dialog');
    expect((within(dialog).getByRole('button', { name: 'Don’t save' }) as HTMLButtonElement).disabled).toBe(true);
    expect(api.closeExternalFile).not.toHaveBeenCalled();
    await act(async () => {
      answer({ ok: true, file: doc('f1', { text: 'disk', hash: 'h-disk' }) });
    });
    await waitFor(() => expect(api.closeExternalFile).toHaveBeenCalledWith({ id: 'f1' }));
    expect(getFileSession('f1')).toBeUndefined();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('"Also opened" and the lock screen', () => {
  it('the list survives the shell unmounting (lock) and comes back after unlock', async () => {
    const view = render(<App entries={['/todos']} />);
    act(() => {
      openedListener!({ id: 'one', name: 'one.md' });
      openedListener!({ id: 'two', name: 'two.md' });
    });
    await screen.findByRole('heading', { name: 'one.md' });
    view.unmount();
    render(<App entries={['/todos', '/file/one']} />);
    expect((await screen.findByRole('link', { name: 'two.md' })).getAttribute('href')).toBe('/file/two');
    expect(waitingFiles().map((f) => f.id)).toEqual(['two']);
  });
});

describe('one question at a time', () => {
  it('the leave question steps aside while the quit question is open, and comes back after Cancel', async () => {
    render(<App entries={['/todos', '/file/f1']} guard />);
    await openAndEdit();
    fireEvent.click(screen.getByRole('button', { name: 'Sidebar Notes' }));
    expect(await screen.findByText('Save changes to f1.md?')).toBeTruthy();
    act(() => quitListener!({ requestId: 'q1', reason: 'quit' }));
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.getByText('Save changes before quitting?')).toBeTruthy();
    expect(screen.queryByText('Save changes to f1.md?')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(api.externalFileQuitAnswer).toHaveBeenCalledWith({ requestId: 'q1', proceed: false });
    expect(await screen.findByText('Save changes to f1.md?')).toBeTruthy();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(dirtyFileSessions().map((s) => s.text)).toEqual(['mine']);
  });
});

/** On the f1 page: a conflict, then "Load the disk version" (main keeps the editor's text as backup b1). */
async function loadDiskVersion() {
  api.saveExternalFile.mockResolvedValueOnce({ ok: false, error: 'changed-on-disk' });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  api.externalFileConflictChoice.mockResolvedValueOnce({ ok: true, file: doc('f1', { text: 'disk', hash: 'h-disk' }), recoveredBackupId: 'b1' });
  fireEvent.click(await screen.findByRole('button', { name: 'Load the disk version' }));
  await waitFor(() => expect(editor().value).toBe('disk'));
}

const settle = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });

describe('leaving a file that holds the text kept by "Load the disk version"', () => {
  it('asks first and main is not told until the user answered; Cancel, Open Backups, then Delete', async () => {
    render(<App entries={['/todos', '/file/f1']} />);
    await openAndEdit();
    await loadDiskVersion();
    fireEvent.click(screen.getByRole('button', { name: 'Sidebar Notes' }));
    let dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Delete your earlier text in f1.md?')).toBeTruthy();
    expect(dialog.textContent).toMatch(/in Backups.*deleted when this file closes/);
    await settle();
    expect(api.closeExternalFile).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await screen.findByRole('heading', { name: 'f1.md' });
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Sidebar Notes' }));
    dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Open Backups' }));
    expect(await screen.findByText('Backups of f1.md')).toBeTruthy();
    expect(api.closeExternalFile).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });

    fireEvent.click(screen.getByRole('button', { name: 'Sidebar Notes' }));
    dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete it and close' }));
    await waitFor(() => expect(api.closeExternalFile).toHaveBeenCalledWith({ id: 'f1' }));
    expect(where()).toBe('/notes');
  });

  it('with unsaved text too: "Don’t save" drops the text only; the kept text gets its own question', async () => {
    render(<App entries={['/todos', '/file/f1']} />);
    await openAndEdit();
    await loadDiskVersion();
    fireEvent.change(editor(), { target: { value: 'typed again' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sidebar Notes' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Don’t save' }));
    expect(await screen.findByText('Delete your earlier text in f1.md?')).toBeTruthy();
    await settle();
    expect(api.closeExternalFile).not.toHaveBeenCalled();
    expect(getFileSession('f1')?.text).toBe('disk');
  });

  it('Close on the page asks the same before leaving', async () => {
    render(<App entries={['/todos', '/file/f1']} />);
    await openAndEdit();
    await loadDiskVersion();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Delete your earlier text in f1.md?')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('heading', { name: 'f1.md' })).toBeTruthy();
    expect(api.closeExternalFile).not.toHaveBeenCalled();
  });

  it('quit asks about it too (after unsaved text), and only "Delete it and quit" lets quit go on', async () => {
    render(<App entries={['/todos', '/file/f1']} guard />);
    await openAndEdit();
    await loadDiskVersion();
    act(() => quitListener!({ requestId: 'q1', reason: 'quit' }));
    let dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Delete your earlier text before quitting?')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(api.externalFileQuitAnswer).toHaveBeenLastCalledWith({ requestId: 'q1', proceed: false });

    fireEvent.change(editor(), { target: { value: 'more' } });
    act(() => quitListener!({ requestId: 'q2', reason: 'quit' }));
    dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Don’t save' }));
    dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Delete your earlier text before quitting?')).toBeTruthy();
    expect(api.externalFileQuitAnswer).not.toHaveBeenCalledWith({ requestId: 'q2', proceed: true });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete it and quit' }));
    expect(api.externalFileQuitAnswer).toHaveBeenLastCalledWith({ requestId: 'q2', proceed: true });
  });
});

describe('review round 2 flows', () => {
  it('a Close dialog open when Finder hands over another file does not carry over to it', async () => {
    render(<App entries={['/todos', '/file/f1']} />);
    await openAndEdit();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(await screen.findByText('Save changes to f1.md?')).toBeTruthy();
    await handOver('f2');
    await screen.findByRole('heading', { name: 'f2.md' });
    const dialogs = await screen.findAllByRole('dialog');
    expect(dialogs).toHaveLength(1);
    expect(within(dialogs[0]).getByText('Save changes to f1.md?')).toBeTruthy();
    expect(screen.queryByText('Save changes to f2.md?')).toBeNull();
  });

  it('a left file saved by the quit guard, quit then not happening: the session ends and main is told', async () => {
    render(<App entries={['/todos', '/file/f1']} guard />);
    await openAndEdit();
    fireEvent.click(screen.getByRole('button', { name: 'Sidebar Notes' }));
    await screen.findByText('Save changes to f1.md?');
    api.saveExternalFile.mockResolvedValue({ ok: true, hash: 'h2' });
    act(() => quitListener!({ requestId: 'q1', reason: 'quit' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.externalFileQuitAnswer).toHaveBeenCalledWith({ requestId: 'q1', proceed: true }));
    await waitFor(() => expect(api.closeExternalFile).toHaveBeenCalledWith({ id: 'f1' }));
    expect(getFileSession('f1')).toBeUndefined();
  });

  it('"Load the disk version" confirmed after the page was left does nothing to the left file', async () => {
    let answer: (v: boolean) => void = () => {};
    h.confirm.impl = () =>
      new Promise<boolean>((r) => {
        answer = r;
      });
    api.saveExternalFile.mockResolvedValue({ ok: false, error: 'changed-on-disk' });
    render(<App entries={['/todos', '/file/f1']} />);
    await openAndEdit();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Load the disk version' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sidebar Notes' }));
    await screen.findByText('Save changes to f1.md?');
    await act(async () => {
      answer(true);
    });
    await settle();
    expect(api.externalFileConflictChoice).not.toHaveBeenCalled();
    expect(getFileSession('f1')?.text).toBe('mine');
  });

  it('signing out while a clean file page shows: no notice and no navigation during sign-out', async () => {
    render(<App entries={['/todos', '/file/f1']} guard />);
    await screen.findByRole('heading', { name: 'f1.md' });
    let ok = false;
    await act(async () => {
      ok = await signOutAllowed('acct-1');
    });
    await settle();
    expect(ok).toBe(true);
    await waitFor(() => expect(api.closeExternalFile).toHaveBeenCalledWith({ id: 'f1' }));
    expect(h.toast.showInfo).not.toHaveBeenCalled();
    expect(screen.queryByTestId('where')).toBeNull();
  });

  it('a sign-out that fails after File mode said yes: the file stays open with its text, main closed nothing', async () => {
    render(<App entries={['/todos', '/file/f1']} guard />);
    await openAndEdit();
    let result: Promise<boolean> | null = null;
    act(() => {
      result = signOutAllowed('acct-1', true);
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Don’t save' }));
    await act(async () => {
      await expect(result!).resolves.toBe(false);
    });
    await settle();
    expect(api.closeExternalFile).not.toHaveBeenCalled();
    expect(h.toast.showInfo).not.toHaveBeenCalled();
    expect(editor().value).toBe('mine');
    expect(getFileSession('f1')?.text).toBe('mine');
  });

  it('the editor is read-only while a sign-out is under way, and editable again once it fails', async () => {
    render(<App entries={['/todos', '/file/f1']} guard />);
    await screen.findByRole('heading', { name: 'f1.md' });
    expect(editor().readOnly).toBe(false);
    await act(async () => {
      for (const g of [...h.guards]) await g('acct-1');
    });
    expect(editor().readOnly).toBe(true);
    await act(async () => {
      for (const l of [...h.aborted]) l();
    });
    expect(editor().readOnly).toBe(false);
    fireEvent.change(editor(), { target: { value: 'after' } });
    expect(getFileSession('f1')?.text).toBe('after');
  });

  it('the conflict actions that change the text are off while a sign-out is under way', async () => {
    render(<App entries={['/todos', '/file/f1']} guard />);
    await openAndEdit();
    api.saveExternalFile.mockResolvedValueOnce({ ok: false, error: 'changed-on-disk' });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const load = await screen.findByRole('button', { name: 'Load the disk version' });
    let answer: Promise<SignOutAnswer> | null = null;
    act(() => {
      answer = [...h.guards][0]('acct-1');
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Don’t save' }));
    await act(async () => {
      await answer;
    });
    // File mode said yes; the account logout is still running.
    expect((load as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Save mine as a new file…' }) as HTMLButtonElement).disabled).toBe(true);
    // The logout failed.
    await act(async () => {
      for (const l of [...h.aborted]) l();
    });
    expect((screen.getByRole('button', { name: 'Load the disk version' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('⌘S and the Save button write nothing while a sign-out is under way, and save again once it fails', async () => {
    render(<App entries={['/todos', '/file/f1']} guard />);
    await openAndEdit();
    api.saveExternalFile.mockResolvedValue({ ok: true, hash: 'h1' });
    let answer: Promise<SignOutAnswer> | null = null;
    act(() => {
      answer = [...h.guards][0]('acct-1');
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Don’t save' }));
    await act(async () => {
      await answer;
    });
    // File mode said yes ("Don't save"); the account logout is still running.
    await act(async () => {
      expect(routeSaveShortcut()).toBe(true);
    });
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await settle();
    expect(api.saveExternalFile).not.toHaveBeenCalled();
    expect(h.toast.showInfo).not.toHaveBeenCalled();
    expect(h.toast.showError).not.toHaveBeenCalled();
    // The logout failed: ⌘S saves again.
    await act(async () => {
      for (const l of [...h.aborted]) l();
    });
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(false);
    await act(async () => {
      routeSaveShortcut();
    });
    await waitFor(() => expect(api.saveExternalFile).toHaveBeenCalledTimes(1));
  });

  it('the error banner actions that write are off while a sign-out is under way', async () => {
    render(<App entries={['/todos', '/file/f1']} guard />);
    await openAndEdit();
    api.saveExternalFile.mockResolvedValueOnce({ ok: false, error: 'write-failed' });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const retry = await screen.findByRole('button', { name: 'Try again' });
    expect((retry as HTMLButtonElement).disabled).toBe(false);
    let answer: Promise<SignOutAnswer> | null = null;
    act(() => {
      answer = [...h.guards][0]('acct-1');
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Don’t save' }));
    await act(async () => {
      await answer;
    });
    // File mode said yes; the account logout is still running.
    expect((screen.getByRole('button', { name: 'Try again' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Save as a new file…' }) as HTMLButtonElement).disabled).toBe(true);
    // The logout failed.
    await act(async () => {
      for (const l of [...h.aborted]) l();
    });
    expect((screen.getByRole('button', { name: 'Try again' }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole('button', { name: 'Save as a new file…' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('the page stays quiet while a sign-out is under way and acts again once it fails', async () => {
    render(<App entries={['/todos', '/file/f1']} guard />);
    await screen.findByRole('heading', { name: 'f1.md' });
    // File mode said yes; the account logout is still running.
    await act(async () => {
      for (const g of [...h.guards]) await g('acct-1');
    });
    // Meanwhile the session on screen is dropped (as a quit's "Don't save" does).
    act(() => {
      endFileSession('f1', { discard: true });
    });
    await settle();
    expect(screen.queryByRole('heading', { name: 'f1.md' })).toBeNull();
    expect(api.openExternalFile).toHaveBeenCalledTimes(1);
    // The logout failed: the page reads the file again.
    await act(async () => {
      for (const l of [...h.aborted]) l();
    });
    expect(await screen.findByRole('heading', { name: 'f1.md' })).toBeTruthy();
    expect(api.openExternalFile).toHaveBeenCalledTimes(2);
  });
});

/** The lock screen unmounts the signed-in shell (FileModeHost and the page); the quit guard stays (App level). */
function LockableApp({ locked }: { locked: boolean }) {
  return (
    <MemoryRouter initialEntries={['/todos', '/file/f1']} initialIndex={1}>
      <FileModeQuitGuard />
      {locked ? (
        <div>Locked</div>
      ) : (
        <>
          <FileModeHost />
          <Nav />
          <Routes>
            <Route path="/file/:id" element={<FileModePage />} />
            <Route path="*" element={<Elsewhere />} />
          </Routes>
        </>
      )}
    </MemoryRouter>
  );
}

/** The sign-out question for f1 is answered "Don't save"; the account logout is still running. */
async function answerSignOutDontSave() {
  h.logoutRunning = true;
  let answer: Promise<SignOutAnswer> | null = null;
  act(() => {
    answer = [...h.guards][0]('acct-1');
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Don’t save' }));
  await act(async () => {
    await answer;
  });
  expect(signOutInProgress()).toBe(true);
}

describe('the sign-out hold and the lock screen (QA Q5)', () => {
  it('lock and unlock while the logout runs keep the hold: ⌘S writes nothing; the logout fails: ⌘S saves', async () => {
    const view = render(<LockableApp locked={false} />);
    await openAndEdit();
    api.saveExternalFile.mockResolvedValue({ ok: true, hash: 'h1' });
    await answerSignOutDontSave();
    view.rerender(<LockableApp locked />);
    view.rerender(<LockableApp locked={false} />);
    await waitFor(() => expect(editor().value).toBe('mine'));
    expect(signOutInProgress()).toBe(true);
    expect(editor().readOnly).toBe(true);
    await act(async () => {
      routeSaveShortcut();
    });
    await settle();
    expect(api.saveExternalFile).not.toHaveBeenCalled();
    // The logout failed.
    h.logoutRunning = false;
    await act(async () => {
      for (const l of [...h.aborted]) l();
    });
    expect(signOutInProgress()).toBe(false);
    expect(editor().readOnly).toBe(false);
    await act(async () => {
      routeSaveShortcut();
    });
    await waitFor(() => expect(api.saveExternalFile).toHaveBeenCalledTimes(1));
  });

  it('a logout that succeeded while locked: the next shell mount lifts the hold', async () => {
    const view = render(<LockableApp locked={false} />);
    await screen.findByRole('heading', { name: 'f1.md' });
    h.logoutRunning = true;
    const steps: (() => void)[] = [];
    await act(async () => {
      for (const g of [...h.guards]) {
        const answer = await g('acct-1');
        if (answer !== true && answer !== false) steps.push(answer.onSignedOut);
      }
    });
    expect(signOutInProgress()).toBe(true);
    view.rerender(<LockableApp locked />);
    // The account logout succeeded; its steps ran; no logout is running any more.
    act(() => steps.forEach((step) => step()));
    h.logoutRunning = false;
    expect(signOutInProgress()).toBe(true);
    // The next sign-in mounts the shell.
    view.rerender(<LockableApp locked={false} />);
    expect(signOutInProgress()).toBe(false);
  });
});

describe('Close and leaving during the sign-out hold (QA Q6)', () => {
  it('Close is disabled and opens nothing; after the sign-out failed it asks again', async () => {
    render(<App entries={['/todos', '/file/f1']} guard />);
    await openAndEdit();
    api.saveExternalFile.mockResolvedValue({ ok: true, hash: 'h1' });
    await answerSignOutDontSave();
    const close = screen.getByRole('button', { name: 'Close' }) as HTMLButtonElement;
    expect(close.disabled).toBe(true);
    fireEvent.click(close);
    await settle();
    expect(screen.queryByText('Save changes to f1.md?')).toBeNull();
    expect(api.saveExternalFile).not.toHaveBeenCalled();
    // The logout failed.
    h.logoutRunning = false;
    await act(async () => {
      for (const l of [...h.aborted]) l();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(await screen.findByText('Save changes to f1.md?')).toBeTruthy();
  });

  it('a Close dialog already open when the hold starts: Save and Don’t save do nothing', async () => {
    render(<App entries={['/todos', '/file/f1']} />);
    await openAndEdit();
    api.saveExternalFile.mockResolvedValue({ ok: true, hash: 'h1' });
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    const dialog = await screen.findByRole('dialog');
    act(() => holdForSignOut());
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await settle();
    expect(api.saveExternalFile).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Don’t save' }));
    await settle();
    expect(getFileSession('f1')?.text).toBe('mine');
    expect(api.closeExternalFile).not.toHaveBeenCalled();
    // Still on the file page, the dialog still open (only Cancel closes it).
    expect(screen.queryByTestId('where')).toBeNull();
    expect(screen.getByText('Save changes to f1.md?')).toBeTruthy();
  });

  it('leaving the file page during the hold: the leave question waits until the sign-out failed', async () => {
    render(<App entries={['/todos', '/file/f1']} guard />);
    await openAndEdit();
    api.saveExternalFile.mockResolvedValue({ ok: true, hash: 'h1' });
    await answerSignOutDontSave();
    fireEvent.click(screen.getByRole('button', { name: 'Sidebar Notes' }));
    await settle();
    expect(where()).toBe('/notes');
    expect(screen.queryByText('Save changes to f1.md?')).toBeNull();
    expect(api.saveExternalFile).not.toHaveBeenCalled();
    expect(getFileSession('f1')?.text).toBe('mine');
    // The logout failed: the left file's question comes now.
    h.logoutRunning = false;
    await act(async () => {
      for (const l of [...h.aborted]) l();
    });
    expect(await screen.findByText('Save changes to f1.md?')).toBeTruthy();
  });
});
