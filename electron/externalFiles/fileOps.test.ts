import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The file-mode writer on real temp folders: byte-exact round trips, refusal when the file changed on disk,
 * backup before write (and no write without one), symlinks, hard links, read-only files, permission bits,
 * temp-name collisions, the in-place fallback, size limits, non-regular files, extended attributes and ACLs
 * (macOS), and the same-file (device + inode) checks.
 */

const require = createRequire(import.meta.url);
type Format = { encoding: 'utf8' | 'utf16le'; bom: boolean; eol: 'lf' | 'crlf' | 'none' | 'mixed' };
type ReadOk = {
  ok: true;
  realPath: string;
  isSymlink: boolean;
  hash: string;
  readOnlyReason: string | null;
  inspection: Format & { text: string };
};
type Backup = (cur: Buffer) => { ok: true; backupId: string } | { ok: false; error: string };
type MetadataResult = 'kept' | 'failed' | 'skipped';
type ExecFileSync = (file: string, args: readonly string[], options: Record<string, unknown>) => string | Buffer;
const ops = require('./fileOps.cjs') as {
  readExternalFile: (f: typeof fs, p: string) => ReadOk | { ok: false; error: string };
  encodeForSave: (t: unknown, f: Format) => { ok: true; bytes: Buffer } | { ok: false; error: string };
  saveOverExistingFile: (a: {
    fs: typeof fs;
    realPath: string;
    expectedHash: string;
    bytes: Buffer;
    backup: Backup;
    randomSuffix?: () => string;
    now?: () => number;
    copyMetadata?: (srcFd: number, dstFd: number) => MetadataResult;
  }) => { ok: boolean; method?: string; hash?: string; error?: string; backupId?: string | null; restored?: boolean; code?: string };
  saveAsFile: (a: {
    fs: typeof fs;
    targetPath: string;
    bytes: Buffer;
    backup: (p: string, cur: Buffer) => { ok: true; backupId: string } | { ok: false; error: string };
  }) => { ok: boolean; method?: string; realPath?: string; error?: string };
  tempPathFor: (p: string, s: string) => string;
  copyFileMetadata: (srcFd: number, dstFd: number, env?: { platform?: string; execFileSync?: ExecFileSync }) => MetadataResult;
  dropTemp: (f: typeof fs, tmpPath: string, aclOn: { dev: number; ino: number } | null, env?: { platform?: string; execFileSync?: ExecFileSync }) => void;
};
const childProcess = require('node:child_process') as typeof import('node:child_process');

const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');
let dir: string;
beforeEach(() => {
  // Resolved, because on macOS os.tmpdir() is a symlink (/var -> /private/var) and the code under test
  // opens the real path: spies that match on the path would otherwise never see it.
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-xfile-')));
});
afterEach(() => {
  try {
    fs.chmodSync(dir, 0o755);
  } catch {
    /* ignore */
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

function write(name: string, bytes: Buffer | string, mode?: number) {
  const p = path.join(dir, name);
  fs.writeFileSync(p, bytes);
  if (mode !== undefined) fs.chmodSync(p, mode);
  return p;
}

function readOk(p: string): ReadOk {
  const r = ops.readExternalFile(fs, p);
  if (!r.ok) throw new Error(`read failed: ${r.error}`);
  return r as ReadOk;
}

/** Backups recorded in memory, in the order taken. */
function memoryBackup() {
  const taken: Buffer[] = [];
  const fn: Backup = (cur) => {
    taken.push(Buffer.from(cur));
    return { ok: true, backupId: `b${taken.length}` };
  };
  return { taken, fn };
}

/** Edits the text (appends a line) and saves through the safe writer. */
function editAndSave(p: string, extra: string, backup: Backup, fsImpl: typeof fs = fs) {
  const r = readOk(p);
  const enc = ops.encodeForSave(`${r.inspection.text}${extra}`, r.inspection);
  if (!enc.ok) throw new Error(enc.error);
  return { r, enc, res: ops.saveOverExistingFile({ fs: fsImpl, realPath: r.realPath, expectedHash: r.hash, bytes: enc.bytes, backup }) };
}

const BOM8 = Buffer.from([0xef, 0xbb, 0xbf]);
const BOM16 = Buffer.from([0xff, 0xfe]);
const TR = 'Türkçe ğüşıöç İĞÜŞÖÇ 🎸';

describe('byte-exact round trip on disk', () => {
  const cases: Array<[string, Buffer, string, Buffer]> = [
    ['UTF-8 LF', Buffer.from(`# ${TR}\n`), 'x\n', Buffer.from(`# ${TR}\nx\n`)],
    ['UTF-8 no trailing newline', Buffer.from(`a\nb`), '!', Buffer.from(`a\nb!`)],
    ['UTF-8 CRLF', Buffer.from(`a\r\n${TR}\r\n`), 'z\n', Buffer.from(`a\r\n${TR}\r\nz\r\n`)],
    ['UTF-8 BOM', Buffer.concat([BOM8, Buffer.from(`${TR}\r\n`)]), 'y', Buffer.concat([BOM8, Buffer.from(`${TR}\r\ny`)])],
    ['UTF-16 LE BOM', Buffer.concat([BOM16, Buffer.from(`${TR}\n`, 'utf16le')]), 'k', Buffer.concat([BOM16, Buffer.from(`${TR}\nk`, 'utf16le')])],
  ];
  it.each(cases)('%s: saving unchanged text writes nothing; an edit keeps BOM, line endings and encoding', (_n, bytes, extra, expected) => {
    const p = write('doc.md', bytes);
    const r = readOk(p);
    expect(r.readOnlyReason).toBeNull();
    const same = ops.encodeForSave(r.inspection.text, r.inspection);
    expect(same.ok && same.bytes.equals(bytes)).toBe(true);
    const b = memoryBackup();
    const unchanged = ops.saveOverExistingFile({ fs, realPath: r.realPath, expectedHash: r.hash, bytes: (same as { bytes: Buffer }).bytes, backup: b.fn });
    expect(unchanged).toMatchObject({ ok: true, method: 'unchanged' });
    expect(b.taken).toHaveLength(0);

    const { res } = editAndSave(p, extra, b.fn);
    expect(res).toMatchObject({ ok: true, method: 'rename', hash: sha(expected) });
    expect(fs.readFileSync(p).equals(expected)).toBe(true);
    expect(b.taken).toHaveLength(1);
    expect(b.taken[0].equals(bytes)).toBe(true);
    // No temp file left behind.
    expect(fs.readdirSync(dir)).toEqual(['doc.md']);
  });
});

describe('never overwrites silently', () => {
  it('changed on disk since it was read: nothing written, no backup taken', () => {
    const p = write('a.md', 'original\n');
    const r = readOk(p);
    fs.writeFileSync(p, 'someone else saved\n');
    const b = memoryBackup();
    const enc = ops.encodeForSave('mine\n', r.inspection) as { bytes: Buffer };
    const res = ops.saveOverExistingFile({ fs, realPath: r.realPath, expectedHash: r.hash, bytes: enc.bytes, backup: b.fn });
    expect(res).toMatchObject({ ok: false, error: 'changed-on-disk' });
    expect(fs.readFileSync(p, 'utf8')).toBe('someone else saved\n');
    expect(b.taken).toHaveLength(0);
  });

  it('changed between the backup and the replace: the temp file is dropped and the file is kept', () => {
    const p = write('a.md', 'original\n');
    const r = readOk(p);
    const enc = ops.encodeForSave('mine\n', r.inspection) as { bytes: Buffer };
    const backup: Backup = () => {
      fs.writeFileSync(p, 'raced in\n');
      return { ok: true, backupId: 'b1' };
    };
    const res = ops.saveOverExistingFile({ fs, realPath: r.realPath, expectedHash: r.hash, bytes: enc.bytes, backup });
    expect(res).toMatchObject({ ok: false, error: 'changed-on-disk', backupId: 'b1' });
    expect(fs.readFileSync(p, 'utf8')).toBe('raced in\n');
    expect(fs.readdirSync(dir)).toEqual(['a.md']);
  });

  it('B1: the backup is taken before the file changes, and a failed backup stops the save', () => {
    const p = write('a.md', 'original\n');
    let fileAtBackup = '';
    const ok = editAndSave(p, 'more\n', (cur) => {
      fileAtBackup = fs.readFileSync(p, 'utf8');
      expect(cur.toString()).toBe('original\n');
      return { ok: true, backupId: 'b1' };
    });
    expect(ok.res.ok).toBe(true);
    expect(fileAtBackup).toBe('original\n');

    const before = fs.readFileSync(p);
    const failed = editAndSave(p, 'again\n', () => ({ ok: false, error: 'backup-write-failed: ENOSPC' }));
    expect(failed.res).toMatchObject({ ok: false, error: 'backup-failed' });
    expect(fs.readFileSync(p).equals(before)).toBe(true);
    expect(fs.readdirSync(dir)).toEqual(['a.md']);
  });

  it('a temp name that already exists is refused (never truncated), and the file is untouched', () => {
    const p = write('a.md', 'original\n');
    const r = readOk(p);
    const clash = ops.tempPathFor(r.realPath, 'fixed');
    fs.writeFileSync(clash, 'not ours');
    const enc = ops.encodeForSave('mine\n', r.inspection) as { bytes: Buffer };
    const res = ops.saveOverExistingFile({
      fs,
      realPath: r.realPath,
      expectedHash: r.hash,
      bytes: enc.bytes,
      backup: memoryBackup().fn,
      randomSuffix: () => 'fixed',
    });
    expect(res).toMatchObject({ ok: false, error: 'temp-exists' });
    expect(fs.readFileSync(clash, 'utf8')).toBe('not ours');
    expect(fs.readFileSync(p, 'utf8')).toBe('original\n');
  });

  it('a read-back that does not match is reported (the editor stays unsaved)', () => {
    const p = write('a.md', 'original\n');
    const lying = { ...fs, readFileSync: vi.fn(fs.readFileSync) } as unknown as typeof fs;
    const r = readOk(p);
    const enc = ops.encodeForSave('mine\n', r.inspection) as { bytes: Buffer };
    // The checks before the write read through a descriptor; readFileSync is only the read-back after it.
    (lying.readFileSync as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => Buffer.from('garbled'));
    const res = ops.saveOverExistingFile({ fs: lying, realPath: r.realPath, expectedHash: r.hash, bytes: enc.bytes, backup: memoryBackup().fn });
    expect(res).toMatchObject({ ok: false, error: 'verify-failed', backupId: 'b1' });
  });
});

describe('file kinds', () => {
  it('symlink: the target is written, the link stays a link', () => {
    const target = write('real.md', 'target text\n');
    const link = path.join(dir, 'link.md');
    fs.symlinkSync(target, link);
    const r = readOk(link);
    expect(r.isSymlink).toBe(true);
    expect(r.realPath).toBe(fs.realpathSync(target));
    const enc = ops.encodeForSave('edited\n', r.inspection) as { bytes: Buffer };
    const res = ops.saveOverExistingFile({ fs, realPath: r.realPath, expectedHash: r.hash, bytes: enc.bytes, backup: memoryBackup().fn });
    expect(res.ok).toBe(true);
    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
    expect(fs.readlinkSync(link)).toBe(target);
    expect(fs.readFileSync(target, 'utf8')).toBe('edited\n');
  });

  it('hard link (nlink > 1): view-only, and the writer refuses it', () => {
    const p = write('a.md', 'shared\n');
    fs.linkSync(p, path.join(dir, 'b.md'));
    const r = readOk(p);
    expect(r.readOnlyReason).toBe('hard-link');
    const enc = ops.encodeForSave('x\n', r.inspection) as { bytes: Buffer };
    const res = ops.saveOverExistingFile({ fs, realPath: r.realPath, expectedHash: r.hash, bytes: enc.bytes, backup: memoryBackup().fn });
    expect(res).toMatchObject({ ok: false, error: 'hard-link' });
    expect(fs.readFileSync(path.join(dir, 'b.md'), 'utf8')).toBe('shared\n');
  });

  it('a file with no write permission is view-only', () => {
    const p = write('ro.txt', 'read only\n', 0o444);
    expect(readOk(p).readOnlyReason).toBe('read-only');
  });

  it('mixed line endings and invalid UTF-8 are view-only and cannot be encoded for a save', () => {
    const mixed = readOk(write('m.md', 'a\r\nb\n'));
    expect(mixed.readOnlyReason).toBe('mixed-eol');
    expect(ops.encodeForSave('a\nb\n', mixed.inspection)).toMatchObject({ ok: false, error: 'read-only' });
    expect(readOk(write('l.txt', Buffer.from([0x63, 0x61, 0x66, 0xe9]))).readOnlyReason).toBe('not-utf8');
  });

  it('keeps the permission bits', () => {
    const p = write('x.md', 'a\n', 0o640);
    const { res } = editAndSave(p, 'b\n', memoryBackup().fn);
    expect(res.ok).toBe(true);
    expect(fs.statSync(p).mode & 0o777).toBe(0o640);
  });

  it('refuses a directory, a FIFO, a missing file, a wrong extension and a file over 5 MB', () => {
    fs.mkdirSync(path.join(dir, 'folder.md'));
    expect(ops.readExternalFile(fs, path.join(dir, 'folder.md'))).toMatchObject({ ok: false, error: 'not-a-file' });
    if (process.platform !== 'win32') {
      const fifo = path.join(dir, 'pipe.md');
      require('node:child_process').execFileSync('mkfifo', [fifo]);
      expect(ops.readExternalFile(fs, fifo)).toMatchObject({ ok: false, error: 'not-a-file' });
    }
    expect(ops.readExternalFile(fs, path.join(dir, 'nope.md'))).toMatchObject({ ok: false, error: 'not-found' });
    expect(ops.readExternalFile(fs, write('page.html', '<p>'))).toMatchObject({ ok: false, error: 'unsupported-type' });
    const big = write('big.md', Buffer.alloc(5 * 1024 * 1024 + 1, 0x61));
    expect(ops.readExternalFile(fs, big)).toMatchObject({ ok: false, error: 'too-large' });
    const r = readOk(write('ok.md', 'a'));
    expect(ops.encodeForSave('a'.repeat(5 * 1024 * 1024 + 1), r.inspection)).toMatchObject({ ok: false, error: 'too-large' });
  });

  it('reads through one non-blocking descriptor: a FIFO that a stat called a file is refused, never read blocking', () => {
    if (process.platform === 'win32') return;
    const fifo = path.join(dir, 'swapped.md');
    require('node:child_process').execFileSync('mkfifo', [fifo]);
    const flags: number[] = [];
    const racing = {
      ...fs,
      // Simulates the swap between a stat and the read: the path-based stat still says "regular file".
      statSync: (p: fs.PathLike) => (String(p) === fifo ? fs.statSync(write('plain.md', 'x')) : fs.statSync(p)),
      openSync: (p: fs.PathLike, f?: fs.OpenMode, m?: fs.Mode) => {
        if (String(p) === fifo && typeof f === 'number') flags.push(f);
        return fs.openSync(p, f, m);
      },
      readFileSync: (p: fs.PathOrFileDescriptor, o?: unknown) => {
        if (String(p) === fifo) throw new Error('readFileSync on a FIFO would block');
        return (fs.readFileSync as (a: unknown, b?: unknown) => Buffer)(p, o);
      },
    } as unknown as typeof fs;
    expect(ops.readExternalFile(racing, fifo)).toMatchObject({ ok: false, error: 'not-a-file' });
    expect(flags).toHaveLength(1);
    expect(flags[0]! & fs.constants.O_NONBLOCK).toBe(fs.constants.O_NONBLOCK);
  });

  it('a file that grows past 5 MB while it is read is refused (at most max + 1 bytes are read)', () => {
    const p = write('grow.md', 'small\n');
    const growing = {
      ...fs,
      fstatSync: (fd: number) => {
        const st = fs.fstatSync(fd);
        fs.writeFileSync(p, Buffer.alloc(5 * 1024 * 1024 + 10, 0x61));
        return st;
      },
    } as unknown as typeof fs;
    expect(ops.readExternalFile(growing, p)).toMatchObject({ ok: false, error: 'too-large' });
  });

  it('write permission and the single name are checked again right before writing', () => {
    const p = write('a.md', 'original\n', 0o644);
    const r = readOk(p);
    expect(r.readOnlyReason).toBeNull();
    const enc = ops.encodeForSave('mine\n', r.inspection) as { bytes: Buffer };
    fs.chmodSync(p, 0o444);
    const b = memoryBackup();
    const res = ops.saveOverExistingFile({ fs, realPath: r.realPath, expectedHash: r.hash, bytes: enc.bytes, backup: b.fn });
    expect(res).toMatchObject({ ok: false, error: 'read-only' });
    expect(b.taken).toHaveLength(0);
    expect(fs.readFileSync(p, 'utf8')).toBe('original\n');

    fs.chmodSync(p, 0o644);
    fs.linkSync(p, path.join(dir, 'other-name.md'));
    const res2 = ops.saveOverExistingFile({ fs, realPath: r.realPath, expectedHash: r.hash, bytes: enc.bytes, backup: b.fn });
    expect(res2).toMatchObject({ ok: false, error: 'hard-link' });
    expect(fs.readFileSync(p, 'utf8')).toBe('original\n');
  });

  it('the descriptor read must be the file that was checked: another device with the same inode is refused', () => {
    const p = write('a.md', 'original\n');
    const r = readOk(p);
    const enc = ops.encodeForSave('mine\n', r.inspection) as { bytes: Buffer };
    const otherDevice = {
      ...fs,
      fstatSync: (fd: number) => {
        const st = fs.fstatSync(fd);
        return Object.assign(Object.create(Object.getPrototypeOf(st) as object) as fs.Stats, st, { dev: st.dev + 1 });
      },
    } as unknown as typeof fs;
    const b = memoryBackup();
    const res = ops.saveOverExistingFile({ fs: otherDevice, realPath: r.realPath, expectedHash: r.hash, bytes: enc.bytes, backup: b.fn });
    expect(res).toMatchObject({ ok: false, error: 'changed-on-disk' });
    expect(b.taken).toHaveLength(0);
    expect(fs.readFileSync(p, 'utf8')).toBe('original\n');
  });

  it('opens the resolved path with O_NOFOLLOW: a symlink swapped in after it was resolved is not followed', () => {
    if (process.platform === 'win32') return;
    const target = write('target.md', 'not to be read through a swapped link\n');
    const link = path.join(dir, 'swapped.md');
    fs.symlinkSync(target, link);
    const flags: number[] = [];
    const racing = {
      ...fs,
      // The swap happens between realpath and open: realpath still names the link itself.
      realpathSync: (p: fs.PathLike) => (String(p) === link ? link : fs.realpathSync(p)),
      openSync: (p: fs.PathLike, f?: fs.OpenMode, m?: fs.Mode) => {
        if (String(p) === link && typeof f === 'number') flags.push(f);
        return fs.openSync(p, f, m);
      },
    } as unknown as typeof fs;
    expect(ops.readExternalFile(racing, link)).toMatchObject({ ok: false, error: 'unreadable' });
    expect(flags).toHaveLength(1);
    expect(flags[0]! & fs.constants.O_NOFOLLOW).toBe(fs.constants.O_NOFOLLOW);
  });

  it('a symlink to a file with another extension is refused', () => {
    const target = write('secret.json', '{}');
    const link = path.join(dir, 'looks.md');
    fs.symlinkSync(target, link);
    expect(ops.readExternalFile(fs, link)).toMatchObject({ ok: false, error: 'unsupported-type' });
  });
});

describe('in-place fallback (the folder does not let us create a file)', () => {
  const noCreate = (code: string) =>
    ({
      ...fs,
      openSync: (p: fs.PathLike, flags?: fs.OpenMode, mode?: fs.Mode) => {
        if (String(p).includes('.cadence-')) throw Object.assign(new Error('denied'), { code });
        return fs.openSync(p, flags, mode);
      },
    }) as unknown as typeof fs;

  it('writes through the file itself, after the backup, and says so; shorter text truncates', () => {
    const p = write('a.md', 'a long original line\nsecond\n', 0o644);
    const order: string[] = [];
    const ino = fs.statSync(p).ino;
    const { res } = (() => {
      const r = readOk(p);
      const enc = ops.encodeForSave('short\n', r.inspection) as { bytes: Buffer };
      return {
        res: ops.saveOverExistingFile({
          fs: noCreate('EACCES'),
          realPath: r.realPath,
          expectedHash: r.hash,
          bytes: enc.bytes,
          backup: (cur) => {
            order.push(`backup:${cur.toString()}`);
            return { ok: true, backupId: 'b1' };
          },
        }),
      };
    })();
    expect(res).toMatchObject({ ok: true, method: 'in-place', backupId: 'b1' });
    expect(order).toEqual(['backup:a long original line\nsecond\n']);
    expect(fs.readFileSync(p, 'utf8')).toBe('short\n');
    expect(fs.statSync(p).ino).toBe(ino);
  });

  /** The in-place write fails part way: some bytes are on disk, then ENOSPC. `restoreFails`: the put-back fails too. */
  const failingInPlace = (realPath: string, restoreFails: boolean) => {
    let rPlusOpens = 0;
    let firstFd = -1;
    return {
      ...fs,
      openSync: (p: fs.PathLike, flags?: fs.OpenMode, mode?: fs.Mode) => {
        if (String(p).includes('.cadence-')) throw Object.assign(new Error('denied'), { code: 'EACCES' });
        const fd = fs.openSync(p, flags, mode);
        if (String(p) === realPath && flags === 'r+') {
          rPlusOpens += 1;
          if (rPlusOpens === 1) firstFd = fd;
        }
        return fd;
      },
      // The descriptor number is reused once closed: only the first r+ session fails.
      closeSync: (fd: number) => {
        if (fd === firstFd) firstFd = -2;
        return fs.closeSync(fd);
      },
      writeSync: (fd: number, buf: Buffer, off: number, len: number, pos: number) => {
        if (fd === firstFd) {
          if (off === 0 && len > 1) return fs.writeSync(fd, buf, 0, 1, pos);
          throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
        }
        if (restoreFails) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
        return fs.writeSync(fd, buf, off, len, pos);
      },
    } as unknown as typeof fs;
  };

  it('a write that fails part way puts the previous bytes back at once and checks them', () => {
    const p = write('a.md', 'the original text\n', 0o644);
    const r = readOk(p);
    const enc = ops.encodeForSave('XYZ new text that is longer\n', r.inspection) as { bytes: Buffer };
    const b = memoryBackup();
    const res = ops.saveOverExistingFile({ fs: failingInPlace(r.realPath, false), realPath: r.realPath, expectedHash: r.hash, bytes: enc.bytes, backup: b.fn });
    expect(res).toMatchObject({ ok: false, error: 'write-failed-restored', restored: true, code: 'ENOSPC', backupId: 'b1', method: 'in-place' });
    expect(fs.readFileSync(p, 'utf8')).toBe('the original text\n');
  });

  it('when putting the previous bytes back fails too, it says so (the backup is the way back)', () => {
    const p = write('a.md', 'the original text\n', 0o644);
    const r = readOk(p);
    const enc = ops.encodeForSave('XYZ new text that is longer\n', r.inspection) as { bytes: Buffer };
    const res = ops.saveOverExistingFile({ fs: failingInPlace(r.realPath, true), realPath: r.realPath, expectedHash: r.hash, bytes: enc.bytes, backup: memoryBackup().fn });
    expect(res).toMatchObject({ ok: false, error: 'write-failed-partial', restored: false, backupId: 'b1' });
  });

  /** A failing in-place write (as above) where `afterFailedWrite` runs once the failed session's descriptor is closed. */
  const failingThen = (realPath: string, afterFailedWrite: () => void, restoreFstat?: (st: fs.Stats) => fs.Stats) => {
    const base = failingInPlace(realPath, false);
    let failedSessionClosed = false;
    let rPlusOpens = 0;
    let restoreFd = -1;
    return {
      ...base,
      openSync: (p: fs.PathLike, flags?: fs.OpenMode, mode?: fs.Mode) => {
        const fd = base.openSync(p, flags, mode);
        if (String(p) === realPath && flags === 'r+') {
          rPlusOpens += 1;
          if (rPlusOpens === 2) restoreFd = fd;
        }
        return fd;
      },
      closeSync: (fd: number) => {
        base.closeSync(fd);
        if (!failedSessionClosed && rPlusOpens === 1) {
          failedSessionClosed = true;
          afterFailedWrite();
        }
      },
      fstatSync: (fd: number) => {
        const st = fs.fstatSync(fd);
        return fd === restoreFd && restoreFstat ? restoreFstat(st) : st;
      },
    } as unknown as typeof fs;
  };

  it('the put-back writes nothing when the path now names another file (inode)', () => {
    const p = write('a.md', 'the original text\n', 0o644);
    const r = readOk(p);
    const enc = ops.encodeForSave('XYZ new text that is longer\n', r.inspection) as { bytes: Buffer };
    const swapped = () => {
      // Another app replaced the file (new inode) right after our write failed.
      const other = path.join(dir, 'other.md');
      fs.writeFileSync(other, 'saved by another app\n');
      fs.renameSync(other, p);
    };
    const res = ops.saveOverExistingFile({ fs: failingThen(r.realPath, swapped), realPath: r.realPath, expectedHash: r.hash, bytes: enc.bytes, backup: memoryBackup().fn });
    expect(res).toMatchObject({ ok: false, error: 'write-failed-partial', restored: false, backupId: 'b1', method: 'in-place' });
    expect(fs.readFileSync(p, 'utf8')).toBe('saved by another app\n');
  });

  it('the put-back writes nothing when the device differs, even with the same inode number', () => {
    const p = write('a.md', 'the original text\n', 0o644);
    const r = readOk(p);
    const enc = ops.encodeForSave('XYZ new text that is longer\n', r.inspection) as { bytes: Buffer };
    const otherDevice = (st: fs.Stats) => Object.assign(Object.create(Object.getPrototypeOf(st) as object) as fs.Stats, st, { dev: st.dev + 1 });
    let onDiskAfterFailure = '';
    const res = ops.saveOverExistingFile({
      fs: failingThen(r.realPath, () => (onDiskAfterFailure = fs.readFileSync(p, 'utf8')), otherDevice),
      realPath: r.realPath,
      expectedHash: r.hash,
      bytes: enc.bytes,
      backup: memoryBackup().fn,
    });
    expect(res).toMatchObject({ ok: false, error: 'write-failed-partial', restored: false });
    // Only the one byte of the failed write is there: the put-back did not write.
    expect(fs.readFileSync(p, 'utf8')).toBe(onDiskAfterFailure);
    expect(onDiskAfterFailure).not.toBe('the original text\n');
  });

  it('a failed backup stops the in-place write too', () => {
    const p = write('a.md', 'keep\n');
    const { res } = editAndSave(p, 'x', () => ({ ok: false, error: 'nope' }), noCreate('EPERM'));
    expect(res).toMatchObject({ ok: false, error: 'backup-failed' });
    expect(fs.readFileSync(p, 'utf8')).toBe('keep\n');
  });
});

describe('leftover temp files', () => {
  it('removes only this file\'s own temp names older than 10 minutes, nothing else', () => {
    const p = write('a.md', 'original\n', 0o644);
    const old = (Date.now() - 20 * 60 * 1000) / 1000;
    const mk = (name: string, isDir = false) => {
      const q = path.join(dir, name);
      if (isDir) fs.mkdirSync(q);
      else fs.writeFileSync(q, 'leftover');
      fs.utimesSync(q, old, old);
      return name;
    };
    const stale = mk('.a.md.cadence-0a1b2c3d4e5f.tmp');
    const fresh = '.a.md.cadence-abcdef.tmp';
    fs.writeFileSync(path.join(dir, fresh), 'in use');
    const keep = [
      fresh,
      mk('.a.md.cadence-notHEX.tmp'),
      mk('.b.md.cadence-abcdef.tmp'),
      mk('a.md.cadence-abcdef.tmp'),
      mk('.a.md.cadence-abcdef.tmp.bak'),
      mk('.a.md.cadence-123456.tmp-dir'),
      mk('.a.md.cadence-fedcba.tmp', true),
    ];
    const { res } = editAndSave(p, 'more\n', memoryBackup().fn);
    expect(res.ok).toBe(true);
    const names = fs.readdirSync(dir);
    expect(names).not.toContain(stale);
    for (const k of keep) expect(names).toContain(k);
    expect(fs.readFileSync(p, 'utf8')).toBe('original\nmore\n');
  });
});

describe('save as', () => {
  it('a new name is created exclusively', () => {
    const target = path.join(dir, 'copy.md');
    const res = ops.saveAsFile({ fs, targetPath: target, bytes: Buffer.from('new\n'), backup: () => ({ ok: false, error: 'unused' }) });
    expect(res).toMatchObject({ ok: true, method: 'created', realPath: fs.realpathSync(target) });
    expect(fs.readFileSync(target, 'utf8')).toBe('new\n');
  });

  it('an existing file (replace confirmed in the dialog) is backed up first, then safely replaced', () => {
    const target = write('exists.md', 'old content\n');
    const seen: string[] = [];
    const res = ops.saveAsFile({
      fs,
      targetPath: target,
      bytes: Buffer.from('new\n'),
      backup: (p, cur) => {
        seen.push(`${path.basename(p)}:${cur.toString()}`);
        return { ok: true, backupId: 'b1' };
      },
    });
    expect(res).toMatchObject({ ok: true, method: 'rename' });
    expect(seen).toEqual(['exists.md:old content\n']);
    expect(fs.readFileSync(target, 'utf8')).toBe('new\n');
  });

  it('refuses other extensions and relative paths', () => {
    const backup = () => ({ ok: true as const, backupId: 'x' });
    expect(ops.saveAsFile({ fs, targetPath: path.join(dir, 'a.json'), bytes: Buffer.from('x'), backup })).toMatchObject({ ok: false, error: 'unsupported-type' });
    expect(ops.saveAsFile({ fs, targetPath: 'rel.md', bytes: Buffer.from('x'), backup })).toMatchObject({ ok: false, error: 'invalid' });
  });
});

describe('metadata of the saved file', () => {
  const xattr = (args: string[]) => childProcess.execFileSync('/usr/bin/xattr', args, { encoding: 'utf8' });
  const onMac = process.platform === 'darwin';
  // Under load `ls -le` sometimes cannot resolve the entry's user name and prints the user's GeneratedUID
  // instead (for `nobody`: FFFFEEEE-DDDD-CCCC-BBBB-AAAAFFFFFFFE). The ACL itself is intact, so both forms
  // are mapped to `user:nobody`. The UUID is read once from the directory service; if that fails, only the
  // name form is accepted.
  const nobodyUuid = (() => {
    if (!onMac) return null;
    try {
      const out = childProcess.execFileSync('/usr/bin/dscl', ['.', '-read', '/Users/nobody', 'GeneratedUID'], {
        encoding: 'utf8',
      });
      return /GeneratedUID:\s*([0-9A-F-]{36})/i.exec(out)?.[1]?.toUpperCase() ?? null;
    } catch {
      return null;
    }
  })();
  const canonicalOwner = (entry: string) => {
    const [owner, ...rest] = entry.split(' ');
    const id = owner.replace(/^user:/, '').toUpperCase();
    return nobodyUuid !== null && id === nobodyUuid ? ['user:nobody', ...rest].join(' ') : entry;
  };
  const aclOf = (p: string) =>
    childProcess
      .execFileSync('/bin/ls', ['-led', p], { encoding: 'utf8' })
      .split('\n')
      .slice(1)
      .map((l) => l.replace(/^\s*\d+:\s*/, '').trim())
      .filter(Boolean)
      .map(canonicalOwner);

  it.skipIf(!onMac)('macOS: Finder tags, other extended attributes and the ACL survive a save; content, mode and both hash checks are unchanged', () => {
    const p = write('tagged.md', 'original\n', 0o640);
    const tags = '62706c6973743030a10155526564da080a00000000000001010000000000000002000000000000000000000000000000000d';
    xattr(['-w', '-x', '--', 'com.apple.metadata:_kMDItemUserTags', tags, p]);
    xattr(['-w', '--', 'com.example.cadence-test', 'custom value', p]);
    childProcess.execFileSync('/bin/chmod', ['+a', 'user:nobody allow read', p]);
    const inoBefore = fs.statSync(p).ino;

    const b = memoryBackup();
    const { res } = editAndSave(p, 'more\n', b.fn);
    expect(res).toMatchObject({ ok: true, method: 'rename' });
    expect(fs.statSync(p).ino).not.toBe(inoBefore);
    expect(fs.readFileSync(p, 'utf8')).toBe('original\nmore\n');
    expect(fs.statSync(p).mode & 0o777).toBe(0o640);
    expect(xattr(['-p', '-x', '--', 'com.apple.metadata:_kMDItemUserTags', p]).replace(/\s+/g, '').toLowerCase()).toBe(tags);
    expect(xattr(['-p', '--', 'com.example.cadence-test', p]).trim()).toBe('custom value');
    expect(aclOf(p)).toEqual(['user:nobody allow read']);
    expect(b.taken.map((x) => x.toString())).toEqual(['original\n']);
    expect(fs.readdirSync(dir)).toEqual(['tagged.md']);

    // First hash check: changed on disk since it was read.
    const r = readOk(p);
    fs.writeFileSync(p, 'someone else\n');
    const enc = ops.encodeForSave('mine\n', r.inspection) as { bytes: Buffer };
    expect(ops.saveOverExistingFile({ fs, realPath: r.realPath, expectedHash: r.hash, bytes: enc.bytes, backup: b.fn })).toMatchObject({
      ok: false,
      error: 'changed-on-disk',
    });
    // Second hash check: changed after the backup, with the metadata already copied onto the temp file.
    const r2 = readOk(p);
    const raced = ops.saveOverExistingFile({
      fs,
      realPath: r2.realPath,
      expectedHash: r2.hash,
      bytes: Buffer.from('mine\n'),
      backup: () => {
        fs.writeFileSync(p, 'raced in\n');
        return { ok: true, backupId: 'b9' };
      },
    });
    expect(raced).toMatchObject({ ok: false, error: 'changed-on-disk', backupId: 'b9' });
    expect(fs.readFileSync(p, 'utf8')).toBe('raced in\n');
    expect(fs.readdirSync(dir)).toEqual(['tagged.md']);
  });

  it.skipIf(!onMac)('macOS: a copied ACL that denies delete does not leave the temp file behind when the replace fails', () => {
    const p = write('locked.md', 'original\n');
    childProcess.execFileSync('/bin/chmod', ['+a', 'everyone deny delete', p]);
    try {
      const { res } = editAndSave(p, 'more\n', memoryBackup().fn);
      // The ACL forbids replacing the file (it did before this change too); nothing else is left.
      expect(res).toMatchObject({ ok: false, error: 'write-failed: EACCES' });
      expect(fs.readFileSync(p, 'utf8')).toBe('original\n');
      expect(fs.readdirSync(dir)).toEqual(['locked.md']);
    } finally {
      childProcess.execFileSync('/bin/chmod', ['-N', p]);
    }
  });

  it('a metadata copy that fails is dropped: the save goes on through a fresh temp file, never in place', () => {
    const p = write('a.md', 'original\n', 0o644);
    const inoBefore = fs.statSync(p).ino;
    const seen: Array<{ src: number; dst: number }> = [];
    let n = 0;
    const r = readOk(p);
    const enc = ops.encodeForSave('edited\n', r.inspection) as { bytes: Buffer };
    const firstTemp = ops.tempPathFor(r.realPath, '000001');
    const res = ops.saveOverExistingFile({
      fs,
      realPath: r.realPath,
      expectedHash: r.hash,
      bytes: enc.bytes,
      backup: memoryBackup().fn,
      randomSuffix: () => `${(n += 1)}`.padStart(6, '0'),
      // Gets descriptors, never paths: the original's (read-only) and the temp file's.
      copyMetadata: (srcFd, dstFd) => {
        seen.push({ src: Number(fs.fstatSync(srcFd).ino), dst: Number(fs.fstatSync(dstFd).ino) });
        expect(fs.fstatSync(dstFd).ino).toBe(fs.lstatSync(firstTemp).ino);
        return 'failed';
      },
    });
    expect(res).toMatchObject({ ok: true, method: 'rename' });
    expect(seen).toHaveLength(1);
    expect(seen[0]!.src).toBe(Number(inoBefore));
    expect(n).toBe(2);
    expect(fs.statSync(p).ino).not.toBe(inoBefore);
    expect(fs.readFileSync(p, 'utf8')).toBe('edited\n');
    expect(fs.readdirSync(dir)).toEqual(['a.md']);
  });

  it('the original is not handed over when it is no longer the file the save read', () => {
    const p = write('a.md', 'original\n');
    const r = readOk(p);
    const enc = ops.encodeForSave('edited\n', r.inspection) as { bytes: Buffer };
    let called = 0;
    const swapping = {
      ...fs,
      // Right before the metadata step: the original's name now holds another file.
      fchmodSync: (fd: number, mode: fs.Mode) => {
        fs.fchmodSync(fd, mode);
        const other = path.join(dir, 'other.md');
        fs.writeFileSync(other, 'original\n');
        fs.renameSync(other, p);
      },
    } as unknown as typeof fs;
    const res = ops.saveOverExistingFile({
      fs: swapping,
      realPath: r.realPath,
      expectedHash: r.hash,
      bytes: enc.bytes,
      backup: memoryBackup().fn,
      copyMetadata: () => {
        called += 1;
        return 'kept';
      },
    });
    expect(called).toBe(0);
    // The copy counts as failed: a fresh temp, and the save itself goes on (same bytes on disk, so it may replace).
    expect(res).toMatchObject({ ok: true, method: 'rename' });
    expect(fs.readFileSync(p, 'utf8')).toBe('edited\n');
  });

  it('a temp name that no longer holds our file after the metadata copy is neither renamed nor removed', () => {
    const p = write('a.md', 'original\n');
    const r = readOk(p);
    const enc = ops.encodeForSave('edited\n', r.inspection) as { bytes: Buffer };
    const tmp = ops.tempPathFor(r.realPath, 'fixed1');
    const res = ops.saveOverExistingFile({
      fs,
      realPath: r.realPath,
      expectedHash: r.hash,
      bytes: enc.bytes,
      backup: memoryBackup().fn,
      randomSuffix: () => 'fixed1',
      copyMetadata: () => {
        fs.unlinkSync(tmp);
        fs.writeFileSync(tmp, '');
        return 'kept';
      },
    });
    expect(res).toMatchObject({ ok: false, error: 'write-failed: temp-replaced', backupId: 'b1' });
    expect(fs.readFileSync(p, 'utf8')).toBe('original\n');
    expect(fs.readFileSync(tmp, 'utf8')).toBe('');
  });

  it.skipIf(!onMac)('macOS: a temp name swapped for a hard link to another file leaves that file\'s xattrs and ACL alone', () => {
    const p = write('a.md', 'original\n');
    xattr(['-w', '--', 'com.example.cadence-test', 'from the original', p]);
    childProcess.execFileSync('/bin/chmod', ['+a', 'user:nobody allow read', p]);
    const victim = write('b.md', 'another file\n');
    xattr(['-w', '--', 'com.example.victim', 'keep me', victim]);
    childProcess.execFileSync('/bin/chmod', ['+a', 'user:nobody deny write', victim]);
    const r = readOk(p);
    const enc = ops.encodeForSave('edited\n', r.inspection) as { bytes: Buffer };
    const tmp = ops.tempPathFor(r.realPath, 'fixed2');
    const swapping = {
      ...fs,
      // Another account, in a shared folder, swaps our temp name for a hard link to b.md before the copy.
      fchmodSync: (fd: number, mode: fs.Mode) => {
        fs.fchmodSync(fd, mode);
        fs.unlinkSync(tmp);
        fs.linkSync(victim, tmp);
      },
    } as unknown as typeof fs;
    const res = ops.saveOverExistingFile({ fs: swapping, realPath: r.realPath, expectedHash: r.hash, bytes: enc.bytes, backup: memoryBackup().fn, randomSuffix: () => 'fixed2' });
    expect(res).toMatchObject({ ok: false, error: 'write-failed: temp-replaced' });
    expect(xattr(['-p', '--', 'com.example.victim', victim]).trim()).toBe('keep me');
    expect(xattr([victim]).split('\n')).not.toContain('com.example.cadence-test');
    expect(aclOf(victim)).toEqual(['user:nobody deny write']);
    expect(fs.readFileSync(victim, 'utf8')).toBe('another file\n');
    expect(fs.readFileSync(p, 'utf8')).toBe('original\n');
  });

  it('dropTemp clears an ACL only through a descriptor of our own temp file, never of a swapped name', () => {
    const tmp = write('.a.md.cadence-abc.tmp', 'ours');
    const ours = fs.statSync(tmp);
    const calls: Array<{ args: readonly string[]; stdio: unknown }> = [];
    const exec: ExecFileSync = (_file, args, options) => {
      calls.push({ args, stdio: options.stdio });
      return '';
    };
    let unlinks = 0;
    const denyFirstUnlink = {
      ...fs,
      unlinkSync: (p: fs.PathLike) => {
        unlinks += 1;
        if (unlinks === 1) throw Object.assign(new Error('denied'), { code: 'EACCES' });
        return fs.unlinkSync(p);
      },
    } as unknown as typeof fs;
    // The name now holds another file: no chmod, nothing removed.
    const other = write('other.md', 'not ours');
    fs.renameSync(other, tmp);
    ops.dropTemp(denyFirstUnlink, tmp, { dev: Number(ours.dev), ino: Number(ours.ino) }, { platform: 'darwin', execFileSync: exec });
    expect(calls).toHaveLength(0);
    expect(fs.readFileSync(tmp, 'utf8')).toBe('not ours');

    // Our own file: chmod gets /dev/fd/3 (the checked descriptor), then the unlink is tried again.
    unlinks = 0;
    const mine = fs.statSync(tmp);
    ops.dropTemp(denyFirstUnlink, tmp, { dev: Number(mine.dev), ino: Number(mine.ino) }, { platform: 'darwin', execFileSync: exec });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.args).toEqual(['-N', '/dev/fd/3']);
    expect(Array.isArray(calls[0]!.stdio) && typeof (calls[0]!.stdio as unknown[])[3] === 'number').toBe(true);
    expect(fs.existsSync(tmp)).toBe(false);

    // Without a copied ACL (null), or off macOS, never.
    const again = write('.a.md.cadence-def.tmp', 'x');
    unlinks = 0;
    ops.dropTemp(denyFirstUnlink, again, null, { platform: 'darwin', execFileSync: exec });
    unlinks = 0;
    const st = fs.statSync(again);
    ops.dropTemp(denyFirstUnlink, again, { dev: Number(st.dev), ino: Number(st.ino) }, { platform: 'linux', execFileSync: exec });
    expect(calls).toHaveLength(1);
  });

  it('runs one absolute binary with a fixed argument array (no shell, no path), the files as descriptors 3 and 4', () => {
    const calls: Array<{ file: string; args: readonly string[]; stdio: unknown }> = [];
    const exec: ExecFileSync = (file, args, options) => {
      calls.push({ file, args, stdio: options.stdio });
      return '0\n';
    };
    expect(ops.copyFileMetadata(11, 12, { platform: 'darwin', execFileSync: exec })).toBe('kept');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.file).toBe('/usr/bin/osascript');
    expect(calls[0]!.args.slice(0, 3)).toEqual(['-l', 'JavaScript', '-e']);
    expect(calls[0]!.args).toHaveLength(4);
    expect(calls[0]!.args[3]).toContain('fcopyfile(3, 4, null, 5)');
    expect(calls[0]!.stdio).toEqual(['ignore', 'pipe', 'ignore', 11, 12]);

    expect(ops.copyFileMetadata(11, 12, { platform: 'linux', execFileSync: exec })).toBe('skipped');
    expect(ops.copyFileMetadata(11, 12, { platform: 'win32', execFileSync: exec })).toBe('skipped');
    expect(ops.copyFileMetadata(-1, 12, { platform: 'darwin', execFileSync: exec })).toBe('failed');
    expect(calls).toHaveLength(1);
    expect(ops.copyFileMetadata(11, 12, { platform: 'darwin', execFileSync: () => '-1\n' })).toBe('failed');
    const throwing: ExecFileSync = () => {
      throw new Error('timed out');
    };
    expect(ops.copyFileMetadata(11, 12, { platform: 'darwin', execFileSync: throwing })).toBe('failed');
  });
});
