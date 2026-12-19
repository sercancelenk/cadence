import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The file-mode controller against fake Electron parts and real temp files: paths enter only from Finder,
 * argv or the dialog; the renderer gets ids; IPC sender, lock and account checks; the quit / close question.
 */

const require = createRequire(import.meta.url);
type Handler = (event: { sender: unknown }, payload?: unknown) => unknown;
const { createExternalFilesController, filePathsFromArgv } = require('./index.cjs') as {
  createExternalFilesController: (d: Record<string, unknown>) => Controller;
  filePathsFromArgv: (argv: unknown, f: typeof fs) => string[];
};
const { createBackupStore } = require('./backups.cjs') as { createBackupStore: (d: Record<string, unknown>) => unknown };

type Controller = {
  openPath: (p: unknown) => void;
  openFromMenu: () => Promise<{ ok: boolean }>;
  markReady: () => void;
  onGateChange: () => void;
  onMainRendererReset: () => void;
  registerIpc: (ipc: FakeIpc) => void;
  holdQuit: () => boolean;
  guardWindowClose: (win: FakeWindow, isQuitting: () => boolean) => void;
  confirmBeforeExit: () => Promise<boolean>;
  queuedCount: () => number;
};

class FakeIpc {
  handlers = new Map<string, Handler>();
  listeners = new Map<string, Handler>();
  handle(ch: string, fn: Handler) {
    this.handlers.set(ch, fn);
  }
  on(ch: string, fn: Handler) {
    this.listeners.set(ch, fn);
  }
  invoke(ch: string, sender: unknown, payload?: unknown) {
    const fn = this.handlers.get(ch);
    if (!fn) throw new Error(`no handler ${ch}`);
    return fn({ sender }, payload);
  }
  send(ch: string, sender: unknown, payload?: unknown) {
    const fn = this.listeners.get(ch);
    if (!fn) throw new Error(`no listener ${ch}`);
    fn({ sender }, payload);
  }
}

class FakeContents extends EventEmitter {
  sent: Array<[string, unknown]> = [];
  crashed = false;
  isDestroyed() {
    return false;
  }
  isLoading() {
    return false;
  }
  isCrashed() {
    return this.crashed;
  }
  send(ch: string, payload?: unknown) {
    this.sent.push([ch, payload]);
  }
}

class FakeWindow extends EventEmitter {
  webContents = new FakeContents();
  destroyed = false;
  closeCalls = 0;
  isDestroyed() {
    return this.destroyed;
  }
  /** Emits 'close' like Electron; returns whether the window really closed. */
  tryClose(prevent?: boolean) {
    let prevented = !!prevent;
    const event = {
      preventDefault: () => {
        prevented = true;
      },
      get defaultPrevented() {
        return prevented;
      },
    };
    this.emit('close', event);
    if (!prevented) this.destroyed = true;
    return !prevented;
  }
  close() {
    this.closeCalls += 1;
    this.tryClose();
  }
}

let dir: string;
let backupRoot: string;
let allowed: boolean;
let account: string | null;
let win: FakeWindow;
let ipc: FakeIpc;
let ctl: Controller;
let deps: Record<string, ReturnType<typeof vi.fn> | unknown>;
let saveDialogPath: string | null;
let openDialogPath: string | null;
let importBlocked: unknown;

function setup() {
  ipc = new FakeIpc();
  win = new FakeWindow();
  deps = {
    fs,
    gate: { contentAllowed: () => allowed },
    currentAccount: () => account,
    backups: createBackupStore({
      fs,
      rootDir: () => backupRoot,
      getKey: () => crypto.createHash('sha256').update('k').digest(),
      getPreviousKeys: () => [],
    }),
    dialog: {
      showOpenDialog: vi.fn(async () => (openDialogPath ? { canceled: false, filePaths: [openDialogPath] } : { canceled: true, filePaths: [] })),
      showSaveDialog: vi.fn(async () => (saveDialogPath ? { canceled: false, filePath: saveDialogPath } : { canceled: true })),
    },
    shell: { showItemInFolder: vi.fn() },
    getMainWindow: () => (win.destroyed ? null : win),
    isMainWindowSender: (s: unknown) => s === win.webContents,
    showMainWindow: vi.fn(),
    importBlocked: () => importBlocked,
    onQuitResume: vi.fn(),
    onQuitCancelled: vi.fn(),
  };
  ctl = createExternalFilesController(deps);
  ctl.registerIpc(ipc);
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-xctl-'));
  backupRoot = path.join(dir, 'userData', 'external-file-backups');
  allowed = true;
  account = 'acct-1';
  saveDialogPath = null;
  openDialogPath = null;
  importBlocked = null;
  setup();
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function file(name: string, content: string | Buffer) {
  const p = path.join(dir, name);
  fs.writeFileSync(p, content);
  return p;
}

const main = () => win.webContents;
async function take() {
  return (await ipc.invoke('externalFile:takePending', main())) as { files: { id: string; name: string; dirLabel: string }[] };
}
async function openAndRead(p: string) {
  ctl.markReady();
  ctl.openPath(p);
  const { files } = await take();
  const r = (await ipc.invoke('externalFile:read', main(), { id: files[0].id })) as { ok: boolean; file: Record<string, unknown> };
  return { id: files[0].id, read: r };
}

describe('provenance: paths only from Finder, argv and the dialog', () => {
  it('the renderer gets an id and names, never a path', async () => {
    const p = file('Plan.md', '# Plan\n');
    const { id, read } = await openAndRead(p);
    expect(read.ok).toBe(true);
    expect(read.file).toMatchObject({ id, name: 'Plan.md', dirLabel: path.basename(dir), text: '# Plan\n', readOnly: false, eol: 'lf' });
    expect(JSON.stringify(read)).not.toContain(dir);
    expect(win.webContents.sent.map((s) => s[0])).toContain('externalFile:pending');
  });

  it('no IPC takes a path: a path in the payload is ignored, an unknown id is refused', async () => {
    ctl.markReady();
    const other = file('other.md', 'secret\n');
    for (const ch of ['externalFile:read', 'externalFile:save', 'externalFile:import', 'externalFile:showInFolder', 'externalFile:conflict-choice', 'externalFile:listBackups', 'externalFile:readBackup']) {
      const r = (await ipc.invoke(ch, main(), { path: other, filePath: other, id: other, choice: 'disk-text', text: 'x', baseHash: 'x' })) as { ok: boolean; error: string };
      expect(r, ch).toMatchObject({ ok: false, error: 'unknown-file' });
    }
    expect(fs.readFileSync(other, 'utf8')).toBe('secret\n');
  });

  it('ignores relative paths, other extensions and NUL bytes from Finder', async () => {
    ctl.markReady();
    ctl.openPath('relative.md');
    ctl.openPath(file('x.html', '<p>'));
    ctl.openPath(`${dir}/a\u0000.md`);
    expect((await take()).files).toEqual([]);
  });

  it('argv: only existing regular files with an allowed extension, no flags or URLs, not the executable', () => {
    const md = file('n.md', 'x');
    const txt = file('t.txt', 'x');
    fs.mkdirSync(path.join(dir, 'd.md'));
    const argv = ['/Applications/Cadence', '--flag', `--x=${md}`, 'cadence://open', md, path.join(dir, 'd.md'), path.join(dir, 'missing.md'), txt, md, file('h.html', '')];
    expect(filePathsFromArgv(argv, fs)).toEqual([md, txt]);
    expect(filePathsFromArgv([md], fs)).toEqual([]);
  });

  it('the same file opened twice keeps one id', async () => {
    const p = file('a.md', 'x');
    ctl.markReady();
    ctl.openPath(p);
    const first = (await take()).files[0].id;
    ctl.openPath(p);
    expect((await take()).files[0].id).toBe(first);
  });

  it('File > Open File… uses the native dialog only', async () => {
    ctl.markReady();
    openDialogPath = file('d.txt', 'from dialog\n');
    const r = await ctl.openFromMenu();
    expect(r.ok).toBe(true);
    expect((await take()).files.map((f) => f.name)).toEqual(['d.txt']);
  });

  it('⌘O brings the main window forward before the Open dialog shows (it may be hidden in the menu bar)', async () => {
    ctl.markReady();
    const order: string[] = [];
    (deps.showMainWindow as ReturnType<typeof vi.fn>).mockImplementation(() => order.push('show'));
    const dlg = (deps.dialog as { showOpenDialog: ReturnType<typeof vi.fn> }).showOpenDialog;
    dlg.mockImplementation(async () => {
      order.push('dialog');
      return { canceled: true, filePaths: [] };
    });
    await ctl.openFromMenu();
    expect(order[0]).toBe('show');
    expect(order).toContain('dialog');
  });
});

describe('lock', () => {
  it('while locked: paths wait in memory, nothing is read; on unlock they are registered', async () => {
    allowed = false;
    const p = file('l.md', 'x');
    const readSpy = vi.spyOn(fs, 'readFileSync');
    ctl.openPath(p); // before ready
    ctl.markReady();
    ctl.openPath(p);
    expect(ctl.queuedCount()).toBe(1);
    expect(readSpy).not.toHaveBeenCalled();
    expect((await take()).files).toEqual([]);
    expect(await ipc.invoke('externalFile:openDialog', main())).toMatchObject({ ok: false, error: 'locked' });
    readSpy.mockRestore();
    allowed = true;
    ctl.onGateChange();
    expect(ctl.queuedCount()).toBe(0);
    expect((await take()).files.map((f) => f.name)).toEqual(['l.md']);
    expect(deps.showMainWindow).toHaveBeenCalled();
  });

  it('every content IPC refuses while locked', async () => {
    const { id } = await openAndRead(file('a.md', 'x'));
    allowed = false;
    for (const ch of ['externalFile:read', 'externalFile:save', 'externalFile:import', 'externalFile:conflict-choice']) {
      expect(await ipc.invoke(ch, main(), { id, text: 'y', baseHash: 'z', choice: 'disk-text' }), ch).toMatchObject({ ok: false, error: 'locked' });
    }
  });

  it('another account cannot use the id, and does not take its pending files', async () => {
    const { id } = await openAndRead(file('a.md', 'x'));
    account = 'acct-2';
    expect(await ipc.invoke('externalFile:read', main(), { id })).toMatchObject({ ok: false, error: 'unknown-file' });
    account = 'acct-1';
    ctl.openPath(file('b.md', 'y'));
    account = 'acct-2';
    expect((await take()).files).toEqual([]);
  });

  it('a sender other than the main window gets nothing', async () => {
    const { id } = await openAndRead(file('a.md', 'x'));
    const stranger = new FakeContents();
    expect(await ipc.invoke('externalFile:read', stranger, { id })).toMatchObject({ ok: false, error: 'invalid' });
    expect(await ipc.invoke('externalFile:save', stranger, { id, text: 'y', baseHash: 'x' })).toMatchObject({ ok: false, error: 'invalid' });
    expect(await ipc.invoke('externalFile:takePending', stranger)).toEqual({ ok: true, files: [] });
  });
});

describe('save and conflicts through IPC', () => {
  it('saves with the base hash, backs up first, and the next save uses the new hash', async () => {
    const p = file('a.md', 'one\r\n');
    const { id, read } = await openAndRead(p);
    const r1 = (await ipc.invoke('externalFile:save', main(), { id, text: 'one\ntwo\n', baseHash: read.file.hash })) as { ok: boolean; hash: string; backupId: string };
    expect(r1).toMatchObject({ ok: true, method: 'rename' });
    expect(fs.readFileSync(p, 'utf8')).toBe('one\r\ntwo\r\n');
    const backups = (await ipc.invoke('externalFile:listBackups', main(), { id })) as { backups: { backupId: string }[] };
    expect(backups.backups).toHaveLength(1);
    const back = (await ipc.invoke('externalFile:readBackup', main(), { id, backupId: backups.backups[0].backupId })) as { text: string };
    expect(back.text).toBe('one\n');
    // The old hash no longer counts.
    expect(await ipc.invoke('externalFile:save', main(), { id, text: 'x', baseHash: read.file.hash })).toMatchObject({ ok: false, error: 'changed-on-disk' });
    expect(await ipc.invoke('externalFile:save', main(), { id, text: 'three\n', baseHash: r1.hash })).toMatchObject({ ok: true });
  });

  it('a backup can be saved as a new file: its exact bytes, through the safe writer; the open file is untouched', async () => {
    const original = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('eski\r\n')]);
    const p = file('b.md', original);
    const { id, read } = await openAndRead(p);
    await ipc.invoke('externalFile:save', main(), { id, text: 'yeni\n', baseHash: read.file.hash });
    const { backups } = (await ipc.invoke('externalFile:listBackups', main(), { id })) as { backups: { backupId: string; kind: string; createdAt: number }[] };
    expect(backups[0]).toMatchObject({ kind: 'original' });
    expect(typeof backups[0].createdAt).toBe('number');
    const target = path.join(dir, 'restored.md');
    saveDialogPath = target;
    const r = await ipc.invoke('externalFile:saveBackupAs', main(), { id, backupId: backups[0].backupId });
    expect(r).toMatchObject({ ok: true, name: 'restored.md', method: 'created' });
    expect(fs.readFileSync(target).equals(original)).toBe(true);
    expect(fs.readFileSync(p).equals(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('yeni\r\n')]))).toBe(true);
    // Cancel in the dialog writes nothing; an unknown backup id is refused before any dialog.
    saveDialogPath = null;
    expect(await ipc.invoke('externalFile:saveBackupAs', main(), { id, backupId: backups[0].backupId })).toMatchObject({ ok: false, canceled: true });
    expect(await ipc.invoke('externalFile:saveBackupAs', main(), { id, backupId: '../x' })).toMatchObject({ ok: false, error: 'invalid' });
    expect(await ipc.invoke('externalFile:saveBackupAs', { stranger: true }, { id, backupId: backups[0].backupId })).toMatchObject({ ok: false, error: 'invalid' });
  });

  it('changed on disk: refused; disk-text shows it; reload keeps my text as a backup; save-as writes a new file', async () => {
    const p = file('a.md', 'base\n');
    const { id, read } = await openAndRead(p);
    fs.writeFileSync(p, 'theirs\n');
    expect(await ipc.invoke('externalFile:save', main(), { id, text: 'mine\n', baseHash: read.file.hash })).toMatchObject({ ok: false, error: 'changed-on-disk' });
    expect(fs.readFileSync(p, 'utf8')).toBe('theirs\n');

    expect(await ipc.invoke('externalFile:conflict-choice', main(), { id, choice: 'disk-text' })).toMatchObject({ ok: true, diskText: 'theirs\n' });

    const reloaded = (await ipc.invoke('externalFile:conflict-choice', main(), { id, choice: 'reload-from-disk', text: 'mine\n' })) as { ok: boolean; file: { text: string; hash: string }; recoveredBackupId: string };
    expect(reloaded).toMatchObject({ ok: true, file: { text: 'theirs\n' } });
    const kept = (await ipc.invoke('externalFile:readBackup', main(), { id, backupId: reloaded.recoveredBackupId })) as { text: string; kind: string };
    expect(kept).toMatchObject({ text: 'mine\n', kind: 'recovered' });

    fs.writeFileSync(p, 'changed again\n');
    saveDialogPath = path.join(dir, 'a (copy).md');
    const saved = (await ipc.invoke('externalFile:conflict-choice', main(), { id, choice: 'save-as', text: 'mine\n' })) as { ok: boolean; file: { name: string; hash: string } };
    expect(saved).toMatchObject({ ok: true, method: 'created', file: { name: 'a (copy).md', text: 'mine\n' } });
    expect(fs.readFileSync(p, 'utf8')).toBe('changed again\n');
    // The editor now edits the copy under the same id.
    expect(await ipc.invoke('externalFile:save', main(), { id, text: 'mine 2\n', baseHash: saved.file.hash })).toMatchObject({ ok: true });
    expect(fs.readFileSync(saveDialogPath, 'utf8')).toBe('mine 2\n');
  });

  it('a backup that cannot be written stops the save and the reload', async () => {
    const p = file('a.md', 'base\n');
    const { id, read } = await openAndRead(p);
    fs.mkdirSync(path.dirname(backupRoot), { recursive: true });
    fs.writeFileSync(backupRoot, 'a file where the folder should be');
    expect(await ipc.invoke('externalFile:save', main(), { id, text: 'new\n', baseHash: read.file.hash })).toMatchObject({ ok: false, error: 'backup-failed' });
    expect(fs.readFileSync(p, 'utf8')).toBe('base\n');
    expect(await ipc.invoke('externalFile:conflict-choice', main(), { id, choice: 'reload-from-disk', text: 'mine' })).toMatchObject({ ok: false, error: 'backup-failed' });
  });

  it('a view-only file is never written', async () => {
    const p = file('m.md', 'a\r\nb\n');
    const { id, read } = await openAndRead(p);
    expect(read.file).toMatchObject({ readOnly: true, readOnlyReason: 'mixed-eol' });
    expect(await ipc.invoke('externalFile:save', main(), { id, text: 'x', baseHash: read.file.hash })).toMatchObject({ ok: false, error: 'read-only' });
    expect(fs.readFileSync(p, 'utf8')).toBe('a\r\nb\n');
  });

  it('import returns the text and leaves the file alone; it follows the export/import policy', async () => {
    const p = file('i.txt', 'içerik\n');
    const before = fs.statSync(p).mtimeMs;
    const { id } = await openAndRead(p);
    expect(await ipc.invoke('externalFile:import', main(), { id })).toEqual({ ok: true, name: 'i.txt', ext: 'txt', text: 'içerik\n' });
    expect(fs.statSync(p).mtimeMs).toBe(before);
    importBlocked = { ok: false, reason: 'policy-disabled', error: 'disabled' };
    expect(await ipc.invoke('externalFile:import', main(), { id })).toMatchObject({ ok: false, reason: 'policy-disabled' });
  });

  it('Show in Finder resolves the id in main', async () => {
    const p = file('s.md', 'x');
    const { id } = await openAndRead(p);
    await ipc.invoke('externalFile:showInFolder', main(), { id });
    expect(deps.shell && (deps.shell as { showItemInFolder: ReturnType<typeof vi.fn> }).showItemInFolder).toHaveBeenCalledWith(fs.realpathSync(p));
  });
});

describe('quit and close', () => {
  const listen = () => ipc.send('externalFile:quit-listening', main(), true);
  const lastCheck = () => {
    const sent = win.webContents.sent.filter((s) => s[0] === 'externalFile:quit-check');
    return sent[sent.length - 1]?.[1] as { requestId: string; reason: string } | undefined;
  };

  it('no listener: the quit is not held', () => {
    expect(ctl.holdQuit()).toBe(false);
  });

  it('held while the renderer listens; "proceed" resumes, "stay" cancels; a wrong id is ignored', () => {
    listen();
    expect(ctl.holdQuit()).toBe(true);
    const req = lastCheck()!;
    expect(req.reason).toBe('quit');
    ipc.send('externalFile:quit-answer', main(), { requestId: 'other', proceed: true });
    expect(deps.onQuitResume).not.toHaveBeenCalled();
    // A second Quit while the question is up keeps waiting for the same answer.
    expect(ctl.holdQuit()).toBe(true);
    ipc.send('externalFile:quit-answer', main(), { requestId: req.requestId, proceed: true });
    expect(deps.onQuitResume).toHaveBeenCalledTimes(1);

    expect(ctl.holdQuit()).toBe(true);
    ipc.send('externalFile:quit-answer', main(), { requestId: lastCheck()!.requestId, proceed: false });
    expect(deps.onQuitCancelled).toHaveBeenCalledTimes(1);
  });

  it('once the renderer reported "nothing unsaved", it is not asked; a crashed renderer is never waited for', () => {
    listen();
    ipc.send('externalFile:dirty-state', main(), false);
    expect(ctl.holdQuit()).toBe(false);
    ipc.send('externalFile:dirty-state', main(), true);
    win.webContents.crashed = true;
    expect(ctl.holdQuit()).toBe(false);
  });

  it('no answer in time means stay, never quit; the renderer is told to take its dialog down', () => {
    vi.useFakeTimers();
    try {
      listen();
      expect(ctl.holdQuit()).toBe(true);
      const req = lastCheck()!;
      vi.advanceTimersByTime(31_000);
      expect(deps.onQuitCancelled).toHaveBeenCalledTimes(1);
      expect(deps.onQuitResume).not.toHaveBeenCalled();
      expect(win.webContents.sent.filter((s) => s[0] === 'externalFile:quit-cancelled')).toEqual([
        ['externalFile:quit-cancelled', { requestId: req.requestId }],
      ]);
      // A late answer to the timed-out question changes nothing.
      ipc.send('externalFile:quit-answer', main(), { requestId: req.requestId, proceed: true });
      expect(deps.onQuitResume).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('the check says whether the app is locked (the renderer cannot save then)', () => {
    listen();
    ctl.holdQuit();
    expect(lastCheck()).toMatchObject({ reason: 'quit', locked: false });
    ipc.send('externalFile:quit-answer', main(), { requestId: lastCheck()!.requestId, proceed: false });
    allowed = false;
    ctl.holdQuit();
    expect(lastCheck()).toMatchObject({ reason: 'quit', locked: true });
  });

  it('a reload or crash of the main window ends the question as "stay"', () => {
    listen();
    ctl.holdQuit();
    ctl.onMainRendererReset();
    expect(deps.onQuitCancelled).toHaveBeenCalledTimes(1);
    expect(ctl.holdQuit()).toBe(false); // listening was reset with the document
  });

  it('window close: asked only when the close would destroy the window; proceed closes it', () => {
    ctl.guardWindowClose(win, () => false);
    listen();
    // The background handler turned the close into a hide: no question.
    expect(win.tryClose(true)).toBe(false);
    expect(lastCheck()).toBeUndefined();
    // A real close is held and asked.
    expect(win.tryClose()).toBe(false);
    const req = lastCheck()!;
    expect(req.reason).toBe('close');
    ipc.send('externalFile:quit-answer', main(), { requestId: req.requestId, proceed: true });
    expect(win.closeCalls).toBe(1);
    expect(win.destroyed).toBe(true);
  });

  it('window close while quitting is not asked again; "stay" keeps the window', () => {
    let quitting = true;
    ctl.guardWindowClose(win, () => quitting);
    listen();
    quitting = false;
    expect(win.tryClose()).toBe(false);
    ipc.send('externalFile:quit-answer', main(), { requestId: lastCheck()!.requestId, proceed: false });
    expect(win.destroyed).toBe(false);
    quitting = true;
    expect(win.tryClose()).toBe(true);
  });

  it('before an update install the renderer is asked and its answer decides', async () => {
    expect(await ctl.confirmBeforeExit()).toBe(true);
    listen();
    const pending = ctl.confirmBeforeExit();
    ipc.send('externalFile:quit-answer', main(), { requestId: lastCheck()!.requestId, proceed: false });
    expect(await pending).toBe(false);
  });

  it('the close permission is single use: a close blocked after it was given is asked again next time', () => {
    let hide = false;
    // The background handler (attached first) may turn the allowed close into a hide.
    win.on('close', (event: { preventDefault: () => void }) => {
      if (hide) event.preventDefault();
    });
    ctl.guardWindowClose(win, () => false);
    listen();
    expect(win.tryClose()).toBe(false);
    const first = lastCheck()!;
    hide = true;
    ipc.send('externalFile:quit-answer', main(), { requestId: first.requestId, proceed: true });
    expect(win.closeCalls).toBe(1);
    expect(win.destroyed).toBe(false);
    hide = false;
    // A later real close is asked again, not waved through.
    expect(win.tryClose()).toBe(false);
    expect(lastCheck()!.requestId).not.toBe(first.requestId);
    expect(win.destroyed).toBe(false);
  });

  it('the close permission is consumed even when the page itself then keeps the window (beforeunload)', () => {
    ctl.guardWindowClose(win, () => false);
    listen();
    // Our handler lets the allowed close through; the page's beforeunload keeps the window afterwards.
    const original = win.tryClose.bind(win);
    win.close = () => {
      win.closeCalls += 1;
      original();
      win.destroyed = false;
    };
    expect(win.tryClose()).toBe(false);
    ipc.send('externalFile:quit-answer', main(), { requestId: lastCheck()!.requestId, proceed: true });
    expect(win.closeCalls).toBe(1);
    const before = lastCheck()!.requestId;
    expect(win.tryClose()).toBe(false);
    expect(lastCheck()!.requestId).not.toBe(before);
  });
});

describe('quit / close question: shown, then no time limit', () => {
  const listen = () => ipc.send('externalFile:quit-listening', main(), true);
  const lastCheck = () => {
    const sent = win.webContents.sent.filter((s) => s[0] === 'externalFile:quit-check');
    return sent[sent.length - 1]?.[1] as { requestId: string } | undefined;
  };
  const cancelledSent = () => win.webContents.sent.filter((s) => s[0] === 'externalFile:quit-cancelled');

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('once shown, main waits for the user past the time limit; the answer still decides', () => {
    listen();
    expect(ctl.holdQuit()).toBe(true);
    const req = lastCheck()!;
    ipc.send('externalFile:quit-shown', main(), { requestId: req.requestId });
    vi.advanceTimersByTime(10 * 60_000);
    expect(deps.onQuitCancelled).not.toHaveBeenCalled();
    expect(cancelledSent()).toEqual([]);
    // Still the same open question.
    expect(ctl.holdQuit()).toBe(true);
    ipc.send('externalFile:quit-answer', main(), { requestId: req.requestId, proceed: true });
    expect(deps.onQuitResume).toHaveBeenCalledTimes(1);
  });

  it('a "shown" from another sender or for another id does not stop the limit', () => {
    listen();
    ctl.holdQuit();
    const req = lastCheck()!;
    ipc.send('externalFile:quit-shown', new FakeContents(), { requestId: req.requestId });
    ipc.send('externalFile:quit-shown', main(), { requestId: 'other' });
    ipc.send('externalFile:quit-shown', main(), null);
    vi.advanceTimersByTime(31_000);
    expect(deps.onQuitCancelled).toHaveBeenCalledTimes(1);
    expect(deps.onQuitResume).not.toHaveBeenCalled();
    expect(cancelledSent()).toEqual([['externalFile:quit-cancelled', { requestId: req.requestId }]]);
  });

  it('a renderer that dies after showing the question means "stay", never "go ahead"', () => {
    listen();
    ctl.holdQuit();
    ipc.send('externalFile:quit-shown', main(), { requestId: lastCheck()!.requestId });
    win.webContents.emit('render-process-gone', {}, { reason: 'crashed' });
    expect(deps.onQuitCancelled).toHaveBeenCalledTimes(1);
    expect(deps.onQuitResume).not.toHaveBeenCalled();
  });

  it('a window closed while asked ends a close question as "stay"; the listeners go with the question', () => {
    ctl.guardWindowClose(win, () => false);
    listen();
    expect(win.tryClose()).toBe(false);
    ipc.send('externalFile:quit-shown', main(), { requestId: lastCheck()!.requestId });
    win.webContents.emit('destroyed');
    expect(win.closeCalls).toBe(0);
    expect(win.webContents.listenerCount('render-process-gone')).toBe(0);
    expect(win.webContents.listenerCount('destroyed')).toBe(0);
  });

  it('an answered question leaves no crash listeners behind', () => {
    listen();
    ctl.holdQuit();
    ipc.send('externalFile:quit-answer', main(), { requestId: lastCheck()!.requestId, proceed: false });
    expect(win.webContents.listenerCount('render-process-gone')).toBe(0);
    expect(win.webContents.listenerCount('destroyed')).toBe(0);
  });
});
