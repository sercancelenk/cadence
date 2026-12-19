import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExternalFileDoc } from '../../vite-env';

const h = vi.hoisted(() => ({
  toast: { showSuccess: vi.fn(), showError: vi.fn(), showInfo: vi.fn(), showWarning: vi.fn() },
  confirm: vi.fn(async () => true),
  notes: [] as { id: string }[],
  addNote: vi.fn(),
  patchNote: vi.fn(),
  createNoteFromText: vi.fn(),
}));

vi.mock('../../components/ui/Toast', () => ({ useToast: () => h.toast }));
vi.mock('../../components/ui/ConfirmProvider', () => ({ useConfirm: () => ({ confirm: h.confirm }) }));
vi.mock('../../providers/AppDataContext', () => ({
  useAppDataActions: () => ({
    addNote: h.addNote,
    patchNote: h.patchNote,
    getLatestSnapshot: () => ({ notes: h.notes }),
  }),
}));
vi.mock('../notes/noteFileActions', async (orig) => {
  const real = await orig<typeof import('../notes/noteFileActions')>();
  h.createNoteFromText.mockImplementation(real.createNoteFromText);
  return { ...real, createNoteFromText: h.createNoteFromText };
});
// The diff view needs a real layout engine; its own wiring is covered by the session tests.
vi.mock('./FileDiffView', () => ({
  default: ({ diskText, mineText }: { diskText: string; mineText: string }) => (
    <div data-testid="diff">
      {diskText}|{mineText}
    </div>
  ),
}));

import { FileModePage } from './FileModePage';
import { __resetFileSessionsForTests, getFileSession, setLastNonFilePath, setShownFileId } from './fileSessions';
import { routeSaveShortcut } from './fileModeSaveRoute';

function doc(over: Partial<ExternalFileDoc> = {}): ExternalFileDoc {
  return {
    id: 'f1',
    name: 'notes.md',
    dirLabel: 'Documents',
    text: '# Title\n',
    eol: 'lf',
    bom: false,
    encoding: 'utf8',
    readOnly: false,
    hash: 'h0',
    ...over,
  };
}

const api = {
  openExternalFile: vi.fn(),
  saveExternalFile: vi.fn(),
  externalFileConflictChoice: vi.fn(),
  showExternalFileInFolder: vi.fn(),
  importExternalFile: vi.fn(),
  listExternalFileBackups: vi.fn(),
  readExternalFileBackup: vi.fn(),
  saveExternalFileBackupAs: vi.fn(),
  dismissExternalFileRecovery: vi.fn(),
};

function Where() {
  const loc = useLocation();
  return <div data-testid="where">{`${loc.pathname}${loc.search}`}</div>;
}

function mount(path = '/file/f1') {
  return render(
    <MemoryRouter initialEntries={['/notes', path]} initialIndex={1}>
      <Routes>
        <Route path="/file/:id" element={<FileModePage />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
}

function mountAt(entries: string[], index: number) {
  return render(
    <MemoryRouter initialEntries={entries} initialIndex={index}>
      <Routes>
        <Route path="/file/:id" element={<FileModePage />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
}

const editor = () => screen.getByRole('textbox', { name: /Text of/ }) as HTMLTextAreaElement;

beforeEach(() => {
  __resetFileSessionsForTests('acct-1');
  for (const fn of Object.values(api)) fn.mockReset();
  for (const fn of Object.values(h.toast)) fn.mockReset();
  h.confirm.mockReset().mockResolvedValue(true);
  h.addNote.mockReset();
  h.patchNote.mockReset();
  h.createNoteFromText.mockClear();
  h.notes = [];
  api.openExternalFile.mockResolvedValue({ ok: true, file: doc() });
  (window as unknown as { cadence: typeof api }).cadence = api;
});
afterEach(() => {
  cleanup();
  delete (window as unknown as { cadence?: unknown }).cadence;
});

describe('FileModePage', () => {
  it('shows the file with its format and saves with ⌘S (routed away from save-now)', async () => {
    mount();
    await screen.findByRole('heading', { name: 'notes.md' });
    expect(screen.getByText('Markdown · UTF-8 · LF')).toBeTruthy();
    expect(api.openExternalFile).toHaveBeenCalledWith({ id: 'f1' });

    fireEvent.change(editor(), { target: { value: '# Title\nmore\n' } });
    expect(screen.getByText('Unsaved changes')).toBeTruthy();

    api.saveExternalFile.mockResolvedValue({ ok: true, hash: 'h1' });
    let routed = false;
    act(() => {
      routed = routeSaveShortcut();
    });
    expect(routed).toBe(true);
    await waitFor(() => expect(screen.getByText(/^Saved · /)).toBeTruthy());
    expect(api.saveExternalFile).toHaveBeenCalledWith({ id: 'f1', text: '# Title\nmore\n', baseHash: 'h0' });
  });

  it('gives ⌘S back to save-now when File mode leaves the screen', async () => {
    const view = mount();
    await screen.findByRole('heading', { name: 'notes.md' });
    view.unmount();
    expect(routeSaveShortcut()).toBe(false);
  });

  it('keeps the text and offers retry / save-as when the save fails', async () => {
    mount();
    await screen.findByRole('heading', { name: 'notes.md' });
    fireEvent.change(editor(), { target: { value: 'mine' } });
    api.saveExternalFile.mockResolvedValue({ ok: false, error: 'backup-failed' });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/could not make a backup/);
    expect(editor().value).toBe('mine');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save as a new file…' })).toBeTruthy();
  });

  it('shows the changed-on-disk choices, the diff and loads the disk version only after confirming', async () => {
    mount();
    await screen.findByRole('heading', { name: 'notes.md' });
    fireEvent.change(editor(), { target: { value: 'mine' } });
    api.saveExternalFile.mockResolvedValue({ ok: false, error: 'changed-on-disk' });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('This file changed on disk.');

    api.externalFileConflictChoice.mockResolvedValueOnce({ ok: true, diskText: 'theirs' });
    fireEvent.click(screen.getByRole('button', { name: 'Show differences' }));
    expect((await screen.findByTestId('diff')).textContent).toBe('theirs|mine');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByTestId('diff')).toBeNull());

    h.confirm.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByRole('button', { name: 'Load the disk version' }));
    await waitFor(() => expect(h.confirm).toHaveBeenCalledTimes(1));
    expect(api.externalFileConflictChoice).toHaveBeenCalledTimes(1);
    expect(editor().value).toBe('mine');

    api.externalFileConflictChoice.mockResolvedValueOnce({ ok: true, file: doc({ text: 'theirs', hash: 'h5' }) });
    fireEvent.click(screen.getByRole('button', { name: 'Load the disk version' }));
    await waitFor(() => expect(editor().value).toBe('theirs'));
    expect(api.externalFileConflictChoice).toHaveBeenLastCalledWith({ id: 'f1', choice: 'reload-from-disk', text: 'mine' });
    expect(screen.queryByText('This file changed on disk.')).toBeNull();
    // The question and the result both say where the user's text went.
    expect(String((h.confirm.mock.calls[1] as unknown as [{ description: string }])[0].description)).toMatch(/in Backups/);
    expect(h.toast.showSuccess).toHaveBeenCalledWith('Disk version loaded', 'Your text is in Backups.');
  });

  it('Backups lists time and kind, shows one read-only, copies it and saves it as a new file', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    api.listExternalFileBackups.mockResolvedValue({
      ok: true,
      backups: [
        { backupId: 'b2', createdAt: Date.UTC(2026, 11, 19, 10, 0), kind: 'recovered' },
        { backupId: 'b1', createdAt: Date.UTC(2026, 11, 18, 9, 0), kind: 'original' },
      ],
    });
    api.readExternalFileBackup.mockResolvedValue({ ok: true, backupId: 'b2', createdAt: Date.UTC(2026, 11, 19, 10, 0), kind: 'recovered', text: 'my lost text' });
    api.saveExternalFileBackupAs.mockResolvedValue({ ok: true, name: 'notes (backup).md' });
    mount();
    await screen.findByRole('heading', { name: 'notes.md' });
    fireEvent.click(screen.getByRole('button', { name: 'Backups' }));
    const dialog = await screen.findByRole('dialog');
    const list = await within(dialog).findByRole('list', { name: 'Backups' });
    expect(list.textContent).toMatch(/Your text \(kept when you loaded the disk version\)/);
    expect(list.textContent).toMatch(/The file before a save/);
    fireEvent.click(within(list).getAllByRole('button')[0]!);
    const view = (await within(dialog).findByRole('textbox', { name: /Backup from/ })) as HTMLTextAreaElement;
    expect(view.value).toBe('my lost text');
    expect(view.readOnly).toBe(true);
    expect(api.readExternalFileBackup).toHaveBeenCalledWith({ id: 'f1', backupId: 'b2' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Copy' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('my lost text'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save as new file…' }));
    await waitFor(() => expect(h.toast.showSuccess).toHaveBeenCalledWith('Backup saved as a new file', 'notes (backup).md'));
    expect(api.saveExternalFileBackupAs).toHaveBeenCalledWith({ id: 'f1', backupId: 'b2' });
    // The editor and the file's session are not touched.
    expect(api.saveExternalFile).not.toHaveBeenCalled();
    expect(getFileSession('f1')?.text).toBe('# Title\n');
  });

  it.each([
    ['write-failed-restored', /put the previous version back/],
    ['write-failed-partial', /could not put the previous version back/],
  ])('a failed in-place write (%s) says what happened and offers Backups', async (error, text) => {
    mount();
    await screen.findByRole('heading', { name: 'notes.md' });
    fireEvent.change(editor(), { target: { value: 'mine' } });
    api.saveExternalFile.mockResolvedValue({ ok: false, error });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(text);
    expect(alert.textContent).toMatch(/Backups/);
    expect(within(alert).getByRole('button', { name: 'Open Backups' })).toBeTruthy();
    expect(editor().value).toBe('mine');
  });

  it('the preview loads no remote images: only data: images render, others show their alt text', async () => {
    const md = '![remote pic](https://tracker.example/p.png)\n\n![](file:///etc/x.png)\n\n![inline](data:image/png;base64,iVBORw0KGgo=)\n';
    api.openExternalFile.mockResolvedValue({ ok: true, file: doc({ text: md }) });
    mount();
    await screen.findByRole('heading', { name: 'notes.md' });
    const preview = await screen.findByLabelText('Preview');
    await waitFor(() => expect(preview.textContent).toMatch(/remote pic/));
    const imgs = [...preview.querySelectorAll('img')];
    expect(imgs.map((i) => i.getAttribute('src'))).toEqual(['data:image/png;base64,iVBORw0KGgo=']);
    expect(preview.innerHTML).not.toMatch(/tracker\.example|file:\/\//);
  });

  it('save-as from a conflict opens the new file', async () => {
    mount();
    await screen.findByRole('heading', { name: 'notes.md' });
    fireEvent.change(editor(), { target: { value: 'mine' } });
    api.saveExternalFile.mockResolvedValue({ ok: false, error: 'changed-on-disk' });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('This file changed on disk.');
    api.externalFileConflictChoice.mockResolvedValueOnce({ ok: true, file: doc({ id: 'f2', name: 'copy.md', text: 'mine', hash: 'n1' }) });
    fireEvent.click(screen.getByRole('button', { name: 'Save mine as a new file…' }));
    await screen.findByRole('heading', { name: 'copy.md' });
    expect(getFileSession('f1')).toBeUndefined();
    // The old file was not read again behind the user's back.
    expect(api.openExternalFile).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['hard-link', /hard link/],
    ['read-only', /read-only, or you do not have permission/],
    ['mixed-eol', /mixes line endings/],
    ['not-utf8', /not valid UTF-8/],
  ])('read-only (%s): banner, no Save, editor read-only', async (reason, text) => {
    api.openExternalFile.mockResolvedValue({ ok: true, file: doc({ readOnly: true, readOnlyReason: reason }) });
    mount();
    await screen.findByRole('heading', { name: 'notes.md' });
    expect(screen.getByRole('note').textContent).toMatch(text);
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(editor().readOnly).toBe(true);
    act(() => {
      routeSaveShortcut();
    });
    await waitFor(() => expect(h.toast.showInfo).toHaveBeenCalled());
    expect(api.saveExternalFile).not.toHaveBeenCalled();
  });

  it('a .txt file has no preview', async () => {
    api.openExternalFile.mockResolvedValue({ ok: true, file: doc({ name: 'todo.txt', eol: 'crlf', bom: true }) });
    mount();
    await screen.findByRole('heading', { name: 'todo.txt' });
    expect(screen.getByText('Plain text · UTF-8 BOM · CRLF')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Preview' })).toBeNull();
  });

  it('Import as note goes through the existing createNoteFromText and opens the new note; the file is not written', async () => {
    h.addNote.mockImplementation(() => {
      h.notes = [{ id: 'n1' }];
      return 'n1';
    });
    api.importExternalFile.mockResolvedValue({ ok: true, name: 'notes.md', ext: 'md', text: '# Title\n' });
    mount();
    await screen.findByRole('heading', { name: 'notes.md' });
    fireEvent.click(screen.getByRole('button', { name: 'Import as note' }));
    await waitFor(() => expect(h.createNoteFromText).toHaveBeenCalledWith('notes.md', 'md', '# Title\n', expect.anything()));
    expect(api.importExternalFile).toHaveBeenCalledWith({ id: 'f1' });
    expect(h.patchNote).toHaveBeenCalledWith('n1', expect.objectContaining({ title: 'notes' }));
    expect((await screen.findByTestId('where')).textContent).toBe('/notes?id=n1');
    expect(api.saveExternalFile).not.toHaveBeenCalled();
  });

  it('Import as note stops when main refuses (policy) and creates nothing', async () => {
    api.importExternalFile.mockResolvedValue({ ok: false, error: 'Blocked by policy' });
    mount();
    await screen.findByRole('heading', { name: 'notes.md' });
    fireEvent.click(screen.getByRole('button', { name: 'Import as note' }));
    await waitFor(() => expect(h.toast.showError).toHaveBeenCalledWith('Could not import note', 'Blocked by policy'));
    expect(h.createNoteFromText).not.toHaveBeenCalled();
    expect(h.addNote).not.toHaveBeenCalled();
  });

  it('Close with unsaved text asks Save / Don’t save / Cancel', async () => {
    mount();
    await screen.findByRole('heading', { name: 'notes.md' });
    fireEvent.change(editor(), { target: { value: 'mine' } });
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await screen.findByText('Save changes to notes.md?');

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('Save changes to notes.md?')).toBeNull();
    expect(editor().value).toBe('mine');

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    api.saveExternalFile.mockResolvedValue({ ok: false, error: 'backup-failed' });
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent === 'Save')!);
    await waitFor(() => expect(api.saveExternalFile).toHaveBeenCalledTimes(1));
    // Failed save: still here, still unsaved.
    expect(screen.queryByTestId('where')).toBeNull();
    expect(getFileSession('f1')?.text).toBe('mine');

    fireEvent.click(screen.getByRole('button', { name: 'Don’t save' }));
    expect((await screen.findByTestId('where')).textContent).toBe('/notes');
    expect(getFileSession('f1')).toBeUndefined();
  });

  // Leaving by navigation ends the session (FileModeHost.test.tsx); this is the lock screen unmounting the page.
  it('the page unmounting while its URL still shows the file keeps the unsaved text', async () => {
    const view = mount();
    await screen.findByRole('heading', { name: 'notes.md' });
    fireEvent.change(editor(), { target: { value: 'mine' } });
    view.unmount();
    expect(getFileSession('f1')?.text).toBe('mine');
    mount();
    expect(editor().value).toBe('mine');
    expect(api.openExternalFile).toHaveBeenCalledTimes(1);
  });

  it('shows an error for an id main does not know', async () => {
    api.openExternalFile.mockResolvedValue({ ok: false, error: 'not-found' });
    mount('/file/zz');
    expect((await screen.findByRole('alert')).textContent).toMatch(/no longer there/);
  });
});

describe('Close always leaves the file page', () => {
  // Electron's window history has more than one entry once the app navigated.
  beforeEach(() => window.history.pushState({}, ''));
  afterEach(() => window.history.replaceState(null, ''));

  it('Don’t save, when the entry before is the same file: leaves, never stuck on "Opening file…"', async () => {
    mountAt(['/notes', '/file/f1', '/file/f1'], 2);
    await screen.findByRole('heading', { name: 'notes.md' });
    fireEvent.change(editor(), { target: { value: 'mine' } });
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Don’t save' }));
    expect((await screen.findByTestId('where')).textContent).toBe('/notes');
    expect(getFileSession('f1')).toBeUndefined();
    expect(api.openExternalFile).toHaveBeenCalledTimes(1);
  });

  it('a clean file, when the entry before is the same file: leaves', async () => {
    mountAt(['/notes', '/file/f1', '/file/f1'], 2);
    await screen.findByRole('heading', { name: 'notes.md' });
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect((await screen.findByTestId('where')).textContent).toBe('/notes');
  });

  it('goes back to where the user was when that is another page', async () => {
    mountAt(['/notes', '/todos', '/file/f1'], 2);
    await screen.findByRole('heading', { name: 'notes.md' });
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect((await screen.findByTestId('where')).textContent).toBe('/todos');
  });

  it('at the app’s first history entry (nothing to go back to) it goes to Notes', async () => {
    window.history.replaceState({ idx: 0 }, '');
    mountAt(['/todos', '/file/f1'], 1);
    await screen.findByRole('heading', { name: 'notes.md' });
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect((await screen.findByTestId('where')).textContent).toBe('/notes');
  });
});

describe('unmounting before the file was read (the lock screen: the URL still shows the file)', () => {
  it('the next mount reads the disk again instead of showing an old read', async () => {
    setShownFileId('f1');
    let answer: (v: unknown) => void = () => {};
    api.openExternalFile
      .mockImplementationOnce(
        () =>
          new Promise((r) => {
            answer = r;
          }),
      )
      .mockResolvedValue({ ok: true, file: doc({ text: 'newer\n', hash: 'h2' }) });
    const first = mount();
    first.unmount();
    await act(async () => {
      answer({ ok: true, file: doc({ text: 'old\n', hash: 'h1' }) });
    });
    mount();
    await waitFor(() => expect(editor().value).toBe('newer\n'));
    expect(api.openExternalFile).toHaveBeenCalledTimes(2);
  });
});

describe('a file main no longer knows (its session ended, or Cadence restarted)', () => {
  it('goes to Notes with a notice instead of the error card', async () => {
    api.openExternalFile.mockResolvedValue({ ok: false, error: 'unknown-file' });
    mountAt(['/todos', '/file/f1'], 1);
    expect((await screen.findByTestId('where')).textContent).toBe('/notes');
    expect(h.toast.showInfo).toHaveBeenCalledWith('This file is no longer open', expect.any(String));
    expect(screen.queryByText('Could not open this file')).toBeNull();
  });

  it('goes back to the last page that was not a file when there is one', async () => {
    setLastNonFilePath('/agenda?day=2');
    api.openExternalFile.mockResolvedValue({ ok: false, error: 'unknown-file' });
    mount();
    expect((await screen.findByTestId('where')).textContent).toBe('/agenda?day=2');
  });

  it('a real read error still shows the error card', async () => {
    api.openExternalFile.mockResolvedValue({ ok: false, error: 'read-failed' });
    mount();
    expect(await screen.findByText('Could not open this file')).toBeTruthy();
  });
});

describe('Close walks back to the nearest page that is not a file', () => {
  beforeEach(() => window.history.pushState({}, ''));
  afterEach(() => window.history.replaceState(null, ''));

  it('passes over another file page (ended) without reading it', async () => {
    mountAt(['/todos', '/file/old', '/file/f1'], 2);
    await screen.findByRole('heading', { name: 'notes.md' });
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect((await screen.findByTestId('where')).textContent).toBe('/todos');
    expect(api.openExternalFile).toHaveBeenCalledTimes(1);
    expect(api.openExternalFile).toHaveBeenCalledWith({ id: 'f1' });
    expect(screen.queryByText('Could not open this file')).toBeNull();
  });
});

describe('an earlier save was interrupted', () => {
  it('shows a banner until the user discards the recovery copy (after confirming)', async () => {
    api.openExternalFile.mockResolvedValue({ ok: true, file: { ...doc(), interruptedSave: true } });
    api.listExternalFileBackups.mockResolvedValue({ ok: true, backups: [] });
    mount();
    const banner = await screen.findByText('An earlier save of this file did not finish.');
    expect(banner.closest('[role="alert"]')?.textContent).toMatch(/may be damaged.*in Backups/);

    fireEvent.click(screen.getByRole('button', { name: 'Open Backups' }));
    expect(await screen.findByText('Backups of notes.md')).toBeTruthy();

    // Saving does not clear it.
    api.saveExternalFile.mockResolvedValue({ ok: true, hash: 'h1' });
    fireEvent.change(editor(), { target: { value: 'fixed' } });
    act(() => {
      routeSaveShortcut();
    });
    await waitFor(() => expect(screen.getByText(/^Saved · /)).toBeTruthy());
    expect(screen.getByText('An earlier save of this file did not finish.')).toBeTruthy();

    h.confirm.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByRole('button', { name: 'Discard recovery copy' }));
    await waitFor(() => expect(h.confirm).toHaveBeenCalledTimes(1));
    expect(api.dismissExternalFileRecovery).not.toHaveBeenCalled();

    api.dismissExternalFileRecovery.mockResolvedValueOnce({ ok: false, error: 'failed' });
    fireEvent.click(screen.getByRole('button', { name: 'Discard recovery copy' }));
    await waitFor(() => expect(h.toast.showError).toHaveBeenCalledWith('Could not discard the recovery copy', expect.any(String)));
    expect(screen.getByText('An earlier save of this file did not finish.')).toBeTruthy();

    api.dismissExternalFileRecovery.mockResolvedValueOnce({ ok: true });
    fireEvent.click(screen.getByRole('button', { name: 'Discard recovery copy' }));
    await waitFor(() => expect(screen.queryByText('An earlier save of this file did not finish.')).toBeNull());
    expect(api.dismissExternalFileRecovery).toHaveBeenLastCalledWith({ id: 'f1' });
  });

  it('no banner without an explicit true', async () => {
    api.openExternalFile.mockResolvedValue({ ok: true, file: { ...doc(), interruptedSave: 'yes' } });
    mount();
    await screen.findByRole('heading', { name: 'notes.md' });
    expect(screen.queryByText('An earlier save of this file did not finish.')).toBeNull();
  });
});

describe('a file the preview cannot render', () => {
  it('thousands of nested tags cost only the preview: editor, Save and the toggle stay usable', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      api.openExternalFile.mockResolvedValue({ ok: true, file: doc({ text: `${'<div>'.repeat(5000)}deep\n` }) });
      mount();
      await screen.findByRole('heading', { name: 'notes.md' });
      expect(await screen.findByText('Preview unavailable for this file.')).toBeTruthy();
      fireEvent.change(editor(), { target: { value: '# Fixed\n' } });
      expect(editor().value).toBe('# Fixed\n');
      expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(false);
      // The preview tries again with the new text.
      await waitFor(() => expect(screen.getByLabelText('Preview').querySelector('h1')?.textContent).toBe('Fixed'));
      fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
      expect(screen.queryByLabelText('Preview')).toBeNull();
    } finally {
      quiet.mockRestore();
    }
  });
});

describe('a later save also did not finish (damagedSince)', () => {
  it('the banner says so and the discard is disabled; a refusal shows words, not the code', async () => {
    api.openExternalFile.mockResolvedValue({ ok: true, file: { ...doc(), interruptedSave: true, damagedSince: true } });
    mount();
    const banner = (await screen.findByText('An earlier save of this file did not finish.')).closest('[role="alert"]')!;
    expect(banner.textContent).toMatch(/A save in this session did not finish either.*until a save goes through/);
    expect((screen.getByRole('button', { name: 'Discard recovery copy' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('a discard refused by main is explained in words', async () => {
    api.openExternalFile.mockResolvedValue({ ok: true, file: { ...doc(), interruptedSave: true } });
    mount();
    await screen.findByText('An earlier save of this file did not finish.');
    api.dismissExternalFileRecovery.mockResolvedValueOnce({ ok: false, error: 'dismiss-failed' });
    fireEvent.click(screen.getByRole('button', { name: 'Discard recovery copy' }));
    await waitFor(() =>
      expect(h.toast.showError).toHaveBeenCalledWith('Could not discard the recovery copy', expect.stringMatching(/still in Backups/)),
    );
    api.dismissExternalFileRecovery.mockResolvedValueOnce({ ok: false, error: 'damaged-since' });
    fireEvent.click(screen.getByRole('button', { name: 'Discard recovery copy' }));
    await waitFor(() =>
      expect(h.toast.showError).toHaveBeenLastCalledWith('Could not discard the recovery copy', expect.stringMatching(/did not finish either/)),
    );
    expect((screen.getByRole('button', { name: 'Discard recovery copy' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
