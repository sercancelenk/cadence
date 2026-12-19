'use strict';

/**
 * Reading and writing a file the user opened from Finder (file mode). No Electron import: tests run it on real
 * temp folders.
 *
 * Write rules (docs/rules/zero-data-loss.md, docs/BACKUP-RECOVERY-STANDARD.md B1):
 * 1. The file on disk must still be the bytes the editor started from (sha256), checked when the save starts
 *    and again right before the file is replaced. Otherwise nothing is written: 'changed-on-disk'.
 * 2. A backup of the bytes on disk is written and read back first. No backup, no write.
 * 3. The new bytes go to a new temp file in the same folder (exclusive create, never an existing name), are
 *    fsynced, get the original permission bits, and are renamed over the file; then the folder is fsynced.
 *    When the folder does not let us create a file, the file itself is rewritten in place (only after the
 *    backup), and the result says so.
 * 4. The file is read back; its hash must be the hash of what we meant to write.
 * A symlink is followed: the target is written and the link stays as it is. A file with more than one hard
 * link is never written (decision K7): a rename would split it from its other names.
 */

const crypto = require('crypto');
const path = require('path');

const { writeAllSync } = require('../persistence/writeAllSync.cjs');
const {
  MAX_FILE_BYTES,
  isFileModeExtension,
  inspectBytes,
  encodeText,
  isWellFormedText,
  sha256Hex,
} = require('./codec.cjs');
const { fsyncDir, errCode } = require('./backups.cjs');

/**
 * @typedef {import('./codec.cjs').Encoding} Encoding
 * @typedef {import('./codec.cjs').Eol} Eol
 * @typedef {{ encoding: Encoding; bom: boolean; eol: Eol }} FileFormat
 * @typedef {'hard-link' | 'read-only' | import('./codec.cjs').CodecReadOnlyReason} ReadOnlyReason
 * @typedef {{ size: number; mtimeMs: number; ino: number; nlink: number; mode: number }} StatSnapshot
 */

/** Temp names are cut so the whole name stays under common 255-byte limits. */
const TEMP_BASE_MAX = 80;

/** @param {import('fs').Stats} st @returns {StatSnapshot} */
function snapshotStat(st) {
  return { size: st.size, mtimeMs: st.mtimeMs, ino: st.ino, nlink: st.nlink, mode: st.mode };
}

/**
 * @param {typeof import('fs')} fs @param {string} p
 * @returns {boolean} the permission bits and the OS both allow writing
 */
function isWritable(fs, p, mode) {
  // Root passes access(W_OK) for any file, so the permission bits are checked too (a 0444 file is read-only
  // in Finder's sense whoever runs the app).
  if ((mode & 0o222) === 0) return false;
  try {
    fs.accessSync(p, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * @param {typeof import('fs')} fs
 * @param {string} openedPath the path from Finder / argv / the Open dialog
 * @returns {{ ok: true; realPath: string; isSymlink: boolean; bytes: Buffer; hash: string; stat: StatSnapshot;
 *   inspection: import('./codec.cjs').Inspection; readOnlyReason: ReadOnlyReason | null }
 *   | { ok: false; error: 'not-found' | 'not-a-file' | 'unsupported-type' | 'too-large' | 'unreadable' }}
 */
function readExternalFile(fs, openedPath) {
  let isSymlink = false;
  let realPath;
  try {
    isSymlink = fs.lstatSync(openedPath).isSymbolicLink();
    realPath = fs.realpathSync(openedPath);
  } catch (err) {
    return { ok: false, error: errCode(err) === 'ENOENT' ? 'not-found' : 'unreadable' };
  }
  if (!isFileModeExtension(openedPath) || !isFileModeExtension(realPath)) return { ok: false, error: 'unsupported-type' };
  const read = readRegularFile(fs, realPath);
  if (!read.ok) return read;
  const { bytes, stat: st } = read;
  const inspection = inspectBytes(bytes);
  /** @type {ReadOnlyReason | null} */
  let readOnlyReason = null;
  if (st.nlink > 1) readOnlyReason = 'hard-link';
  else if (!isWritable(fs, realPath, st.mode)) readOnlyReason = 'read-only';
  else readOnlyReason = inspection.readOnlyReason;
  return { ok: true, realPath, isSymlink, bytes, hash: sha256Hex(bytes), stat: snapshotStat(st), inspection, readOnlyReason };
}

/**
 * Reads a file through one descriptor: opened read-only and non-blocking (a FIFO or device swapped in
 * after a stat cannot hang the main process), checked with fstat on that same descriptor (regular file,
 * at most MAX_FILE_BYTES), and read for at most MAX_FILE_BYTES + 1 bytes, so a file that grows while it
 * is read is still refused as too large.
 * @param {typeof import('fs')} fs @param {string} p
 * @returns {{ ok: true; bytes: Buffer; stat: import('fs').Stats }
 *   | { ok: false; error: 'not-found' | 'not-a-file' | 'too-large' | 'unreadable' }}
 */
function readRegularFile(fs, p) {
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK ?? 0);
  let fd;
  try {
    fd = fs.openSync(p, flags);
  } catch (err) {
    return { ok: false, error: errCode(err) === 'ENOENT' ? 'not-found' : 'unreadable' };
  }
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) return { ok: false, error: 'not-a-file' };
    if (st.size > MAX_FILE_BYTES) return { ok: false, error: 'too-large' };
    const buf = Buffer.alloc(MAX_FILE_BYTES + 1);
    let read = 0;
    while (read < buf.length) {
      const n = fs.readSync(fd, buf, read, buf.length - read, read);
      if (!(n > 0)) break;
      read += n;
    }
    if (read > MAX_FILE_BYTES) return { ok: false, error: 'too-large' };
    return { ok: true, bytes: Buffer.from(buf.subarray(0, read)), stat: st };
  } catch {
    return { ok: false, error: 'unreadable' };
  } finally {
    try {
      fs.closeSync(fd);
    } catch {
      /* ignore */
    }
  }
}

/**
 * Checks the editor text and turns it into the file's bytes.
 * @param {unknown} text @param {FileFormat} format
 * @returns {{ ok: true; bytes: Buffer } | { ok: false; error: 'invalid-text' | 'too-large' | 'read-only' }}
 */
function encodeForSave(text, format) {
  if (typeof text !== 'string' || !isWellFormedText(text)) return { ok: false, error: 'invalid-text' };
  if (format.eol === 'mixed' || (format.encoding !== 'utf8' && format.encoding !== 'utf16le')) {
    return { ok: false, error: 'read-only' };
  }
  const bytes = encodeText(text, format);
  if (bytes.length > MAX_FILE_BYTES) return { ok: false, error: 'too-large' };
  return { ok: true, bytes };
}

/**
 * The file as it is now, when it is still one we may write: a regular file (not replaced by a link) with a
 * single name that we are allowed to write. Checked again right before every write, because the file may
 * have been chmod-ed, hard-linked or swapped since it was opened.
 * @param {typeof import('fs')} fs @param {string} realPath
 * @returns {{ ok: true; bytes: Buffer; hash: string; stat: import('fs').Stats } | { ok: false; error: string }}
 */
function readCurrent(fs, realPath) {
  let st;
  try {
    st = fs.lstatSync(realPath);
  } catch (err) {
    return { ok: false, error: errCode(err) === 'ENOENT' ? 'changed-on-disk' : 'unreadable' };
  }
  if (!st.isFile()) return { ok: false, error: 'changed-on-disk' };
  if (st.nlink !== 1) return { ok: false, error: 'hard-link' };
  if (!isWritable(fs, realPath, st.mode)) return { ok: false, error: 'read-only' };
  if (st.size > MAX_FILE_BYTES) return { ok: false, error: 'changed-on-disk' };
  const read = readRegularFile(fs, realPath);
  if (!read.ok) return { ok: false, error: read.error === 'not-found' || read.error === 'not-a-file' || read.error === 'too-large' ? 'changed-on-disk' : 'unreadable' };
  // The descriptor's own stat: what was read is the file that was checked.
  if (read.stat.ino !== st.ino || read.stat.nlink !== 1) return { ok: false, error: read.stat.nlink !== 1 ? 'hard-link' : 'changed-on-disk' };
  return { ok: true, bytes: read.bytes, hash: sha256Hex(read.bytes), stat: read.stat };
}

/** @param {string} realPath @param {string} suffix */
function tempPathFor(realPath, suffix) {
  const base = path.basename(realPath).slice(0, TEMP_BASE_MAX);
  // A leading dot keeps it out of Finder while it exists.
  return path.join(path.dirname(realPath), `.${base}.cadence-${suffix}.tmp`);
}

/** Leftover temp files older than this are ours from a save that never finished (a crash, a power cut). */
const STALE_TEMP_AGE_MS = 10 * 60 * 1000;

/** @param {string} s */
function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Removes this file's own leftover temp files: exactly `.<basename>.cadence-<hex>.tmp` (the name
 * tempPathFor gives), a regular file, last changed more than STALE_TEMP_AGE_MS ago. Nothing else in the
 * folder is touched; any error leaves the file where it is.
 * @param {typeof import('fs')} fs @param {string} realPath @param {number} nowMs
 * @returns {number} how many were removed
 */
function removeStaleTemps(fs, realPath, nowMs) {
  const dir = path.dirname(realPath);
  const base = path.basename(realPath).slice(0, TEMP_BASE_MAX);
  const re = new RegExp(`^\\.${escapeRegExp(base)}\\.cadence-[0-9a-f]+\\.tmp$`);
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return 0;
  }
  let removed = 0;
  for (const name of names) {
    if (!re.test(name)) continue;
    const p = path.join(dir, name);
    try {
      const st = fs.lstatSync(p);
      if (!st.isFile() || nowMs - st.mtimeMs <= STALE_TEMP_AGE_MS) continue;
      fs.unlinkSync(p);
      removed += 1;
    } catch {
      /* leave it */
    }
  }
  return removed;
}

/** Codes that mean "this folder does not let us create a file". */
const NO_CREATE_CODES = new Set(['EACCES', 'EPERM', 'EROFS']);

/**
 * Saves `bytes` over the file at `realPath`, following the rules at the top of this file.
 * @param {{
 *   fs: typeof import('fs');
 *   realPath: string;
 *   expectedHash: string;
 *   bytes: Buffer;
 *   backup: (current: Buffer) => { ok: true; backupId: string } | { ok: false; error: string };
 *   randomSuffix?: () => string;
 *   now?: () => number;
 * }} args
 * @returns {{ ok: true; method: 'rename' | 'in-place' | 'unchanged'; hash: string; backupId: string | null; stat: StatSnapshot }
 *   | { ok: false; error: string; backupId?: string; method?: 'rename' | 'in-place'; restored?: boolean }}
 */
function saveOverExistingFile(args) {
  const { fs, realPath, expectedHash, bytes } = args;
  const randomSuffix = args.randomSuffix ?? (() => crypto.randomBytes(6).toString('hex'));
  const now = args.now ?? (() => Date.now());
  const newHash = sha256Hex(bytes);

  const current = readCurrent(fs, realPath);
  if (!current.ok) return current;
  if (current.hash !== expectedHash) return { ok: false, error: 'changed-on-disk' };
  if (current.hash === newHash) {
    return { ok: true, method: 'unchanged', hash: newHash, backupId: null, stat: snapshotStat(current.stat) };
  }

  // B1: no backup, no write.
  const backup = args.backup(current.bytes);
  if (!backup.ok) return { ok: false, error: 'backup-failed' };
  const backupId = backup.backupId;

  removeStaleTemps(fs, realPath, now());
  const mode = current.stat.mode & 0o7777;
  const dir = path.dirname(realPath);
  const tmpPath = tempPathFor(realPath, randomSuffix());
  /** @type {number | null} */
  let fd = null;
  try {
    // 'wx': O_CREAT | O_EXCL. Never opens (or truncates) a file that is already there.
    fd = fs.openSync(tmpPath, 'wx', 0o600);
  } catch (err) {
    const code = errCode(err);
    if (code === 'EEXIST') return { ok: false, error: 'temp-exists', backupId };
    if (NO_CREATE_CODES.has(code)) return writeInPlace(fs, realPath, expectedHash, bytes, newHash, backupId);
    return { ok: false, error: `write-failed: ${code}`, backupId };
  }

  const dropTemp = () => {
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      /* already gone */
    }
  };
  try {
    writeAllSync(fs, fd, bytes);
    fs.fchmodSync(fd, mode);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
  } catch (err) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        /* ignore */
      }
    }
    dropTemp();
    return { ok: false, error: `write-failed: ${errCode(err)}`, backupId };
  }

  // Last look before the replace: another app may have saved meanwhile.
  const again = readCurrent(fs, realPath);
  if (!again.ok || again.hash !== expectedHash) {
    dropTemp();
    return { ok: false, error: again.ok ? 'changed-on-disk' : again.error, backupId };
  }

  try {
    fs.renameSync(tmpPath, realPath);
  } catch (err) {
    dropTemp();
    return { ok: false, error: `write-failed: ${errCode(err)}`, backupId };
  }
  fsyncDir(fs, dir);
  return verifyWritten(fs, realPath, newHash, backupId, 'rename');
}

/**
 * Fallback when the folder does not let us create the temp file: rewrite the file through its own
 * descriptor. Bytes are written from offset 0 and the file is cut to the new length afterwards, so a failure
 * part way leaves old bytes after the new ones rather than an empty file. Only ever reached after the backup.
 * @param {typeof import('fs')} fs @param {string} realPath @param {string} expectedHash
 * @param {Buffer} bytes @param {string} newHash @param {string} backupId
 */
function writeInPlace(fs, realPath, expectedHash, bytes, newHash, backupId) {
  /** @type {number | null} */
  let fd;
  try {
    fd = fs.openSync(realPath, 'r+');
  } catch (err) {
    return { ok: false, error: `write-failed: ${errCode(err)}`, backupId, method: /** @type {const} */ ('in-place') };
  }
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.nlink > 1 || st.size > MAX_FILE_BYTES) {
      return { ok: false, error: 'changed-on-disk', backupId, method: /** @type {const} */ ('in-place') };
    }
    const onDisk = Buffer.alloc(st.size);
    let read = 0;
    while (read < onDisk.length) {
      const n = fs.readSync(fd, onDisk, read, onDisk.length - read, read);
      if (n <= 0) break;
      read += n;
    }
    if (read !== onDisk.length || sha256Hex(onDisk) !== expectedHash) {
      return { ok: false, error: 'changed-on-disk', backupId, method: /** @type {const} */ ('in-place') };
    }
    try {
      writeAllSync(fs, fd, bytes);
      fs.ftruncateSync(fd, bytes.length);
      fs.fsyncSync(fd);
    } catch (err) {
      const code = errCode(err);
      try {
        fs.closeSync(fd);
      } catch {
        /* ignore */
      }
      fd = null;
      // The file may now be partly written. Put the bytes it held back at once (one try), then check them.
      const restored = restoreInPlace(fs, realPath, onDisk, expectedHash, st.ino);
      if (!restored) console.warn(`[cadence] file mode: in-place write failed (${code}) and the previous version could not be put back`);
      return {
        ok: false,
        error: restored ? 'write-failed-restored' : 'write-failed-partial',
        code,
        restored,
        backupId,
        method: /** @type {const} */ ('in-place'),
      };
    }
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        /* ignore */
      }
    }
  }
  return verifyWritten(fs, realPath, newHash, backupId, 'in-place');
}

/**
 * After a failed in-place write: writes `original` (the bytes the backup holds) over the file through the
 * same r+ path, cuts it to that length, fsyncs, and reads it back. True only when the file's hash is the
 * hash it had before the save.
 * Writes nothing when the path no longer names the same file (inode) it wrote to.
 * @param {typeof import('fs')} fs @param {string} realPath @param {Buffer} original @param {string} expectedHash
 * @param {number | bigint} ino
 */
function restoreInPlace(fs, realPath, original, expectedHash, ino) {
  let fd = null;
  try {
    fd = fs.openSync(realPath, 'r+');
    const now = fs.fstatSync(fd);
    if (!now.isFile() || now.ino !== ino) return false;
    writeAllSync(fs, fd, original);
    fs.ftruncateSync(fd, original.length);
    fs.fsyncSync(fd);
  } catch {
    return false;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        /* ignore */
      }
    }
  }
  try {
    return sha256Hex(fs.readFileSync(realPath)) === expectedHash;
  } catch {
    return false;
  }
}

/**
 * @param {typeof import('fs')} fs @param {string} realPath @param {string} newHash
 * @param {string | null} backupId @param {'rename' | 'in-place'} method
 */
function verifyWritten(fs, realPath, newHash, backupId, method) {
  try {
    const back = fs.readFileSync(realPath);
    if (sha256Hex(back) !== newHash) return { ok: false, error: 'verify-failed', backupId: backupId ?? undefined, method };
    return { ok: true, method, hash: newHash, backupId, stat: snapshotStat(fs.statSync(realPath)) };
  } catch (err) {
    return { ok: false, error: `verify-failed: ${errCode(err)}`, backupId: backupId ?? undefined, method };
  }
}

/**
 * "Save as" to a path the user picked in the save dialog. A new name is created exclusively (an existing
 * file is never truncated by the open). When the name exists (the dialog asked the user to replace it), the
 * file is treated like any other overwrite: backup first, then the safe writer, against the bytes read now.
 * @param {{
 *   fs: typeof import('fs');
 *   targetPath: string;
 *   bytes: Buffer;
 *   backup: (realPath: string, current: Buffer) => { ok: true; backupId: string } | { ok: false; error: string };
 *   randomSuffix?: () => string;
 * }} args
 * @returns {{ ok: true; realPath: string; method: 'created' | 'rename' | 'in-place' | 'unchanged'; hash: string;
 *   backupId: string | null; stat: StatSnapshot } | { ok: false; error: string; backupId?: string }}
 */
function saveAsFile(args) {
  const { fs, targetPath, bytes } = args;
  if (typeof targetPath !== 'string' || !path.isAbsolute(targetPath)) return { ok: false, error: 'invalid' };
  if (!isFileModeExtension(targetPath)) return { ok: false, error: 'unsupported-type' };
  const newHash = sha256Hex(bytes);
  let fd;
  try {
    fd = fs.openSync(targetPath, 'wx', 0o666);
  } catch (err) {
    if (errCode(err) !== 'EEXIST') return { ok: false, error: `write-failed: ${errCode(err)}` };
    let realPath;
    try {
      realPath = fs.realpathSync(targetPath);
    } catch (e) {
      return { ok: false, error: `write-failed: ${errCode(e)}` };
    }
    if (!isFileModeExtension(realPath)) return { ok: false, error: 'unsupported-type' };
    const current = readCurrent(fs, realPath);
    if (!current.ok) return current;
    const result = saveOverExistingFile({
      fs,
      realPath,
      expectedHash: current.hash,
      bytes,
      backup: (cur) => args.backup(realPath, cur),
      randomSuffix: args.randomSuffix,
    });
    return result.ok ? { ...result, realPath } : result;
  }
  try {
    writeAllSync(fs, fd, bytes);
    fs.fsyncSync(fd);
  } catch (err) {
    // Our own new file, half written: take it away so no broken copy is left behind, but only while the
    // name still points at the file we created (same inode).
    let ours = false;
    try {
      ours = fs.fstatSync(fd).ino === fs.lstatSync(targetPath).ino;
    } catch {
      ours = false;
    }
    try {
      fs.closeSync(fd);
    } catch {
      /* ignore */
    }
    if (ours) {
      try {
        fs.unlinkSync(targetPath);
      } catch {
        /* ignore */
      }
    }
    return { ok: false, error: `write-failed: ${errCode(err)}` };
  }
  fs.closeSync(fd);
  fsyncDir(fs, path.dirname(targetPath));
  let realPath;
  try {
    realPath = fs.realpathSync(targetPath);
  } catch (err) {
    return { ok: false, error: `verify-failed: ${errCode(err)}` };
  }
  const verified = verifyWritten(fs, realPath, newHash, null, 'rename');
  if (!verified.ok) return verified;
  return { ok: true, realPath, method: 'created', hash: newHash, backupId: null, stat: verified.stat };
}

module.exports = {
  readExternalFile,
  encodeForSave,
  saveOverExistingFile,
  saveAsFile,
  tempPathFor,
  removeStaleTemps,
  STALE_TEMP_AGE_MS,
};
