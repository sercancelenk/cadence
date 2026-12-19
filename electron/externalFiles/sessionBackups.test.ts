import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * File mode is fully temporary (owner decision 2026-12-20): a file's backups live only while it is open.
 * They go on close, sign-out / account switch, quit and at the next start, except when the file on disk may
 * not be whole (a write marker in its backup folder), and deletion never leaves the backup root.
 */

const require = createRequire(import.meta.url);

type SweepResult = { removedFiles: number; keptDirs: number };
type Store = {
  writeBackup: (a: string, p: string, b: Buffer, k: 'original' | 'recovered') => { ok: boolean; backupId?: string; error?: string };
  listBackups: (a: string, p: string) => { backupId: string; kind: string }[];
  readBackup: (a: string, p: string, id: unknown) => { ok: boolean; bytes?: Buffer };
  dirFor: (a: string, p: string) => string | null;
  beginWrite: (a: string, p: string) => { ok: true; existed: boolean; damageExisted: boolean } | { ok: false; error: string };
  endWrite: (a: string, p: string) => boolean;
  endDamage: (a: string, p: string) => boolean;
  hasWriteMarker: (a: string, p: string) => boolean;
  hasDamageMark: (a: string, p: string) => boolean;
  removeFileBackups: (a: string, p: string) => SweepResult;
  sweepAccount: (a: string) => SweepResult;
  sweepAll: (except?: string | null) => SweepResult;
};
const { createBackupStore, WRITE_MARKER_NAME } = require('./backups.cjs') as {
  createBackupStore: (d: Record<string, unknown>) => Store;
  WRITE_MARKER_NAME: string;
};
const { createExternalFilesController } = require('./index.cjs') as {
  createExternalFilesController: (d: Record<string, unknown>) => Controller;
};

type Handler = (event: { sender: unknown }, payload?: unknown) => unknown;
type Controller = {
  openPath: (p: unknown) => void;
  markReady: () => void;
  registerIpc: (ipc: FakeIpc) => void;
  onAccountChanged: (current: string | null) => void;
  onQuit: () => void;
  onMainRendererReset: (reason?: 'closed' | 'navigated' | 'crashed') => void;
  queuedCount: () => number;
};

class FakeIpc {
  handlers = new Map<string, Handler>();
  handle(ch: string, fn: Handler) {
    this.handlers.set(ch, fn);
  }
  on() {
    /* listeners are not used here */
  }
  invoke(ch: string, sender: unknown, payload?: unknown) {
    const fn = this.handlers.get(ch);
    if (!fn) throw new Error(`no handler ${ch}`);
    return fn({ sender }, payload);
  }
}

const sender = { isDestroyed: () => false, isLoading: () => false, send: () => undefined };
const KEY = crypto.createHash('sha256').update('k').digest();

let dir: string;
let root: string;
let outside: string;
let account: string | null;
let contentAllowed: boolean;

function makeStore(): Store {
  return createBackupStore({ fs, rootDir: () => root, getKey: () => KEY, getPreviousKeys: () => [] });
}

function makeController(fsImpl: typeof fs, backups: Store, extra: Record<string, unknown> = {}) {
  const ipc = new FakeIpc();
  const ctl = createExternalFilesController({
    fs: fsImpl,
    gate: { contentAllowed: () => contentAllowed },
    currentAccount: () => account,
    backups,
    dialog: { showOpenDialog: vi.fn(), showSaveDialog: vi.fn() },
    shell: { showItemInFolder: vi.fn() },
    getMainWindow: () => ({ isDestroyed: () => false, webContents: sender }),
    isMainWindowSender: (s: unknown) => s === sender,
    showMainWindow: vi.fn(),
    importBlocked: () => null,
    onQuitResume: vi.fn(),
    onQuitCancelled: vi.fn(),
    ...extra,
  });
  ctl.registerIpc(ipc);
  ctl.markReady();
  return { ctl, ipc };
}

async function open(ctx: { ctl: Controller; ipc: FakeIpc }, p: string) {
  ctx.ctl.openPath(p);
  const taken = (await ctx.ipc.invoke('externalFile:takePending', sender)) as { files: { id: string; name: string }[] };
  const id = taken.files.find((f) => f.name === path.basename(p))!.id;
  const read = (await ctx.ipc.invoke('externalFile:read', sender, { id })) as { ok: boolean; file: { hash: string; interruptedSave: boolean } };
  expect(read.ok).toBe(true);
  return { id, hash: read.file.hash, interruptedSave: read.file.interruptedSave };
}

async function save(ctx: { ipc: FakeIpc }, id: string, text: string, baseHash: string) {
  return (await ctx.ipc.invoke('externalFile:save', sender, { id, text, baseHash })) as { ok: boolean; error?: string; hash?: string };
}

function file(name: string, content: string) {
  const p = path.join(dir, name);
  fs.writeFileSync(p, content);
  return fs.realpathSync(p);
}

/** Every regular file under `d`, relative. */
function filesUnder(d: string): string[] {
  if (!fs.existsSync(d)) return [];
  const out: string[] = [];
  const walk = (p: string, rel: string) => {
    for (const name of fs.readdirSync(p)) {
      const full = path.join(p, name);
      const st = fs.lstatSync(full);
      if (st.isDirectory()) walk(full, path.join(rel, name));
      else out.push(path.join(rel, name));
    }
  };
  walk(d, '');
  return out;
}

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-xsess-')));
  root = path.join(dir, 'userData', 'external-file-backups');
  outside = path.join(dir, 'outside');
  fs.mkdirSync(outside, { recursive: true });
  account = 'acct-1';
  contentAllowed = true;
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('store: session-scoped deletion', () => {
  it('removeFileBackups removes that file\'s backups and the empty folders, nothing of another file or account', () => {
    const s = makeStore();
    const a = file('a.md', 'a');
    const b = file('b.md', 'b');
    s.writeBackup('acct-1', a, Buffer.from('a0'), 'original');
    s.writeBackup('acct-1', a, Buffer.from('a1'), 'recovered');
    s.writeBackup('acct-1', b, Buffer.from('b0'), 'original');
    s.writeBackup('acct-2', a, Buffer.from('other account'), 'original');
    s.removeFileBackups('acct-1', a);
    expect(fs.existsSync(s.dirFor('acct-1', a)!)).toBe(false);
    expect(s.listBackups('acct-1', b)).toHaveLength(1);
    expect(s.listBackups('acct-2', a)).toHaveLength(1);
    s.removeFileBackups('acct-1', b);
    // The account folder goes once it is empty.
    expect(fs.existsSync(path.join(root, 'acct-1'))).toBe(false);
    expect(fs.existsSync(path.join(root, 'acct-2'))).toBe(true);
  });

  it('sweepAll removes every account\'s backups (start-up after a crash), sweepAccount only that account', () => {
    const s = makeStore();
    const a = file('a.md', 'a');
    s.writeBackup('acct-1', a, Buffer.from('1'), 'original');
    s.writeBackup('acct-2', a, Buffer.from('2'), 'original');
    s.writeBackup('acct-3', a, Buffer.from('3'), 'original');
    s.sweepAccount('acct-2');
    expect(fs.existsSync(path.join(root, 'acct-2'))).toBe(false);
    expect(s.listBackups('acct-1', a)).toHaveLength(1);
    // A fresh store is what the next start sees.
    makeStore().sweepAll();
    expect(filesUnder(root)).toEqual([]);
    expect(fs.readdirSync(root)).toEqual([]);
  });

  it('rule 3: a folder with a write marker survives close, account sweep and start-up sweep', () => {
    const s = makeStore();
    const a = file('a.md', 'a');
    const b = file('b.md', 'b');
    s.writeBackup('acct-1', a, Buffer.from('before the crash'), 'original');
    expect(s.beginWrite('acct-1', a)).toEqual({ ok: true, existed: false, damageExisted: false });
    s.writeBackup('acct-1', b, Buffer.from('normal'), 'original');
    // The app died here: no endWrite.
    const next = makeStore();
    expect(next.hasWriteMarker('acct-1', a)).toBe(true);
    next.removeFileBackups('acct-1', a);
    next.sweepAccount('acct-1');
    next.sweepAll();
    expect(next.listBackups('acct-1', a)).toHaveLength(1);
    expect(next.readBackup('acct-1', a, next.listBackups('acct-1', a)[0].backupId).bytes!.toString()).toBe('before the crash');
    expect(next.listBackups('acct-1', b)).toEqual([]);
    // Once the marker is cleared it follows the normal rule.
    expect(next.endWrite('acct-1', a)).toBe(true);
    next.sweepAll();
    expect(fs.existsSync(path.join(root, 'acct-1'))).toBe(false);
  });

  it('a marker that already exists is reported, not rewritten; pruning waits while it is there', () => {
    const s = makeStore();
    const a = file('a.md', 'a');
    s.writeBackup('acct-1', a, Buffer.from('v0'), 'original');
    expect(s.beginWrite('acct-1', a)).toEqual({ ok: true, existed: false, damageExisted: false });
    expect(s.beginWrite('acct-1', a)).toEqual({ ok: true, existed: true, damageExisted: false });
    for (let i = 1; i < 9; i += 1) s.writeBackup('acct-1', a, Buffer.from(`v${i}`), 'original');
    expect(s.listBackups('acct-1', a)).toHaveLength(9);
  });

  it('with a marker, originals are not pruned; recovered copies are never pruned', () => {
    const s = makeStore();
    const a = file('a.md', 'a');
    s.writeBackup('acct-1', a, Buffer.from('o0'), 'original');
    s.beginWrite('acct-1', a);
    let clock = 0;
    for (let i = 1; i < 8; i += 1) s.writeBackup('acct-1', a, Buffer.from(`o${i}`), 'original');
    for (let i = 0; i < 9; i += 1) {
      clock += 1;
      s.writeBackup('acct-1', a, Buffer.from(`r${i}-${clock}`), 'recovered');
    }
    const list = s.listBackups('acct-1', a);
    expect(list.filter((b) => b.kind === 'original')).toHaveLength(8);
    expect(list.filter((b) => b.kind === 'recovered')).toHaveLength(9);
  });

  it('a marker this call created is removed again when it cannot be made durable', () => {
    let markerFd = -1;
    const failing = {
      ...fs,
      openSync: (p: fs.PathLike, flags?: fs.OpenMode, mode?: fs.Mode) => {
        const fd = fs.openSync(p, flags, mode);
        if (String(p).endsWith(WRITE_MARKER_NAME)) markerFd = fd;
        return fd;
      },
      fsyncSync: (fd: number) => {
        if (fd === markerFd) throw Object.assign(new Error('io'), { code: 'EIO' });
        return fs.fsyncSync(fd);
      },
    } as unknown as typeof fs;
    const s = createBackupStore({ fs: failing, rootDir: () => root, getKey: () => KEY, getPreviousKeys: () => [] });
    const a = file('a.md', 'a');
    s.writeBackup('acct-1', a, Buffer.from('a0'), 'original');
    expect(s.beginWrite('acct-1', a)).toEqual({ ok: false, error: 'marker-write-failed: EIO' });
    expect(fs.existsSync(path.join(s.dirFor('acct-1', a)!, WRITE_MARKER_NAME))).toBe(false);
  });

  it('a marker name planted as a symlink is never written through', () => {
    const s = makeStore();
    const a = file('a.md', 'a');
    s.writeBackup('acct-1', a, Buffer.from('v0'), 'original');
    const victim = path.join(outside, 'victim.txt');
    fs.writeFileSync(victim, 'keep me');
    fs.symlinkSync(victim, path.join(s.dirFor('acct-1', a)!, WRITE_MARKER_NAME));
    expect(s.beginWrite('acct-1', a)).toEqual({ ok: true, existed: true, damageExisted: false });
    expect(fs.readFileSync(victim, 'utf8')).toBe('keep me');
  });
});

describe('store: deletion never leaves the backup root', () => {
  const fakeBackup = '1766000000000-original-abcdef01.sealed.bak';

  it('a symlinked account folder is not followed', () => {
    const s = makeStore();
    const a = file('a.md', 'a');
    const key = path.basename(s.dirFor('acct-1', a)!);
    fs.mkdirSync(path.join(outside, key), { recursive: true });
    fs.writeFileSync(path.join(outside, key, fakeBackup), 'not ours');
    fs.mkdirSync(root, { recursive: true });
    fs.symlinkSync(outside, path.join(root, 'acct-1'));
    s.removeFileBackups('acct-1', a);
    s.sweepAccount('acct-1');
    s.sweepAll();
    expect(fs.readFileSync(path.join(outside, key, fakeBackup), 'utf8')).toBe('not ours');
    expect(fs.lstatSync(path.join(root, 'acct-1')).isSymbolicLink()).toBe(true);
  });

  it('a symlinked file folder is not followed', () => {
    const s = makeStore();
    const a = file('a.md', 'a');
    s.writeBackup('acct-1', file('other.md', 'o'), Buffer.from('x'), 'original');
    const key = path.basename(s.dirFor('acct-1', a)!);
    fs.writeFileSync(path.join(outside, fakeBackup), 'not ours');
    fs.symlinkSync(outside, path.join(root, 'acct-1', key));
    s.removeFileBackups('acct-1', a);
    s.sweepAll();
    expect(fs.readFileSync(path.join(outside, fakeBackup), 'utf8')).toBe('not ours');
  });

  it('a backup root that is itself a symlink: nothing is deleted', () => {
    const a = file('a.md', 'a');
    const realRoot = path.join(outside, 'real-root');
    root = realRoot;
    const s = makeStore();
    s.writeBackup('acct-1', a, Buffer.from('x'), 'original');
    root = path.join(dir, 'link-root');
    fs.symlinkSync(realRoot, root);
    const linked = makeStore();
    linked.removeFileBackups('acct-1', a);
    linked.sweepAll();
    expect(filesUnder(realRoot)).toHaveLength(1);
  });

  it('crafted names: only names this module writes are removed; bad account ids touch nothing', () => {
    const s = makeStore();
    const a = file('a.md', 'a');
    s.writeBackup('acct-1', a, Buffer.from('x'), 'original');
    const d = s.dirFor('acct-1', a)!;
    fs.writeFileSync(path.join(d, 'README.txt'), 'foreign');
    fs.writeFileSync(path.join(d, `${fakeBackup}.extra`), 'foreign');
    const victim = path.join(outside, 'victim.bak');
    fs.writeFileSync(victim, 'keep');
    fs.symlinkSync(victim, path.join(d, '1766000000001-original-abcdef02.plain.bak'));
    fs.mkdirSync(path.join(root, 'acct-1', 'not-a-hash'));
    fs.writeFileSync(path.join(root, 'acct-1', 'not-a-hash', fakeBackup), 'foreign');
    fs.writeFileSync(path.join(root, 'stray.bak'), 'foreign');
    for (const bad of ['..', '../outside', '.', '', 'a/b']) {
      s.removeFileBackups(bad, a);
      s.sweepAccount(bad);
    }
    expect(s.listBackups('acct-1', a).filter((b) => b.backupId !== '1766000000001-original-abcdef02.plain.bak')).toHaveLength(1);
    s.sweepAll();
    expect(fs.readFileSync(victim, 'utf8')).toBe('keep');
    expect(fs.existsSync(path.join(d, 'README.txt'))).toBe(true);
    expect(fs.existsSync(path.join(d, `${fakeBackup}.extra`))).toBe(true);
    expect(fs.lstatSync(path.join(d, '1766000000001-original-abcdef02.plain.bak')).isSymbolicLink()).toBe(true);
    expect(fs.existsSync(path.join(root, 'acct-1', 'not-a-hash', fakeBackup))).toBe(true);
    expect(fs.existsSync(path.join(root, 'stray.bak'))).toBe(true);
    // The real backup is gone; the folder stays because foreign names are in it.
    expect(s.listBackups('acct-1', a).filter((b) => !b.backupId.endsWith('.plain.bak'))).toEqual([]);
  });
});

describe('controller: close, sign-out and quit', () => {
  it('externalFile:close forgets the file and deletes its backups; an id already gone is ok', async () => {
    const s = makeStore();
    const ctx = makeController(fs, s);
    const p = file('a.md', 'one\n');
    const { id, hash } = await open(ctx, p);
    expect(await save(ctx, id, 'two\n', hash)).toMatchObject({ ok: true });
    expect(s.listBackups('acct-1', p)).toHaveLength(1);
    expect(await ctx.ipc.invoke('externalFile:close', sender, { id })).toEqual({ ok: true });
    expect(fs.existsSync(path.join(root, 'acct-1'))).toBe(false);
    expect(await ctx.ipc.invoke('externalFile:read', sender, { id })).toMatchObject({ ok: false, error: 'unknown-file' });
    expect(await ctx.ipc.invoke('externalFile:close', sender, { id })).toEqual({ ok: true });
    // The user's file is the saved one.
    expect(fs.readFileSync(p, 'utf8')).toBe('two\n');
  });

  it('close is validated: main window only, an id string, the current account', async () => {
    const s = makeStore();
    const ctx = makeController(fs, s);
    const p = file('a.md', 'one\n');
    const { id, hash } = await open(ctx, p);
    await save(ctx, id, 'two\n', hash);
    expect(await ctx.ipc.invoke('externalFile:close', { stranger: true }, { id })).toEqual({ ok: false, error: 'invalid' });
    expect(await ctx.ipc.invoke('externalFile:close', sender, { id: 42 })).toEqual({ ok: false, error: 'invalid' });
    expect(await ctx.ipc.invoke('externalFile:close', sender, null)).toEqual({ ok: false, error: 'invalid' });
    account = 'acct-2';
    expect(await ctx.ipc.invoke('externalFile:close', sender, { id })).toEqual({ ok: false, error: 'unknown-file' });
    account = 'acct-1';
    expect(s.listBackups('acct-1', p)).toHaveLength(1);
  });

  it('a close leaves another account\'s backups of the same file alone', async () => {
    const s = makeStore();
    const ctx = makeController(fs, s);
    const p = file('a.md', 'one\n');
    s.writeBackup('acct-2', p, Buffer.from('theirs'), 'original');
    const { id, hash } = await open(ctx, p);
    await save(ctx, id, 'two\n', hash);
    await ctx.ipc.invoke('externalFile:close', sender, { id });
    expect(s.listBackups('acct-1', p)).toEqual([]);
    expect(s.listBackups('acct-2', p)).toHaveLength(1);
  });

  it('a close keeps a folder another open file of the account still uses (backup saved as that file)', async () => {
    const s = makeStore();
    const ctx = makeController(fs, s);
    const a = file('a.md', 'a\n');
    const b = file('b.md', 'b\n');
    const ra = await open(ctx, a);
    const rb = await open(ctx, b);
    await save(ctx, ra.id, 'a2\n', ra.hash);
    await save(ctx, rb.id, 'b2\n', rb.hash);
    await ctx.ipc.invoke('externalFile:close', sender, { id: ra.id });
    expect(s.listBackups('acct-1', a)).toEqual([]);
    expect(s.listBackups('acct-1', b)).toHaveLength(1);
  });

  it('sign-out (or another account) ends the files and deletes the backups of every other account', async () => {
    const s = makeStore();
    const ctx = makeController(fs, s);
    const p = file('a.md', 'one\n');
    const { id, hash } = await open(ctx, p);
    await save(ctx, id, 'two\n', hash);
    // Another account's leftovers: one plain, one kept by a marker.
    const q = file('q.md', 'q\n');
    s.writeBackup('acct-2', p, Buffer.from('theirs'), 'original');
    s.writeBackup('acct-2', q, Buffer.from('kept'), 'original');
    s.beginWrite('acct-2', q);
    // Signing in again as the same account keeps its open files.
    ctx.ctl.onAccountChanged('acct-1');
    expect(s.listBackups('acct-1', p)).toHaveLength(1);
    expect(s.listBackups('acct-2', p)).toEqual([]);
    ctx.ctl.onAccountChanged(null);
    expect(fs.existsSync(path.join(root, 'acct-1'))).toBe(false);
    expect(s.listBackups('acct-2', q)).toHaveLength(1);
    expect(await ctx.ipc.invoke('externalFile:read', sender, { id })).toMatchObject({ ok: false, error: 'unknown-file' });
    expect(await ctx.ipc.invoke('externalFile:recent', sender)).toEqual({ ok: true, files: [] });
  });

  it('quit deletes every backup and forgets every file', async () => {
    const s = makeStore();
    const ctx = makeController(fs, s);
    const p = file('a.md', 'one\n');
    const { id, hash } = await open(ctx, p);
    await save(ctx, id, 'two\n', hash);
    s.writeBackup('acct-2', p, Buffer.from('left from a crash'), 'original');
    ctx.ctl.onQuit();
    expect(filesUnder(root)).toEqual([]);
    expect(await ctx.ipc.invoke('externalFile:read', sender, { id })).toMatchObject({ ok: false, error: 'unknown-file' });
  });
});

describe('controller: rule 3, a backup stays while the file may not be whole', () => {
  /** In-place write (the folder refuses a temp file) that stops part way, and the put-back fails too. */
  function partialWriteFs(target: string) {
    let inPlaceFd: number | null = null;
    let rPlusOpens = 0;
    let armed = true;
    const fake = {
      ...fs,
      openSync: (p: fs.PathLike, flags?: fs.OpenMode, mode?: fs.Mode) => {
        if (armed && flags === 'wx' && String(p).includes('.cadence-')) throw Object.assign(new Error('no create'), { code: 'EACCES' });
        if (armed && flags === 'r+' && String(p) === target) {
          rPlusOpens += 1;
          if (rPlusOpens > 1) throw Object.assign(new Error('gone'), { code: 'EIO' });
          inPlaceFd = fs.openSync(p, flags, mode);
          return inPlaceFd;
        }
        return fs.openSync(p, flags, mode);
      },
      writeSync: (fd: number, buf: Buffer, off?: number, len?: number, pos?: number) => {
        if (armed && fd === inPlaceFd) {
          fs.writeSync(fd, Buffer.from('GARB'), 0, 4, 0);
          throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
        }
        return fs.writeSync(fd, buf, off, len, pos);
      },
    } as unknown as typeof fs;
    return { fake, disarm: () => (armed = false) };
  }

  it('kept after a partial failure and reported on reopen; a later good save does not clear it, only the user\'s discard does', async () => {
    const s = makeStore();
    const p = file('a.md', 'good old text\n');
    const faulty = partialWriteFs(p);
    const ctx = makeController(faulty.fake, s);
    const first = await open(ctx, p);
    expect(first.interruptedSave).toBe(false);
    expect(await save(ctx, first.id, 'new text\n', first.hash)).toMatchObject({ ok: false, error: 'write-failed-partial' });
    expect(fs.readFileSync(p, 'utf8')).not.toBe('good old text\n');
    expect(s.hasWriteMarker('acct-1', p)).toBe(true);
    faulty.disarm();

    // Close, sign-out, quit and the next start all keep it.
    await ctx.ipc.invoke('externalFile:close', sender, { id: first.id });
    ctx.ctl.onAccountChanged(null);
    ctx.ctl.onQuit();
    makeStore().sweepAll();
    expect(s.listBackups('acct-1', p)).toHaveLength(1);

    // Reopened (a new run, same account): the read says so, and Backups shows the old text.
    const again = makeController(fs, makeStore());
    const second = await open(again, p);
    expect(second.interruptedSave).toBe(true);
    const listed = (await again.ipc.invoke('externalFile:listBackups', sender, { id: second.id })) as { backups: { backupId: string }[] };
    expect(listed.backups).toHaveLength(1);
    const text = (await again.ipc.invoke('externalFile:readBackup', sender, { id: second.id, backupId: listed.backups[0].backupId })) as { text: string };
    expect(text.text).toBe('good old text\n');

    // A good save does not clear a marker it found; close still keeps the copy from before the damage.
    const saved = await save(again, second.id, 'fixed\n', second.hash);
    expect(saved).toMatchObject({ ok: true });
    expect(s.hasWriteMarker('acct-1', p)).toBe(true);
    expect(((await again.ipc.invoke('externalFile:read', sender, { id: second.id })) as { file: { interruptedSave: boolean } }).file.interruptedSave).toBe(true);
    await again.ipc.invoke('externalFile:close', sender, { id: second.id });
    expect(s.listBackups('acct-1', p).map((b) => b.backupId)).toContain(listed.backups[0].backupId);

    // Only the user's discard clears it; it deletes no backup itself; the next close then removes them.
    const third = await open(again, p);
    expect(third.interruptedSave).toBe(true);
    const before = s.listBackups('acct-1', p).length;
    expect(await again.ipc.invoke('externalFile:dismissRecovery', sender, { id: third.id })).toEqual({ ok: true });
    expect(s.hasWriteMarker('acct-1', p)).toBe(false);
    expect(s.listBackups('acct-1', p)).toHaveLength(before);
    expect(((await again.ipc.invoke('externalFile:read', sender, { id: third.id })) as { file: { interruptedSave: boolean } }).file.interruptedSave).toBe(false);
    await again.ipc.invoke('externalFile:close', sender, { id: third.id });
    expect(fs.existsSync(path.join(root, 'acct-1'))).toBe(false);
    expect(fs.readFileSync(p, 'utf8')).toBe('fixed\n');
  });

  it('dismissRecovery is validated: main window only, refused while locked, the current account\'s id', async () => {
    const s = makeStore();
    const p = file('a.md', 'x\n');
    s.writeBackup('acct-1', p, Buffer.from('x\n'), 'original');
    s.beginWrite('acct-1', p);
    const ctx = makeController(fs, s);
    const { id } = await open(ctx, p);
    expect(await ctx.ipc.invoke('externalFile:dismissRecovery', { stranger: true }, { id })).toEqual({ ok: false, error: 'invalid' });
    expect(await ctx.ipc.invoke('externalFile:dismissRecovery', sender, { id: 'nope' })).toEqual({ ok: false, error: 'unknown-file' });
    contentAllowed = false;
    expect(await ctx.ipc.invoke('externalFile:dismissRecovery', sender, { id })).toEqual({ ok: false, error: 'locked' });
    contentAllowed = true;
    account = 'acct-2';
    expect(await ctx.ipc.invoke('externalFile:dismissRecovery', sender, { id })).toEqual({ ok: false, error: 'unknown-file' });
    account = 'acct-1';
    expect(s.hasWriteMarker('acct-1', p)).toBe(true);
  });

  it('a rename that leaves the file neither old nor new keeps the backup', async () => {
    const s = makeStore();
    const p = file('a.md', 'old\n');
    const fake = {
      ...fs,
      renameSync: (from: fs.PathLike, to: fs.PathLike) => {
        if (String(to) === p) {
          fs.writeFileSync(p, 'half');
          throw Object.assign(new Error('io'), { code: 'EIO' });
        }
        return fs.renameSync(from, to);
      },
    } as unknown as typeof fs;
    const ctx = makeController(fake, s);
    const r = await open(ctx, p);
    expect(await save(ctx, r.id, 'new\n', r.hash)).toMatchObject({ ok: false });
    expect(s.hasWriteMarker('acct-1', p)).toBe(true);
    ctx.ctl.onQuit();
    expect(s.listBackups('acct-1', p)).toHaveLength(1);
  });

  it('a failure that leaves the old bytes in place clears the marker (the file is whole)', async () => {
    const s = makeStore();
    const p = file('a.md', 'old\n');
    const fake = {
      ...fs,
      renameSync: (from: fs.PathLike, to: fs.PathLike) => {
        if (String(to) === p) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
        return fs.renameSync(from, to);
      },
    } as unknown as typeof fs;
    const ctx = makeController(fake, s);
    const r = await open(ctx, p);
    expect(await save(ctx, r.id, 'new\n', r.hash)).toMatchObject({ ok: false, error: 'write-failed: EBUSY' });
    expect(fs.readFileSync(p, 'utf8')).toBe('old\n');
    expect(s.hasWriteMarker('acct-1', p)).toBe(false);
    await ctx.ipc.invoke('externalFile:close', sender, { id: r.id });
    expect(fs.existsSync(path.join(root, 'acct-1'))).toBe(false);
  });

  it('kept when a marker says a write was in flight at the crash; no save clears it, the discard does', async () => {
    const p = file('a.md', 'text\n');
    const crashed = makeStore();
    crashed.writeBackup('acct-1', p, Buffer.from('text\n'), 'original');
    crashed.beginWrite('acct-1', p);
    // Next start.
    const s = makeStore();
    s.sweepAll();
    expect(s.listBackups('acct-1', p)).toHaveLength(1);
    const ctx = makeController(fs, s);
    const r = await open(ctx, p);
    expect(r.interruptedSave).toBe(true);
    fs.writeFileSync(p, 'changed by another app\n');
    expect(await save(ctx, r.id, 'mine\n', r.hash)).toMatchObject({ ok: false, error: 'changed-on-disk' });
    expect(s.hasWriteMarker('acct-1', p)).toBe(true);
    const fresh = (await ctx.ipc.invoke('externalFile:read', sender, { id: r.id })) as { file: { hash: string } };
    expect(await save(ctx, r.id, 'mine\n', fresh.file.hash)).toMatchObject({ ok: true });
    expect(s.hasWriteMarker('acct-1', p)).toBe(true);
    ctx.ctl.onQuit();
    expect(s.listBackups('acct-1', p).length).toBeGreaterThan(0);
    const again = makeController(fs, s);
    const second = await open(again, p);
    expect(await again.ipc.invoke('externalFile:dismissRecovery', sender, { id: second.id })).toEqual({ ok: true });
    again.ctl.onQuit();
    expect(filesUnder(root)).toEqual([]);
  });

  it('a save the other app beat after the backup leaves the file untouched: the marker it set goes', async () => {
    const s = makeStore();
    const p = file('a.md', 'old\n');
    // Another app saves right after Cadence's backup, before the rename.
    const racing = {
      ...s,
      writeBackup: (a: string, fp: string, b: Buffer, k: 'original' | 'recovered') => {
        const r = s.writeBackup(a, fp, b, k);
        fs.writeFileSync(p, 'theirs\n');
        return r;
      },
    } as Store;
    const ctx = makeController(fs, racing);
    const r = await open(ctx, p);
    expect(await save(ctx, r.id, 'mine\n', r.hash)).toMatchObject({ ok: false, error: 'changed-on-disk' });
    expect(fs.readFileSync(p, 'utf8')).toBe('theirs\n');
    expect(s.hasWriteMarker('acct-1', p)).toBe(false);
    await ctx.ipc.invoke('externalFile:close', sender, { id: r.id });
    expect(fs.existsSync(path.join(root, 'acct-1'))).toBe(false);
  });

  it('same during the in-place hash check (the folder refuses a temp file)', async () => {
    const s = makeStore();
    const p = file('a.md', 'old\n');
    const noTemp = {
      ...fs,
      openSync: (fp: fs.PathLike, flags?: fs.OpenMode, mode?: fs.Mode) => {
        if (flags === 'wx' && String(fp).includes('.cadence-')) throw Object.assign(new Error('no create'), { code: 'EACCES' });
        return fs.openSync(fp, flags, mode);
      },
    } as unknown as typeof fs;
    const racing = {
      ...s,
      writeBackup: (a: string, fp: string, b: Buffer, k: 'original' | 'recovered') => {
        const r = s.writeBackup(a, fp, b, k);
        fs.writeFileSync(p, 'theirs\n');
        return r;
      },
    } as Store;
    const ctx = makeController(noTemp, racing);
    const r = await open(ctx, p);
    expect(await save(ctx, r.id, 'mine\n', r.hash)).toMatchObject({ ok: false, error: 'changed-on-disk', method: 'in-place' });
    expect(fs.readFileSync(p, 'utf8')).toBe('theirs\n');
    expect(s.hasWriteMarker('acct-1', p)).toBe(false);
  });

  it('a save that cannot write its marker does not write the file (B1)', async () => {
    const s = makeStore();
    const p = file('a.md', 'old\n');
    const failing = { ...s, beginWrite: () => ({ ok: false, error: 'marker-write-failed: ENOSPC' }) } as Store;
    const ctx = makeController(fs, failing);
    const r = await open(ctx, p);
    expect(await save(ctx, r.id, 'new\n', r.hash)).toMatchObject({ ok: false, error: 'backup-failed' });
    expect(fs.readFileSync(p, 'utf8')).toBe('old\n');
  });
});

describe('controller: the main window\'s page going away ends its files', () => {
  // main.cjs calls onMainRendererReset on 'closed', 'did-navigate' and 'render-process-gone' of the main
  // window only (mainWiring.static.test.ts); a close still waiting for the unsaved-changes answer emits none.
  it('window closed: records, recent list and backups go', async () => {
    const s = makeStore();
    const ctx = makeController(fs, s);
    const p = file('a.md', 'one\n');
    const { id, hash } = await open(ctx, p);
    expect(await save(ctx, id, 'two\n', hash)).toMatchObject({ ok: true });
    ctx.ctl.onMainRendererReset('closed');
    expect(fs.existsSync(path.join(root, 'acct-1'))).toBe(false);
    expect(await ctx.ipc.invoke('externalFile:read', sender, { id })).toMatchObject({ ok: false, error: 'unknown-file' });
    expect(await ctx.ipc.invoke('externalFile:recent', sender)).toEqual({ ok: true, files: [] });
    expect(fs.readFileSync(p, 'utf8')).toBe('two\n');
  });

  it.each(['navigated', 'crashed'] as const)('%s: records and recent list go, backups stay until close, sign-out or quit', async (reason) => {
    const s = makeStore();
    const ctx = makeController(fs, s);
    const p = file('a.md', 'disk\n');
    const { id } = await open(ctx, p);
    // "Load the disk version" kept the typed text as a 'recovered' copy; the session is clean, so nothing asks.
    await ctx.ipc.invoke('externalFile:conflict-choice', sender, { id, choice: 'reload-from-disk', text: 'typed text\n' });
    ctx.ctl.onMainRendererReset(reason);
    expect(await ctx.ipc.invoke('externalFile:read', sender, { id })).toMatchObject({ ok: false, error: 'unknown-file' });
    expect(await ctx.ipc.invoke('externalFile:recent', sender)).toEqual({ ok: true, files: [] });
    expect(s.listBackups('acct-1', p).map((b) => b.kind)).toEqual(['recovered']);
    // Reopened in the new page: still under Backups; its close removes them.
    const again = await open(ctx, p);
    expect(((await ctx.ipc.invoke('externalFile:listBackups', sender, { id: again.id })) as { backups: unknown[] }).backups).toHaveLength(1);
    await ctx.ipc.invoke('externalFile:close', sender, { id: again.id });
    expect(fs.existsSync(path.join(root, 'acct-1'))).toBe(false);
  });

  it('backups a reload left go at sign-out even with no record left', async () => {
    const s = makeStore();
    const ctx = makeController(fs, s);
    const p = file('a.md', 'one\n');
    const { id, hash } = await open(ctx, p);
    await save(ctx, id, 'two\n', hash);
    ctx.ctl.onMainRendererReset('crashed');
    expect(s.listBackups('acct-1', p)).toHaveLength(1);
    ctx.ctl.onAccountChanged(null);
    expect(fs.existsSync(path.join(root, 'acct-1'))).toBe(false);
  });

  it('a folder with a write marker survives the page going away', async () => {
    const s = makeStore();
    const ctx = makeController(fs, s);
    const p = file('a.md', 'one\n');
    const { id } = await open(ctx, p);
    s.writeBackup('acct-1', p, Buffer.from('one\n'), 'original');
    s.beginWrite('acct-1', p);
    ctx.ctl.onMainRendererReset('closed');
    expect(s.listBackups('acct-1', p)).toHaveLength(1);
    expect(await ctx.ipc.invoke('externalFile:read', sender, { id })).toMatchObject({ ok: false, error: 'unknown-file' });
  });

  it('a file not yet taken by any page, or opened after the teardown, still opens in the next page', async () => {
    const s = makeStore();
    const ctx = makeController(fs, s);
    const held = await open(ctx, file('held.md', 'h\n'));
    // Arrived before the page went away but never taken: it belongs to no page.
    ctx.ctl.openPath(file('waiting.md', 'w\n'));
    ctx.ctl.onMainRendererReset('closed');
    // Arrived after (macOS keeps the app running with no window), once while locked.
    ctx.ctl.openPath(file('later.md', 'l\n'));
    contentAllowed = false;
    ctx.ctl.openPath(file('locked.md', 'k\n'));
    expect(ctx.ctl.queuedCount()).toBe(1);
    contentAllowed = true;
    ctx.ctl.markReady();
    const taken = (await ctx.ipc.invoke('externalFile:takePending', sender)) as { files: { id: string; name: string }[] };
    expect(taken.files.map((f) => f.name).sort()).toEqual(['later.md', 'locked.md', 'waiting.md']);
    for (const f of taken.files) expect(await ctx.ipc.invoke('externalFile:read', sender, { id: f.id })).toMatchObject({ ok: true });
    expect(await ctx.ipc.invoke('externalFile:read', sender, { id: held.id })).toMatchObject({ ok: false, error: 'unknown-file' });
  });

  it('a held file opened again from Finder before the teardown comes back as a new pending file', async () => {
    const s = makeStore();
    const ctx = makeController(fs, s);
    const p = file('a.md', 'one\n');
    const first = await open(ctx, p);
    ctx.ctl.openPath(p);
    ctx.ctl.onMainRendererReset('closed');
    const taken = (await ctx.ipc.invoke('externalFile:takePending', sender)) as { files: { id: string; name: string }[] };
    expect(taken.files.map((f) => f.name)).toEqual(['a.md']);
    expect(taken.files[0].id).not.toBe(first.id);
  });
});

describe('controller: close and dialogs', () => {
  it('a file opened again from Finder before its close arrives still opens', async () => {
    const s = makeStore();
    const ctx = makeController(fs, s);
    const p = file('a.md', 'one\n');
    const first = await open(ctx, p);
    await save(ctx, first.id, 'two\n', first.hash);
    ctx.ctl.openPath(p);
    expect(await ctx.ipc.invoke('externalFile:close', sender, { id: first.id })).toEqual({ ok: true });
    expect(s.listBackups('acct-1', p)).toEqual([]);
    const taken = (await ctx.ipc.invoke('externalFile:takePending', sender)) as { files: { id: string; name: string }[] };
    expect(taken.files.map((f) => f.name)).toEqual(['a.md']);
    expect(taken.files[0].id).not.toBe(first.id);
    expect(await ctx.ipc.invoke('externalFile:read', sender, { id: taken.files[0].id })).toMatchObject({ ok: true });
  });

  /** A save dialog the test answers later. */
  function deferredDialog() {
    let answer: (v: { canceled: boolean; filePath?: string }) => void = () => undefined;
    const showSaveDialog = vi.fn(
      () =>
        new Promise<{ canceled: boolean; filePath?: string }>((res) => {
          answer = res;
        }),
    );
    return { dialog: { showOpenDialog: vi.fn(), showSaveDialog }, answer: (v: { canceled: boolean; filePath?: string }) => answer(v) };
  }

  it('Save mine as a new file: a file closed while the dialog is up is not written for', async () => {
    const s = makeStore();
    const d = deferredDialog();
    const ctx = makeController(fs, s, { dialog: d.dialog });
    const p = file('a.md', 'one\n');
    const { id } = await open(ctx, p);
    const pending = ctx.ipc.invoke('externalFile:conflict-choice', sender, { id, choice: 'save-as', text: 'mine\n' }) as Promise<unknown>;
    await vi.waitFor(() => expect(d.dialog.showSaveDialog).toHaveBeenCalled());
    expect(await ctx.ipc.invoke('externalFile:close', sender, { id })).toEqual({ ok: true });
    const target = path.join(dir, 'copy.md');
    d.answer({ canceled: false, filePath: target });
    expect(await pending).toEqual({ ok: false, error: 'unknown-file' });
    expect(fs.existsSync(target)).toBe(false);
    expect(fs.existsSync(path.join(root, 'acct-1'))).toBe(false);
  });

  it('Backups › Save as new file: a file closed while the dialog is up is not written for', async () => {
    const s = makeStore();
    const d = deferredDialog();
    const ctx = makeController(fs, s, { dialog: d.dialog });
    const p = file('a.md', 'one\n');
    const { id, hash } = await open(ctx, p);
    await save(ctx, id, 'two\n', hash);
    const backupId = s.listBackups('acct-1', p)[0].backupId;
    const pending = ctx.ipc.invoke('externalFile:saveBackupAs', sender, { id, backupId }) as Promise<unknown>;
    await vi.waitFor(() => expect(d.dialog.showSaveDialog).toHaveBeenCalled());
    expect(await ctx.ipc.invoke('externalFile:close', sender, { id })).toEqual({ ok: true });
    const target = path.join(dir, 'restored.md');
    d.answer({ canceled: false, filePath: target });
    expect(await pending).toEqual({ ok: false, error: 'unknown-file' });
    expect(fs.existsSync(target)).toBe(false);
  });
});

describe('controller: a recovery follows the file it belongs to, and is not released over new damage', () => {
  it('after Save as to another file the flag follows the new file; the old file\'s marked folder stays and shows on reopen', async () => {
    const s = makeStore();
    const f = file('f.md', 'damaged\n');
    s.writeBackup('acct-1', f, Buffer.from('before the crash\n'), 'original');
    s.beginWrite('acct-1', f);
    const g = path.join(dir, 'g.md');
    const ctx = makeController(fs, s, {
      dialog: { showOpenDialog: vi.fn(), showSaveDialog: vi.fn(async () => ({ canceled: false, filePath: g })) },
    });
    const opened = await open(ctx, f);
    expect(opened.interruptedSave).toBe(true);
    const moved = (await ctx.ipc.invoke('externalFile:conflict-choice', sender, { id: opened.id, choice: 'save-as', text: 'mine\n' })) as {
      ok: boolean;
      file: { name: string; interruptedSave: boolean };
    };
    expect(moved).toMatchObject({ ok: true, file: { name: 'g.md', interruptedSave: false } });
    await ctx.ipc.invoke('externalFile:close', sender, { id: opened.id });
    ctx.ctl.onQuit();
    makeStore().sweepAll();
    expect(s.hasWriteMarker('acct-1', f)).toBe(true);
    const again = await open(ctx, f);
    expect(again.interruptedSave).toBe(true);
    const listed = (await ctx.ipc.invoke('externalFile:listBackups', sender, { id: again.id })) as { backups: unknown[] };
    expect(listed.backups).toHaveLength(1);
  });

  /** In-place write that stops part way and cannot be put back (see the rule 3 tests). */
  function partialOnce(target: string) {
    let inPlaceFd: number | null = null;
    let rPlusOpens = 0;
    let armed = true;
    const fake = {
      ...fs,
      openSync: (p: fs.PathLike, flags?: fs.OpenMode, mode?: fs.Mode) => {
        if (armed && flags === 'wx' && String(p).includes('.cadence-')) throw Object.assign(new Error('no create'), { code: 'EACCES' });
        if (armed && flags === 'r+' && String(p) === target) {
          rPlusOpens += 1;
          if (rPlusOpens > 1) throw Object.assign(new Error('gone'), { code: 'EIO' });
          inPlaceFd = fs.openSync(p, flags, mode);
          return inPlaceFd;
        }
        return fs.openSync(p, flags, mode);
      },
      writeSync: (fd: number, buf: Buffer, off?: number, len?: number, pos?: number) => {
        if (armed && fd === inPlaceFd) {
          fs.writeSync(fd, Buffer.from('XXXX'), 0, 4, 0);
          throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
        }
        return fs.writeSync(fd, buf, off, len, pos);
      },
    } as unknown as typeof fs;
    return { fake, disarm: () => (armed = false) };
  }

  it('a save under an old marker that ends damaged blocks the discard until a save verifies', async () => {
    const s = makeStore();
    const f = file('f.md', 'after the crash\n');
    s.writeBackup('acct-1', f, Buffer.from('before the crash\n'), 'original');
    s.beginWrite('acct-1', f);
    const faulty = partialOnce(f);
    const ctx = makeController(faulty.fake, s);
    const opened = await open(ctx, f);
    expect(opened.interruptedSave).toBe(true);
    const failed = (await save(ctx, opened.id, 'new text\n', opened.hash)) as Record<string, unknown>;
    expect(failed).toMatchObject({ ok: false, error: 'write-failed-partial', interruptedSave: true, damagedSince: true });
    faulty.disarm();
    // The copy of 'after the crash' (taken just before the new damage) must not be released by a discard.
    expect(await ctx.ipc.invoke('externalFile:dismissRecovery', sender, { id: opened.id })).toEqual({ ok: false, error: 'damaged-since' });
    await ctx.ipc.invoke('externalFile:close', sender, { id: opened.id });
    ctx.ctl.onQuit();
    const texts = s.listBackups('acct-1', f).map((b) => s.readBackup('acct-1', f, b.backupId).bytes!.toString());
    expect(texts).toEqual(expect.arrayContaining(['before the crash\n', 'after the crash\n']));

    // Reopened: the read says so; a verified save makes the discard possible again.
    const again = await open(ctx, f);
    const read = (await ctx.ipc.invoke('externalFile:read', sender, { id: again.id })) as { file: { damagedSince: boolean } };
    expect(read.file.damagedSince).toBe(true);
    const good = await save(ctx, again.id, 'fixed\n', again.hash);
    expect(good).toMatchObject({ ok: true, interruptedSave: true, damagedSince: false });
    expect(await ctx.ipc.invoke('externalFile:dismissRecovery', sender, { id: again.id })).toEqual({ ok: true });
    await ctx.ipc.invoke('externalFile:close', sender, { id: again.id });
    expect(fs.existsSync(path.join(root, 'acct-1'))).toBe(false);
  });

  it('a crash in the middle of a save under an old marker also blocks the discard', async () => {
    const f = file('f.md', 'x\n');
    const crashed = makeStore();
    crashed.writeBackup('acct-1', f, Buffer.from('x\n'), 'original');
    crashed.beginWrite('acct-1', f);
    // A second save started under that marker, then the app died before it settled.
    expect(crashed.beginWrite('acct-1', f)).toEqual({ ok: true, existed: true, damageExisted: false });
    const s = makeStore();
    s.sweepAll();
    expect(s.hasDamageMark('acct-1', f)).toBe(true);
    expect(s.endWrite('acct-1', f)).toBe(false);
    const ctx = makeController(fs, s);
    const opened = await open(ctx, f);
    expect(await ctx.ipc.invoke('externalFile:dismissRecovery', sender, { id: opened.id })).toEqual({ ok: false, error: 'damaged-since' });
    expect(s.hasWriteMarker('acct-1', f)).toBe(true);
  });

  it('a save under an old marker that never touched the file leaves the discard possible', async () => {
    const s = makeStore();
    const f = file('f.md', 'old\n');
    s.writeBackup('acct-1', f, Buffer.from('older\n'), 'original');
    s.beginWrite('acct-1', f);
    const racing = {
      ...s,
      writeBackup: (a: string, fp: string, b: Buffer, k: 'original' | 'recovered') => {
        const r = s.writeBackup(a, fp, b, k);
        fs.writeFileSync(f, 'theirs\n');
        return r;
      },
    } as Store;
    const ctx = makeController(fs, racing);
    const opened = await open(ctx, f);
    expect(await save(ctx, opened.id, 'mine\n', opened.hash)).toMatchObject({ ok: false, error: 'changed-on-disk', damagedSince: false });
    expect(s.hasDamageMark('acct-1', f)).toBe(false);
    expect(await ctx.ipc.invoke('externalFile:dismissRecovery', sender, { id: opened.id })).toEqual({ ok: true });
  });
});

describe('controller: Backups after Save as to another file, and kept typed text', () => {
  it('a copy kept by "Load the disk version" stays listed, readable and savable after Save as; close removes it', async () => {
    const s = makeStore();
    const f = file('f.md', 'base\n');
    const g = path.join(dir, 'g.md');
    const restored = path.join(dir, 'restored.md');
    let pick = g;
    const ctx = makeController(fs, s, {
      dialog: { showOpenDialog: vi.fn(), showSaveDialog: vi.fn(async () => ({ canceled: false, filePath: pick })) },
    });
    const { id } = await open(ctx, f);
    fs.writeFileSync(f, 'theirs\n');
    const reloaded = (await ctx.ipc.invoke('externalFile:conflict-choice', sender, { id, choice: 'reload-from-disk', text: 'typed\n' })) as {
      recoveredBackupId: string;
    };
    expect(await ctx.ipc.invoke('externalFile:conflict-choice', sender, { id, choice: 'save-as', text: 'mine\n' })).toMatchObject({ ok: true });
    const listed = (await ctx.ipc.invoke('externalFile:listBackups', sender, { id })) as { backups: { backupId: string; kind: string }[] };
    expect(listed.backups).toContainEqual(expect.objectContaining({ backupId: reloaded.recoveredBackupId, kind: 'recovered' }));
    expect(await ctx.ipc.invoke('externalFile:readBackup', sender, { id, backupId: reloaded.recoveredBackupId })).toMatchObject({ ok: true, text: 'typed\n' });
    pick = restored;
    expect(await ctx.ipc.invoke('externalFile:saveBackupAs', sender, { id, backupId: reloaded.recoveredBackupId })).toMatchObject({ ok: true });
    expect(fs.readFileSync(restored, 'utf8')).toBe('typed\n');
    // Name checks are unchanged.
    expect(await ctx.ipc.invoke('externalFile:readBackup', sender, { id, backupId: '../x' })).toMatchObject({ ok: false, error: 'invalid' });
    expect(await ctx.ipc.invoke('externalFile:readBackup', sender, { id, backupId: '1766000000000-recovered-abcdef01.sealed.bak' })).toMatchObject({ ok: false, error: 'not-found' });
    // Close removes every folder of the record (F's too).
    await ctx.ipc.invoke('externalFile:close', sender, { id });
    expect(fs.existsSync(path.join(root, 'acct-1'))).toBe(false);
  });

  it('the pre-damage copy of a marked file stays listed after Save as away from it, and close keeps it', async () => {
    const s = makeStore();
    const f = file('f.md', 'damaged\n');
    s.writeBackup('acct-1', f, Buffer.from('before the crash\n'), 'original');
    s.beginWrite('acct-1', f);
    const g = path.join(dir, 'g.md');
    const ctx = makeController(fs, s, {
      dialog: { showOpenDialog: vi.fn(), showSaveDialog: vi.fn(async () => ({ canceled: false, filePath: g })) },
    });
    const { id } = await open(ctx, f);
    await ctx.ipc.invoke('externalFile:conflict-choice', sender, { id, choice: 'save-as', text: 'mine\n' });
    const listed = (await ctx.ipc.invoke('externalFile:listBackups', sender, { id })) as { backups: { backupId: string }[] };
    expect(listed.backups).toHaveLength(1);
    expect(await ctx.ipc.invoke('externalFile:readBackup', sender, { id, backupId: listed.backups[0].backupId })).toMatchObject({ text: 'before the crash\n' });
    await ctx.ipc.invoke('externalFile:close', sender, { id });
    expect(s.listBackups('acct-1', f)).toHaveLength(1);
  });

  it('six loads of the disk version in one session keep all six typed texts', async () => {
    const s = makeStore();
    const f = file('f.md', 'base\n');
    const ctx = makeController(fs, s);
    const { id } = await open(ctx, f);
    for (let i = 0; i < 6; i += 1) {
      await ctx.ipc.invoke('externalFile:conflict-choice', sender, { id, choice: 'reload-from-disk', text: `typed ${i}\n` });
    }
    const listed = (await ctx.ipc.invoke('externalFile:listBackups', sender, { id })) as { backups: { kind: string }[] };
    expect(listed.backups.filter((b) => b.kind === 'recovered')).toHaveLength(6);
  });
});

describe('controller: a damage mark that was already there', () => {
  async function markedTwice() {
    const s = makeStore();
    const f = file('f.md', 'old\n');
    s.writeBackup('acct-1', f, Buffer.from('older\n'), 'original');
    s.beginWrite('acct-1', f);
    s.beginWrite('acct-1', f);
    expect(s.hasDamageMark('acct-1', f)).toBe(true);
    return { s, f };
  }

  it('stays after a save that did not touch the file; the discard is still refused', async () => {
    const { s, f } = await markedTwice();
    const racing = {
      ...s,
      writeBackup: (a: string, fp: string, b: Buffer, k: 'original' | 'recovered') => {
        const r = s.writeBackup(a, fp, b, k);
        fs.writeFileSync(f, 'theirs\n');
        return r;
      },
    } as Store;
    const ctx = makeController(fs, racing);
    const opened = await open(ctx, f);
    expect(await save(ctx, opened.id, 'mine\n', opened.hash)).toMatchObject({ ok: false, error: 'changed-on-disk', damagedSince: true });
    expect(s.hasDamageMark('acct-1', f)).toBe(true);
    expect(await ctx.ipc.invoke('externalFile:dismissRecovery', sender, { id: opened.id })).toEqual({ ok: false, error: 'damaged-since' });
  });

  it('stays after a save that left the file as it was before that save', async () => {
    const { s, f } = await markedTwice();
    const busy = {
      ...fs,
      renameSync: (from: fs.PathLike, to: fs.PathLike) => {
        if (String(to) === f) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
        return fs.renameSync(from, to);
      },
    } as unknown as typeof fs;
    const ctx = makeController(busy, s);
    const opened = await open(ctx, f);
    expect(await save(ctx, opened.id, 'mine\n', opened.hash)).toMatchObject({ ok: false, error: 'write-failed: EBUSY', damagedSince: true });
    expect(fs.readFileSync(f, 'utf8')).toBe('old\n');
    expect(await ctx.ipc.invoke('externalFile:dismissRecovery', sender, { id: opened.id })).toEqual({ ok: false, error: 'damaged-since' });
  });
});
