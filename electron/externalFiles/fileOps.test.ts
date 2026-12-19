import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The file-mode writer on real temp folders: byte-exact round trips, refusal when the file changed on disk,
 * backup before write (and no write without one), symlinks, hard links, read-only files, permission bits,
 * temp-name collisions, the in-place fallback, size limits, non-regular files.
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
  }) => { ok: boolean; method?: string; hash?: string; error?: string; backupId?: string | null; restored?: boolean; code?: string };
  saveAsFile: (a: {
    fs: typeof fs;
    targetPath: string;
    bytes: Buffer;
    backup: (p: string, cur: Buffer) => { ok: true; backupId: string } | { ok: false; error: string };
  }) => { ok: boolean; method?: string; realPath?: string; error?: string };
  tempPathFor: (p: string, s: string) => string;
};

const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');
let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-xfile-'));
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
