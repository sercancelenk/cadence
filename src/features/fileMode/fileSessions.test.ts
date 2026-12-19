import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExternalFileDoc } from '../../vite-env';
import {
  __resetFileSessionsForTests,
  dirtyFileSessions,
  discardFileSessions,
  getFileSession,
  isSessionDirty,
  loadFileSession,
  readDiskText,
  releaseFileSessionIfClean,
  reloadFileSessionFromDisk,
  saveFileSession,
  saveFileSessionAfterRunning,
  saveFileSessionAs,
  setFileSessionText,
  setFileSessionsAccount,
} from './fileSessions';
import { isExternalFileId, parseExternalFileDoc } from './externalFileBridge';

function doc(over: Partial<ExternalFileDoc> = {}): ExternalFileDoc {
  return {
    id: 'f1',
    name: 'notes.md',
    dirLabel: 'Documents',
    text: 'hello\n',
    eol: 'crlf',
    bom: true,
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
};

beforeEach(() => {
  __resetFileSessionsForTests('acct-1');
  for (const fn of Object.values(api)) fn.mockReset();
  api.openExternalFile.mockImplementation(async ({ id }: { id: string }) => ({ ok: true, file: doc({ id }) }));
  vi.stubGlobal('cadence', api);
  (window as unknown as { cadence: typeof api }).cadence = api;
});
afterEach(() => {
  delete (window as unknown as { cadence?: unknown }).cadence;
  vi.unstubAllGlobals();
});

describe('externalFileBridge guards', () => {
  it('accepts only opaque ids, never a path', () => {
    expect(isExternalFileId('a1B2_-')).toBe(true);
    expect(isExternalFileId('/Users/me/notes.md')).toBe(false);
    expect(isExternalFileId('../x')).toBe(false);
    expect(isExternalFileId('')).toBe(false);
    expect(isExternalFileId({ id: 'x' })).toBe(false);
  });

  it('treats a file without an explicit readOnly:false as read-only', () => {
    const { readOnly: _r, ...rest } = doc();
    expect(parseExternalFileDoc(rest)?.readOnly).toBe(true);
    expect(parseExternalFileDoc(doc())?.readOnly).toBe(false);
  });

  it('refuses a malformed file answer', () => {
    expect(parseExternalFileDoc({ ...doc(), hash: '' })).toBeNull();
    expect(parseExternalFileDoc({ ...doc(), eol: 'cr' })).toBeNull();
    expect(parseExternalFileDoc({ ...doc(), id: '/etc/passwd' })).toBeNull();
  });

  it('does not call main with a path-like id', async () => {
    expect((await loadFileSession('/tmp/a.md')).ok).toBe(false);
    expect(api.openExternalFile).not.toHaveBeenCalled();
  });
});

describe('file sessions', () => {
  it('tracks unsaved text and saves it with the base hash, then takes the new hash', async () => {
    await loadFileSession('f1');
    setFileSessionText('f1', 'hello world\n');
    expect(isSessionDirty(getFileSession('f1')!)).toBe(true);
    api.saveExternalFile.mockResolvedValue({ ok: true, hash: 'h1' });

    expect(await saveFileSession('f1')).toBe('saved');
    expect(api.saveExternalFile).toHaveBeenCalledWith({ id: 'f1', text: 'hello world\n', baseHash: 'h0' });
    const s = getFileSession('f1')!;
    expect(isSessionDirty(s)).toBe(false);
    expect(s.baseHash).toBe('h1');
    expect(s.savedAt).not.toBeNull();
  });

  it('keeps typing that happened during the write unsaved', async () => {
    await loadFileSession('f1');
    setFileSessionText('f1', 'a');
    let resolve!: (v: unknown) => void;
    api.saveExternalFile.mockReturnValue(new Promise((r) => (resolve = r)));
    const p = saveFileSession('f1');
    setFileSessionText('f1', 'ab');
    resolve({ ok: true, hash: 'h1' });
    expect(await p).toBe('saved');
    const s = getFileSession('f1')!;
    expect(s.baseText).toBe('a');
    expect(s.text).toBe('ab');
    expect(isSessionDirty(s)).toBe(true);
  });

  it('a file changed on disk becomes a conflict and the text stays', async () => {
    await loadFileSession('f1');
    setFileSessionText('f1', 'mine');
    api.saveExternalFile.mockResolvedValue({ ok: false, error: 'changed-on-disk' });
    expect(await saveFileSession('f1')).toBe('conflict');
    const s = getFileSession('f1')!;
    expect(s.conflict).toBe(true);
    expect(s.text).toBe('mine');
    expect(isSessionDirty(s)).toBe(true);
  });

  it('any other save failure (or a malformed answer) keeps the text unsaved', async () => {
    await loadFileSession('f1');
    setFileSessionText('f1', 'mine');
    api.saveExternalFile.mockResolvedValue({ ok: false, error: 'backup-failed' });
    expect(await saveFileSession('f1')).toBe('error');
    expect(getFileSession('f1')!.error).toBe('backup-failed');
    api.saveExternalFile.mockResolvedValue({ ok: true });
    expect(await saveFileSession('f1')).toBe('error');
    api.saveExternalFile.mockRejectedValue(new Error('ipc gone'));
    expect(await saveFileSession('f1')).toBe('error');
    expect(getFileSession('f1')!.text).toBe('mine');
    expect(dirtyFileSessions().map((s) => s.id)).toEqual(['f1']);
  });

  it('a read-only file takes no edits and is never written', async () => {
    api.openExternalFile.mockResolvedValue({ ok: true, file: doc({ readOnly: true, readOnlyReason: 'hard-link' }) });
    await loadFileSession('f1');
    setFileSessionText('f1', 'changed');
    expect(getFileSession('f1')!.text).toBe('hello\n');
    expect(await saveFileSession('f1')).toBe('skipped');
    expect(api.saveExternalFile).not.toHaveBeenCalled();
  });

  it('opening a file again never replaces unsaved text with the disk version', async () => {
    await loadFileSession('f1');
    setFileSessionText('f1', 'unsaved');
    await loadFileSession('f1');
    expect(api.openExternalFile).toHaveBeenCalledTimes(1);
    expect(getFileSession('f1')!.text).toBe('unsaved');
  });

  it('leaving File mode drops only clean sessions', async () => {
    await loadFileSession('f1');
    await loadFileSession('f2');
    setFileSessionText('f2', 'unsaved');
    releaseFileSessionIfClean('f1');
    releaseFileSessionIfClean('f2');
    expect(getFileSession('f1')).toBeUndefined();
    expect(getFileSession('f2')?.text).toBe('unsaved');
  });

  it('"Load the disk version" sends the editor text for the backup and replaces it only after main answers', async () => {
    await loadFileSession('f1');
    setFileSessionText('f1', 'mine');
    api.externalFileConflictChoice.mockResolvedValueOnce({ ok: false, error: 'backup-failed' });
    expect((await reloadFileSessionFromDisk('f1')).ok).toBe(false);
    expect(getFileSession('f1')!.text).toBe('mine');

    api.externalFileConflictChoice.mockResolvedValueOnce({ ok: true, file: doc({ text: 'theirs', hash: 'h9' }) });
    expect((await reloadFileSessionFromDisk('f1')).ok).toBe(true);
    expect(api.externalFileConflictChoice).toHaveBeenLastCalledWith({ id: 'f1', choice: 'reload-from-disk', text: 'mine' });
    const s = getFileSession('f1')!;
    expect(s.text).toBe('theirs');
    expect(s.baseHash).toBe('h9');
    expect(isSessionDirty(s)).toBe(false);
  });

  it('"Save mine as a new file" moves the text to the new file only after it was written', async () => {
    await loadFileSession('f1');
    setFileSessionText('f1', 'mine');
    api.externalFileConflictChoice.mockResolvedValueOnce({ ok: false, canceled: true });
    const canceled = await saveFileSessionAs('f1');
    expect(canceled).toEqual({ ok: false, canceled: true, error: 'failed' });
    expect(getFileSession('f1')!.text).toBe('mine');

    api.externalFileConflictChoice.mockResolvedValueOnce({ ok: true, file: doc({ id: 'f2', name: 'copy.md', text: 'mine', hash: 'n1' }) });
    expect(await saveFileSessionAs('f1')).toEqual({ ok: true, id: 'f2' });
    expect(getFileSession('f1')).toBeUndefined();
    expect(getFileSession('f2')?.text).toBe('mine');
    expect(isSessionDirty(getFileSession('f2')!)).toBe(false);
  });

  it('"Save mine as a new file" under the same id (main re-points it) keeps one clean session', async () => {
    await loadFileSession('f1');
    setFileSessionText('f1', 'mine');
    api.externalFileConflictChoice.mockResolvedValueOnce({ ok: true, file: doc({ name: 'notes (copy).md', text: 'mine', hash: 'n1' }) });
    expect(await saveFileSessionAs('f1')).toEqual({ ok: true, id: 'f1' });
    const s = getFileSession('f1')!;
    expect(s.file.name).toBe('notes (copy).md');
    expect(s.baseHash).toBe('n1');
    expect(isSessionDirty(s)).toBe(false);
  });

  it('"Show differences" reads the disk text and changes nothing', async () => {
    await loadFileSession('f1');
    setFileSessionText('f1', 'mine');
    api.externalFileConflictChoice.mockResolvedValueOnce({ ok: true, diskText: 'theirs' });
    expect(await readDiskText('f1')).toEqual({ ok: true, text: 'theirs' });
    expect(api.externalFileConflictChoice).toHaveBeenLastCalledWith({ id: 'f1', choice: 'disk-text' });
    expect(getFileSession('f1')!.text).toBe('mine');
  });

  it('"Don\'t save" drops exactly the named sessions', async () => {
    await loadFileSession('f1');
    await loadFileSession('f2');
    setFileSessionText('f1', 'x');
    setFileSessionText('f2', 'y');
    discardFileSessions(['f1']);
    expect(dirtyFileSessions().map((s) => s.id)).toEqual(['f2']);
  });
});

describe('account isolation', () => {
  it('no signed-in account: nothing is read', async () => {
    __resetFileSessionsForTests(null);
    expect(await loadFileSession('f1')).toEqual({ ok: false, error: 'locked' });
    expect(api.openExternalFile).not.toHaveBeenCalled();
  });

  it('another account never sees, saves or replaces a session; its owner gets it back intact', async () => {
    await loadFileSession('f1');
    setFileSessionText('f1', 'unsaved of acct-1');
    setFileSessionsAccount('acct-2');
    expect(getFileSession('f1')).toBeUndefined();
    expect(dirtyFileSessions()).toEqual([]);
    expect(await saveFileSession('f1')).toBe('skipped');
    expect(await loadFileSession('f1')).toEqual({ ok: false, error: 'unknown-file' });
    setFileSessionText('f1', 'typed by acct-2');
    expect(api.saveExternalFile).not.toHaveBeenCalled();
    expect(api.openExternalFile).toHaveBeenCalledTimes(1);
    setFileSessionsAccount('acct-1');
    expect(getFileSession('f1')?.text).toBe('unsaved of acct-1');
  });

  it('a read that finishes after the account changed is not kept', async () => {
    let finish: (v: unknown) => void = () => {};
    api.openExternalFile.mockImplementationOnce(() => new Promise((r) => (finish = r)));
    const pending = loadFileSession('f1');
    setFileSessionsAccount('acct-2');
    finish({ ok: true, file: doc() });
    expect(await pending).toEqual({ ok: false, error: 'unknown-file' });
    setFileSessionsAccount('acct-1');
    expect(getFileSession('f1')).toBeUndefined();
  });
});

/** A promise the test settles by hand, to hold main's answer while the page or the dialog acts. */
function deferred<T>() {
  let resolve: (v: T) => void = () => {};
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe('a page that left before its read or save settled', () => {
  it('a read that lands after the page left is not kept: the next visit reads the disk again', async () => {
    const read = deferred<unknown>();
    api.openExternalFile
      .mockImplementationOnce(() => read.promise)
      .mockImplementation(async () => ({ ok: true, file: doc({ text: 'newer on disk\n', hash: 'h2' }) }));
    const first = loadFileSession('f1');
    releaseFileSessionIfClean('f1'); // the page unmounted before main answered
    read.resolve({ ok: true, file: doc({ text: 'old\n', hash: 'h1' }) });
    await first;
    expect(getFileSession('f1')).toBeUndefined();
    await loadFileSession('f1');
    expect(api.openExternalFile).toHaveBeenCalledTimes(2);
    expect(getFileSession('f1')?.text).toBe('newer on disk\n');
  });

  it('a page that comes back before the read lands keeps the session', async () => {
    const read = deferred<unknown>();
    api.openExternalFile.mockImplementationOnce(() => read.promise);
    const first = loadFileSession('f1');
    releaseFileSessionIfClean('f1');
    const second = loadFileSession('f1'); // the page mounted again
    read.resolve({ ok: true, file: doc() });
    await Promise.all([first, second]);
    expect(getFileSession('f1')?.text).toBe('hello\n');
  });

  it('a save that lands after the page left drops the then clean session', async () => {
    await loadFileSession('f1');
    setFileSessionText('f1', 'mine');
    const write = deferred<unknown>();
    api.saveExternalFile.mockImplementationOnce(() => write.promise);
    const saving = saveFileSession('f1');
    releaseFileSessionIfClean('f1'); // skipped while saving
    expect(getFileSession('f1')?.saving).toBe(true);
    write.resolve({ ok: true, hash: 'h1' });
    expect(await saving).toBe('saved');
    expect(getFileSession('f1')).toBeUndefined();
  });

  it('never drops unsaved text: a failed save, or typing during the save, keeps the session', async () => {
    await loadFileSession('f1');
    setFileSessionText('f1', 'mine');
    api.saveExternalFile.mockResolvedValueOnce({ ok: false, error: 'write-failed' });
    const failing = saveFileSession('f1');
    releaseFileSessionIfClean('f1');
    expect(await failing).toBe('error');
    expect(getFileSession('f1')?.text).toBe('mine');

    await loadFileSession('f1'); // back on the page
    const write = deferred<unknown>();
    api.saveExternalFile.mockImplementationOnce(() => write.promise);
    const saving = saveFileSession('f1');
    setFileSessionText('f1', 'mine, more');
    releaseFileSessionIfClean('f1');
    write.resolve({ ok: true, hash: 'h1' });
    expect(await saving).toBe('saved');
    expect(getFileSession('f1')?.text).toBe('mine, more');
    expect(isSessionDirty(getFileSession('f1')!)).toBe(true);
  });
});

describe('save at quit / sign-out while a save is already running', () => {
  it('waits for the running save and reports its real result', async () => {
    await loadFileSession('f1');
    setFileSessionText('f1', 'mine');
    const write = deferred<unknown>();
    api.saveExternalFile.mockImplementationOnce(() => write.promise);
    const pageSave = saveFileSession('f1');
    const dialogSave = saveFileSessionAfterRunning('f1');
    write.resolve({ ok: true, hash: 'h1' });
    expect(await pageSave).toBe('saved');
    expect(await dialogSave).toBe('skipped'); // nothing left to write
    expect(dirtyFileSessions()).toEqual([]);
    expect(api.saveExternalFile).toHaveBeenCalledTimes(1);
  });

  it('then saves text typed after the running save started', async () => {
    await loadFileSession('f1');
    setFileSessionText('f1', 'mine');
    const write = deferred<unknown>();
    api.saveExternalFile.mockImplementationOnce(() => write.promise).mockResolvedValueOnce({ ok: true, hash: 'h2' });
    void saveFileSession('f1');
    setFileSessionText('f1', 'mine, more');
    const dialogSave = saveFileSessionAfterRunning('f1');
    write.resolve({ ok: true, hash: 'h1' });
    expect(await dialogSave).toBe('saved');
    expect(api.saveExternalFile).toHaveBeenLastCalledWith({ id: 'f1', text: 'mine, more', baseHash: 'h1' });
    expect(dirtyFileSessions()).toEqual([]);
  });

  it('a running save that fails is reported, and the text stays', async () => {
    await loadFileSession('f1');
    setFileSessionText('f1', 'mine');
    const write = deferred<unknown>();
    api.saveExternalFile.mockImplementationOnce(() => write.promise);
    void saveFileSession('f1');
    const dialogSave = saveFileSessionAfterRunning('f1');
    write.resolve({ ok: false, error: 'changed-on-disk' });
    expect(await dialogSave).toBe('conflict');
    expect(getFileSession('f1')?.text).toBe('mine');
    expect(api.saveExternalFile).toHaveBeenCalledTimes(1);
  });
});
