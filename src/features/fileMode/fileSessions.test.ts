import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExternalFileDoc } from '../../vite-env';
import {
  __resetFileSessionsForTests,
  dirtyFileSessions,
  discardFileSessions,
  endFileSession,
  endFileSessionsOf,
  getFileSession,
  isSessionDirty,
  leaveFileSession,
  loadFileSession,
  markFileOpenedByMain,
  addWaitingFile,
  dismissFileRecovery,
  dropUnsavedText,
  fileSessionsNeedingAnswer,
  lastNonFilePage,
  setLastNonFilePath,
  waitingFiles,
  readDiskText,
  releaseFileSessionIfClean,
  reloadFileSessionFromDisk,
  saveFileSession,
  saveFileSessionAfterRunning,
  saveFileSessionAs,
  setFileSessionText,
  setFileSessionsAccount,
  setShownFileId,
  holdForSignOut,
  clearSignOutHold,
  answeredSessionsOf,
  fileWorkRunningOf,
  fileWorkSettledOf,
  isReloadingFromDisk,
} from './fileSessions';
import {
  closeExternalFile,
  dismissExternalFileRecovery,
  isExternalFileId,
  openExternalFile,
  parseExternalFileDoc,
} from './externalFileBridge';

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
  closeExternalFile: vi.fn(),
  dismissExternalFileRecovery: vi.fn(),
};

beforeEach(() => {
  __resetFileSessionsForTests('acct-1');
  for (const fn of Object.values(api)) fn.mockReset();
  api.openExternalFile.mockImplementation(async ({ id }: { id: string }) => ({ ok: true, file: doc({ id }) }));
  api.closeExternalFile.mockResolvedValue({ ok: true });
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

  it('the page unmounting (lock screen) drops only clean sessions, and main is not told', async () => {
    await loadFileSession('f1');
    await loadFileSession('f2');
    setFileSessionText('f2', 'unsaved');
    releaseFileSessionIfClean('f1');
    releaseFileSessionIfClean('f2');
    expect(getFileSession('f1')).toBeUndefined();
    expect(getFileSession('f2')?.text).toBe('unsaved');
    // The URL may still show the file (lock screen): only leaving the page ends it in main.
    expect(api.closeExternalFile).not.toHaveBeenCalled();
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

describe('a page that unmounted (lock screen) before its read or save settled', () => {
  // The URL still shows the file: nothing ends, main is not told.
  beforeEach(() => setShownFileId('f1'));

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

/** Lets pending promise callbacks run. */
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('File mode is temporary: leaving the page ends the session', () => {
  it('a clean session ends at once and main is told to forget the file', async () => {
    await loadFileSession('f1');
    expect(await leaveFileSession('f1')).toBe('ended');
    expect(getFileSession('f1')).toBeUndefined();
    expect(api.closeExternalFile).toHaveBeenCalledTimes(1);
    expect(api.closeExternalFile).toHaveBeenCalledWith({ id: 'f1' });
  });

  it('unsaved text is kept until the user answers, and main is not told', async () => {
    await loadFileSession('f1');
    setFileSessionText('f1', 'mine');
    expect(await leaveFileSession('f1')).toBe('unsaved');
    expect(getFileSession('f1')?.text).toBe('mine');
    expect(endFileSession('f1')).toBe(false); // never without "Don't save"
    await flush();
    expect(getFileSession('f1')?.text).toBe('mine');
    expect(api.closeExternalFile).not.toHaveBeenCalled();
  });

  it('a file shown again meanwhile is left alone', async () => {
    await loadFileSession('f1');
    setShownFileId('f1');
    expect(await leaveFileSession('f1')).toBe('showing');
    expect(getFileSession('f1')).toBeDefined();
    expect(api.closeExternalFile).not.toHaveBeenCalled();
  });

  it('waits for a read still running, then ends what it brought', async () => {
    const read = deferred<unknown>();
    api.openExternalFile.mockImplementationOnce(() => read.promise);
    const loading = loadFileSession('f1');
    const leaving = leaveFileSession('f1');
    await flush();
    expect(api.closeExternalFile).not.toHaveBeenCalled();
    read.resolve({ ok: true, file: doc() });
    await loading;
    expect(await leaving).toBe('ended');
    expect(getFileSession('f1')).toBeUndefined();
    expect(api.closeExternalFile).toHaveBeenCalledWith({ id: 'f1' });
  });

  it('waits for a save still running: main is told only after it landed clean', async () => {
    await loadFileSession('f1');
    setFileSessionText('f1', 'mine');
    const write = deferred<unknown>();
    api.saveExternalFile.mockImplementationOnce(() => write.promise);
    const saving = saveFileSession('f1');
    const leaving = leaveFileSession('f1');
    await flush();
    expect(api.closeExternalFile).not.toHaveBeenCalled();
    write.resolve({ ok: true, hash: 'h1' });
    expect(await saving).toBe('saved');
    expect(await leaving).toBe('ended');
    expect(api.closeExternalFile).toHaveBeenCalledTimes(1);
  });

  it('a save still running that fails leaves the text for the question', async () => {
    await loadFileSession('f1');
    setFileSessionText('f1', 'mine');
    api.saveExternalFile.mockResolvedValueOnce({ ok: false, error: 'write-failed' });
    void saveFileSession('f1');
    expect(await leaveFileSession('f1')).toBe('unsaved');
    expect(getFileSession('f1')?.text).toBe('mine');
    expect(api.closeExternalFile).not.toHaveBeenCalled();
  });

  it('"Don\'t save" ends a session with unsaved text; main hears of it after a running save settled', async () => {
    await loadFileSession('f1');
    setFileSessionText('f1', 'mine');
    const write = deferred<unknown>();
    api.saveExternalFile.mockImplementationOnce(() => write.promise);
    const saving = saveFileSession('f1');
    expect(endFileSession('f1', { discard: true })).toBe(true);
    expect(getFileSession('f1')).toBeUndefined();
    await flush();
    expect(api.closeExternalFile).not.toHaveBeenCalled();
    write.resolve({ ok: true, hash: 'h1' });
    expect(await saving).toBe('skipped');
    await flush();
    expect(api.closeExternalFile).toHaveBeenCalledWith({ id: 'f1' });
  });

  it('main is not told when the file was opened again before the close went out', async () => {
    await loadFileSession('f1');
    setFileSessionText('f1', 'mine');
    const write = deferred<unknown>();
    api.saveExternalFile.mockImplementationOnce(() => write.promise);
    void saveFileSession('f1');
    endFileSession('f1', { discard: true });
    setShownFileId('f1');
    write.resolve({ ok: true, hash: 'h1' });
    await flush();
    expect(api.closeExternalFile).not.toHaveBeenCalled();
  });

  it('sign-out ends every session of that account only; unsaved ones only with "Don\'t save"', async () => {
    await loadFileSession('a-clean');
    await loadFileSession('a-dirty');
    setFileSessionText('a-dirty', 'mine');
    setFileSessionsAccount('acct-2');
    await loadFileSession('b-clean');
    setFileSessionsAccount('acct-1');
    setShownFileId('a-clean');

    endFileSessionsOf('acct-1');
    await flush();
    expect(getFileSession('a-clean')).toBeUndefined();
    expect(getFileSession('a-dirty')?.text).toBe('mine');
    expect(api.closeExternalFile.mock.calls).toEqual([[{ id: 'a-clean' }]]);

    // Changed after the answer (the user answered for other text): not let go.
    endFileSessionsOf('acct-1', { letGo: new Map([['a-dirty', { text: 'what was answered for', baseText: 'base' }]]) });
    await flush();
    expect(getFileSession('a-dirty')?.text).toBe('mine');
    expect(api.closeExternalFile.mock.calls).toEqual([[{ id: 'a-clean' }]]);

    endFileSessionsOf('acct-1', { letGo: answeredSessionsOf('acct-1') });
    await flush();
    expect(getFileSession('a-dirty')).toBeUndefined();
    expect(api.closeExternalFile.mock.calls).toEqual([[{ id: 'a-clean' }], [{ id: 'a-dirty' }]]);
    setFileSessionsAccount('acct-2');
    expect(getFileSession('b-clean')).toBeDefined();
  });
});

describe('closeExternalFile', () => {
  it('counts only an explicit ok; a missing method (older preload) does nothing', async () => {
    api.closeExternalFile.mockResolvedValueOnce({ ok: true });
    expect(await closeExternalFile('f1')).toEqual({ ok: true });
    api.closeExternalFile.mockResolvedValueOnce({ ok: 'yes' });
    expect(await closeExternalFile('f1')).toEqual({ ok: false, error: 'failed' });
    api.closeExternalFile.mockResolvedValueOnce({ ok: false, error: 'unknown-file' });
    expect(await closeExternalFile('f1')).toEqual({ ok: false, error: 'unknown-file' });
    api.closeExternalFile.mockRejectedValueOnce(new Error('ipc down'));
    expect(await closeExternalFile('f1')).toEqual({ ok: false, error: 'ipc down' });
    expect(await closeExternalFile('../etc')).toEqual({ ok: false, error: 'unavailable' });
    expect(api.closeExternalFile).toHaveBeenCalledTimes(4);

    const withoutClose: Partial<typeof api> = { ...api };
    delete withoutClose.closeExternalFile;
    (window as unknown as { cadence: Partial<typeof api> }).cadence = withoutClose;
    await loadFileSession('f1');
    expect(await leaveFileSession('f1')).toBe('ended');
    expect(await closeExternalFile('f1')).toEqual({ ok: false, error: 'unavailable' });
  });
});

describe('conflict actions and leaving', () => {
  it('"Don\'t save" while "Load the disk version" runs: the late answer brings nothing back; main is told after it', async () => {
    await loadFileSession('f1');
    setFileSessionText('f1', 'mine');
    const choice = deferred<unknown>();
    api.externalFileConflictChoice.mockImplementationOnce(() => choice.promise);
    const reloading = reloadFileSessionFromDisk('f1');
    expect(getFileSession('f1')?.acting).toBe(true);
    expect(endFileSession('f1')).toBe(false); // unsaved and busy: never without the answer
    endFileSession('f1', { discard: true });
    await flush();
    expect(api.closeExternalFile).not.toHaveBeenCalled();
    choice.resolve({ ok: true, file: doc({ text: 'disk', hash: 'h9' }) });
    expect(await reloading).toEqual({ ok: false, canceled: false, error: 'not-open' });
    expect(getFileSession('f1')).toBeUndefined();
    await flush();
    expect(api.closeExternalFile).toHaveBeenCalledWith({ id: 'f1' });
  });

  it('"Save mine as a new file" answering after the session ended: the new file is not opened here and main forgets it', async () => {
    await loadFileSession('f1');
    setFileSessionText('f1', 'mine');
    const choice = deferred<unknown>();
    api.externalFileConflictChoice.mockImplementationOnce(() => choice.promise);
    const saving = saveFileSessionAs('f1');
    endFileSession('f1', { discard: true });
    choice.resolve({ ok: true, file: doc({ id: 'f2', name: 'copy.md', text: 'mine', hash: 'n1' }) });
    expect((await saving).ok).toBe(false);
    expect(getFileSession('f2')).toBeUndefined();
    await flush();
    expect(api.closeExternalFile).toHaveBeenCalledWith({ id: 'f2' });
    expect(api.closeExternalFile).toHaveBeenCalledWith({ id: 'f1' });
  });

  it('leaving waits for a running action and ends the session it leaves clean', async () => {
    await loadFileSession('f1');
    setFileSessionText('f1', 'mine');
    const choice = deferred<unknown>();
    api.externalFileConflictChoice.mockImplementationOnce(() => choice.promise);
    const reloading = reloadFileSessionFromDisk('f1');
    const leaving = leaveFileSession('f1');
    await flush();
    expect(api.closeExternalFile).not.toHaveBeenCalled();
    choice.resolve({ ok: true, file: doc({ text: 'disk', hash: 'h9' }) });
    await reloading;
    expect(await leaving).toBe('ended');
    expect(getFileSession('f1')).toBeUndefined();
    expect(api.closeExternalFile).toHaveBeenCalledWith({ id: 'f1' });
  });
});

describe('ended files', () => {
  it('a file whose session ended is not read again; a new hand-over from main opens it again', async () => {
    await loadFileSession('f1');
    await leaveFileSession('f1');
    expect(await loadFileSession('f1')).toEqual({ ok: false, error: 'unknown-file' });
    expect(api.openExternalFile).toHaveBeenCalledTimes(1);
    markFileOpenedByMain('f1');
    expect(await loadFileSession('f1')).toEqual({ ok: true });
    expect(api.openExternalFile).toHaveBeenCalledTimes(2);
  });
});

describe('interrupted save', () => {
  it('reads interruptedSave only as an explicit true, on the file or on the result', async () => {
    expect(parseExternalFileDoc({ ...doc(), interruptedSave: true })?.interruptedSave).toBe(true);
    expect(parseExternalFileDoc({ ...doc(), interruptedSave: 'true' })?.interruptedSave).toBe(false);
    expect(parseExternalFileDoc(doc())?.interruptedSave).toBe(false);
    api.openExternalFile.mockResolvedValueOnce({ ok: true, file: doc(), interruptedSave: true });
    const res = await openExternalFile('f1');
    expect(res.ok && res.file.interruptedSave).toBe(true);
  });

  it('dismissExternalFileRecovery counts only an explicit ok; a missing method is unavailable', async () => {
    api.dismissExternalFileRecovery.mockResolvedValueOnce({ ok: true });
    expect(await dismissExternalFileRecovery('f1')).toEqual({ ok: true });
    api.dismissExternalFileRecovery.mockResolvedValueOnce({ ok: 1 });
    expect(await dismissExternalFileRecovery('f1')).toEqual({ ok: false, error: 'failed' });
    api.dismissExternalFileRecovery.mockRejectedValueOnce(new Error('ipc down'));
    expect(await dismissExternalFileRecovery('f1')).toEqual({ ok: false, error: 'ipc down' });
    expect(api.dismissExternalFileRecovery).toHaveBeenLastCalledWith({ id: 'f1' });
    const without: Partial<typeof api> = { ...api };
    delete without.dismissExternalFileRecovery;
    (window as unknown as { cadence: Partial<typeof api> }).cadence = without;
    expect(await dismissExternalFileRecovery('f1')).toEqual({ ok: false, error: 'unavailable' });
  });
});

describe('a file parked under "Also opened"', () => {
  it('leaving drops its text but main keeps it, even when the close was already on its way', async () => {
    await loadFileSession('f1');
    addWaitingFile({ id: 'f1', name: 'notes.md' });
    expect(await leaveFileSession('f1')).toBe('parked');
    expect(getFileSession('f1')).toBeUndefined();
    await loadFileSession('f2');
    setFileSessionText('f2', 'x');
    const write = deferred<unknown>();
    api.saveExternalFile.mockImplementationOnce(() => write.promise);
    void saveFileSession('f2');
    endFileSession('f2', { discard: true }); // close waits for the save…
    addWaitingFile({ id: 'f2', name: 'b.md' }); // …and the file is parked meanwhile
    write.resolve({ ok: true, hash: 'h1' });
    await flush();
    expect(api.closeExternalFile).not.toHaveBeenCalled();
  });
});

/** A session that loaded the disk version: main kept the editor's text as backup `b1`. */
async function withRecoveredCopy(id = 'f1') {
  await loadFileSession(id);
  setFileSessionText(id, 'mine');
  api.externalFileConflictChoice.mockResolvedValueOnce({ ok: true, file: doc({ id, text: 'disk', hash: 'h-disk' }), recoveredBackupId: 'b1' });
  expect((await reloadFileSessionFromDisk(id)).ok).toBe(true);
}

describe('text kept by "Load the disk version"', () => {
  it('the session remembers it and leaving does not end it (main is not told) until the user deletes it', async () => {
    await withRecoveredCopy();
    const s = getFileSession('f1')!;
    expect(s.text).toBe('disk');
    expect(isSessionDirty(s)).toBe(false);
    expect(s.recoveredBackupId).toBe('b1');
    expect(fileSessionsNeedingAnswer().map((x) => x.id)).toEqual(['f1']);
    expect(await leaveFileSession('f1')).toBe('unsaved');
    expect(endFileSession('f1')).toBe(false);
    releaseFileSessionIfClean('f1'); // the page unmounting does not drop it either
    await flush();
    expect(getFileSession('f1')).toBeDefined();
    expect(api.closeExternalFile).not.toHaveBeenCalled();

    endFileSession('f1', { discard: true }); // "Delete it and close"
    await flush();
    expect(api.closeExternalFile).toHaveBeenCalledWith({ id: 'f1' });
  });

  it('"Don\'t save" drops typed text but keeps the recovered copy for its own answer; a save does not clear it', async () => {
    await withRecoveredCopy();
    setFileSessionText('f1', 'typed after');
    dropUnsavedText(['f1']);
    expect(getFileSession('f1')?.text).toBe('disk');
    expect(getFileSession('f1')?.recoveredBackupId).toBe('b1');
    setFileSessionText('f1', 'edit');
    api.saveExternalFile.mockResolvedValueOnce({ ok: true, hash: 'h2' });
    expect(await saveFileSession('f1')).toBe('saved');
    expect(getFileSession('f1')?.recoveredBackupId).toBe('b1');
  });

  it('a reload without a kept backup sets nothing', async () => {
    await loadFileSession('f1');
    api.externalFileConflictChoice.mockResolvedValueOnce({ ok: true, file: doc({ text: 'disk' }), recoveredBackupId: 7 });
    await reloadFileSessionFromDisk('f1');
    expect(getFileSession('f1')?.recoveredBackupId).toBeNull();
  });
});

describe('save-as under the same id (main re-points it)', () => {
  it('text typed while the dialog was open stays, unsaved against what was written', async () => {
    await loadFileSession('f1');
    setFileSessionText('f1', 'mine');
    const choice = deferred<unknown>();
    api.externalFileConflictChoice.mockImplementationOnce(() => choice.promise);
    const run = saveFileSessionAs('f1');
    setFileSessionText('f1', 'mine plus typed');
    choice.resolve({ ok: true, file: doc({ name: 'copy.md', text: 'mine', hash: 'h-copy' }) });
    expect(await run).toEqual({ ok: true, id: 'f1' });
    const s = getFileSession('f1')!;
    expect(s.text).toBe('mine plus typed');
    expect(s.baseText).toBe('mine');
    expect(s.baseHash).toBe('h-copy');
    expect(s.file.name).toBe('copy.md');
    expect(dirtyFileSessions().map((x) => x.id)).toEqual(['f1']);
  });

  it('keeps the recovered copy: writing the text elsewhere does not answer for it', async () => {
    await withRecoveredCopy();
    setFileSessionText('f1', 'typed');
    api.externalFileConflictChoice.mockResolvedValueOnce({ ok: true, file: doc({ name: 'copy.md', text: 'typed', hash: 'h-copy' }) });
    expect(await saveFileSessionAs('f1')).toEqual({ ok: true, id: 'f1' });
    expect(getFileSession('f1')?.recoveredBackupId).toBe('b1');
    expect(fileSessionsNeedingAnswer().map((x) => x.id)).toEqual(['f1']);
  });
});

describe('a left file that becomes clean later is ended, and main is told', () => {
  it('a save landing after its page left (not the lock screen)', async () => {
    await loadFileSession('f1');
    setFileSessionText('f1', 'mine');
    const write = deferred<unknown>();
    api.saveExternalFile.mockImplementationOnce(() => write.promise);
    const saving = saveFileSession('f1');
    releaseFileSessionIfClean('f1'); // unmounted; another page shows (shown id is not f1)
    write.resolve({ ok: true, hash: 'h1' });
    await saving;
    await flush();
    expect(getFileSession('f1')).toBeUndefined();
    expect(api.closeExternalFile).toHaveBeenCalledWith({ id: 'f1' });
  });

  it('but not one holding a recovered copy', async () => {
    await withRecoveredCopy();
    setFileSessionText('f1', 'x');
    const write = deferred<unknown>();
    api.saveExternalFile.mockImplementationOnce(() => write.promise);
    const saving = saveFileSession('f1');
    releaseFileSessionIfClean('f1');
    write.resolve({ ok: true, hash: 'h1' });
    await saving;
    await flush();
    expect(getFileSession('f1')?.recoveredBackupId).toBe('b1');
    expect(api.closeExternalFile).not.toHaveBeenCalled();
  });

  it('nor, on the lock screen, a clean one holding a recovered copy (it is still shown)', async () => {
    await withRecoveredCopy();
    setShownFileId('f1');
    setFileSessionText('f1', 'x');
    const write = deferred<unknown>();
    api.saveExternalFile.mockImplementationOnce(() => write.promise);
    const saving = saveFileSession('f1');
    releaseFileSessionIfClean('f1'); // locked: the page unmounts, the file stays the one shown
    write.resolve({ ok: true, hash: 'h1' });
    await saving;
    await flush();
    expect(getFileSession('f1')?.recoveredBackupId).toBe('b1');
    expect(fileSessionsNeedingAnswer().map((x) => x.id)).toEqual(['f1']);
  });
});

describe('sign-out', () => {
  it('while it is under way, nothing changes the text: typing, "Load the disk version" and save-as are refused', async () => {
    await loadFileSession('f1');
    setFileSessionText('f1', 'answered');
    holdForSignOut();
    setFileSessionText('f1', 'typed during sign-out');
    expect(getFileSession('f1')?.text).toBe('answered');
    expect((await reloadFileSessionFromDisk('f1')).ok).toBe(false);
    expect((await saveFileSessionAs('f1')).ok).toBe(false);
    expect(api.externalFileConflictChoice).not.toHaveBeenCalled();
    expect(getFileSession('f1')?.text).toBe('answered');
    // The sign-out failed: editing works again.
    clearSignOutHold();
    setFileSessionText('f1', 'typed after');
    expect(getFileSession('f1')?.text).toBe('typed after');
  });

  it('clears the "Also opened" list and the way back', () => {
    addWaitingFile({ id: 'w1', name: 'w.md' });
    setLastNonFilePath('/agenda');
    endFileSessionsOf('acct-1');
    expect(waitingFiles()).toEqual([]);
    expect(lastNonFilePage()).toBeNull();
  });
});

describe('interrupted save follows main', () => {
  it('every save answer that carries the fields updates the banner state; one without them changes nothing', async () => {
    api.openExternalFile.mockResolvedValueOnce({ ok: true, file: { ...doc(), interruptedSave: true } });
    await loadFileSession('f1');
    setFileSessionText('f1', 'a');
    api.saveExternalFile.mockResolvedValueOnce({ ok: false, error: 'write-failed', interruptedSave: true, damagedSince: true });
    await saveFileSession('f1');
    expect(getFileSession('f1')!.file).toMatchObject({ interruptedSave: true, damagedSince: true });
    api.saveExternalFile.mockResolvedValueOnce({ ok: false, error: 'changed-on-disk' });
    await saveFileSession('f1');
    expect(getFileSession('f1')!.file).toMatchObject({ interruptedSave: true, damagedSince: true });
    api.saveExternalFile.mockResolvedValueOnce({ ok: true, hash: 'h1', interruptedSave: true, damagedSince: false });
    await saveFileSession('f1');
    expect(getFileSession('f1')!.file).toMatchObject({ interruptedSave: true, damagedSince: false });
  });

  it('a discard refused with damaged-since shows the later damage too', async () => {
    api.openExternalFile.mockResolvedValueOnce({ ok: true, file: { ...doc(), interruptedSave: true } });
    await loadFileSession('f1');
    api.dismissExternalFileRecovery.mockResolvedValueOnce({ ok: false, error: 'damaged-since' });
    expect(await dismissFileRecovery('f1')).toEqual({ ok: false, error: 'damaged-since' });
    expect(getFileSession('f1')!.file).toMatchObject({ interruptedSave: true, damagedSince: true });
  });

  it('reads damagedSince only as an explicit true', () => {
    expect(parseExternalFileDoc({ ...doc(), damagedSince: true })?.damagedSince).toBe(true);
    expect(parseExternalFileDoc({ ...doc(), damagedSince: 1 })?.damagedSince).toBe(false);
  });
});

describe('sign-out: work still running, and the answer snapshot', () => {
  it('a save under a clean session that lands only after the sign-out ended the sessions: kept with its text (M3)', async () => {
    await loadFileSession('c');
    setFileSessionText('c', 'T0');
    const write = deferred<unknown>();
    api.saveExternalFile.mockImplementationOnce(() => write.promise);
    const save = saveFileSession('c');
    // Typed back to the text on disk while T0 is written: clean, still saving.
    setFileSessionText('c', 'hello\n');
    endFileSessionsOf('acct-1', { letGo: answeredSessionsOf('acct-1') });
    write.resolve({ ok: true, hash: 'h1' });
    await save;
    await flush();
    expect(getFileSession('c')?.text).toBe('hello\n');
    expect(getFileSession('c')?.baseText).toBe('T0');
    expect(api.closeExternalFile).not.toHaveBeenCalledWith({ id: 'c' });
  });

  it('an answered entry with the same text on another base is not taken as answered: kept, not discarded', async () => {
    await loadFileSession('a');
    setFileSessionText('a', 'mine');
    endFileSessionsOf('acct-1', { letGo: new Map([['a', { text: 'mine', baseText: 'an older base' }]]) });
    await flush();
    expect(getFileSession('a')?.text).toBe('mine');
    expect(api.closeExternalFile).not.toHaveBeenCalled();
    endFileSessionsOf('acct-1', { letGo: answeredSessionsOf('acct-1', new Set(['a'])) });
    await flush();
    expect(getFileSession('a')).toBeUndefined();
    expect(api.closeExternalFile).toHaveBeenCalledWith({ id: 'a' });
  });

  it('fileWorkSettledOf waits for a read, a save and an action of that account only', async () => {
    const read = deferred<unknown>();
    api.openExternalFile.mockImplementationOnce(() => read.promise);
    const load = loadFileSession('r');
    expect(fileWorkRunningOf('acct-1')).toBe(true);
    let settled = false;
    const waiting = fileWorkSettledOf('acct-1').then(() => {
      settled = true;
    });
    await flush();
    expect(settled).toBe(false);
    read.resolve({ ok: true, file: doc({ id: 'r' }) });
    await load;
    // A save that starts before the first wait ended is waited for too.
    setFileSessionText('r', 'mine');
    const write = deferred<unknown>();
    api.saveExternalFile.mockImplementationOnce(() => write.promise);
    const save = saveFileSession('r');
    await flush();
    expect(settled).toBe(false);
    write.resolve({ ok: true, hash: 'h1' });
    await save;
    setFileSessionText('r', 'mine again');
    const choice = deferred<unknown>();
    api.externalFileConflictChoice.mockImplementationOnce(() => choice.promise);
    const reload = reloadFileSessionFromDisk('r');
    await flush();
    expect(settled).toBe(false);
    choice.resolve({ ok: true, file: doc({ id: 'r', text: 'disk' }), recoveredBackupId: 'b1' });
    await reload;
    await waiting;
    expect(settled).toBe(true);
    expect(fileWorkRunningOf('acct-1')).toBe(false);
    // Another account's running save is not this account's work.
    setFileSessionsAccount('acct-2');
    await loadFileSession('x');
    setFileSessionText('x', 'other');
    const other = deferred<unknown>();
    api.saveExternalFile.mockImplementationOnce(() => other.promise);
    const otherSave = saveFileSession('x');
    expect(fileWorkRunningOf('acct-2')).toBe(true);
    expect(fileWorkRunningOf('acct-1')).toBe(false);
    other.resolve({ ok: true, hash: 'h2' });
    await otherSave;
  });

  it('typing while "Load the disk version" runs is refused, so the kept copy holds everything typed', async () => {
    await loadFileSession('f1');
    setFileSessionText('f1', 'mine');
    const choice = deferred<unknown>();
    api.externalFileConflictChoice.mockImplementationOnce(() => choice.promise);
    const reload = reloadFileSessionFromDisk('f1');
    expect(isReloadingFromDisk('f1')).toBe(true);
    setFileSessionText('f1', 'mine, typed on');
    expect(getFileSession('f1')?.text).toBe('mine');
    choice.resolve({ ok: true, file: doc({ id: 'f1', text: 'disk' }), recoveredBackupId: 'b1' });
    await reload;
    // Main kept exactly the text the editor had: nothing typed was left out of it.
    expect(api.externalFileConflictChoice).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'f1', choice: 'reload-from-disk', text: 'mine' }),
    );
    expect(getFileSession('f1')?.text).toBe('disk');
    expect(isReloadingFromDisk('f1')).toBe(false);
    setFileSessionText('f1', 'disk, typed after');
    expect(getFileSession('f1')?.text).toBe('disk, typed after');
  });
});

