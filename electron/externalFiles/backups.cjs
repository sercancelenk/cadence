'use strict';

/**
 * Backups of files edited in file mode (approved decision K6), taken BEFORE every write (B1: a save that
 * cannot write its backup does not happen).
 *
 * Layout: <root>/<accountId>/<sha1(realPath)>/<createdAtMs>-<kind>-<random>.<sealed|plain>.bak
 * - sealed: the file's bytes in a binary envelope under the account's data key (persistence/dataEnvelope.cjs),
 *   read back with the current key and then each earlier key (B2: `previousKeys`).
 * - plain: only for an account that is not encrypted (no `encSalt`, deps.requiresSeal false). The bytes are
 *   the user's own file as it was on disk; the file gets 0600 and its folders 0700. An encrypted account
 *   with no key in memory gets no backup at all ('no-key'), so B1 stops the save instead of leaving the
 *   file's text on disk unsealed.
 * The directory name is a hash, so the folder does not spell the file's path.
 *
 * Retention while the file is open: per file and per kind (original / recovered), newest 5. Never pruned: the
 * newest one of each kind, and the oldest 'original' (the file as it was before Cadence first changed it).
 * Pruning runs only after a backup was written and verified and only touches names this module writes. While
 * the folder holds a write marker no 'original' is pruned ('recovered' keeps its count).
 *
 * Session scope (owner decision 2026-12-20: file mode is fully temporary): a file's backups are deleted when
 * it is closed, when its account signs out or another signs in, on quit, and at start-up for anything a
 * crash left (`removeFileBackups`, `sweepAccount`, `sweepAll`). The one exception is decided from disk: a
 * folder holding WRITE_MARKER_NAME is never deleted. The marker is written (and fsynced) after the backup
 * and before the user's file is touched (`beginWrite`). The controller removes it (`endWrite`) only when the
 * save that created it ends with the file untouched or read back as the old or the new bytes, or when the
 * user discards the recovery. A marker found at the start of a save is never removed by that save. So a crash
 * at any point, or a save that left the file in an unknown state, keeps the backup until the user decides;
 * reopening the file shows it under Backups.
 * Deletion proves every folder it enters is a real directory inside the root (lstat, no symlink, realpath
 * equals the expected path) and removes only backup names and their temp files, then the emptied folders.
 */

const crypto = require('crypto');
const path = require('path');

const { writeAllSync } = require('../persistence/writeAllSync.cjs');
const { encryptBuffer, decryptBuffer } = require('../persistence/dataEnvelope.cjs');
const { sha256Hex } = require('./codec.cjs');

const EXTERNAL_FILE_BACKUPS_DIRNAME = 'external-file-backups';
const BACKUP_KEEP_COUNT = 5;
/** In a file's backup folder while a write to that file may be under way or ended in an unknown state. */
const WRITE_MARKER_NAME = 'write-in-progress';
/** Next to the marker: a save made while the marker was already there may have damaged the file again. */
const DAMAGE_MARKER_NAME = 'damaged-under-marker';

const ACCOUNT_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const BACKUP_NAME_RE = /^(\d{13,16})-(original|recovered)-([a-f0-9]{8})\.(sealed|plain)\.bak$/;
/** The temp name writeBackup uses before its rename; a crash can leave one behind. */
const BACKUP_TMP_RE = /^\d{13,16}-(?:original|recovered)-[a-f0-9]{8}\.(?:sealed|plain)\.bak\.tmp$/;
/** sha1 hex of the real path (fileKeyFor). */
const FILE_KEY_RE = /^[a-f0-9]{40}$/;

/** @typedef {'original' | 'recovered'} BackupKind */
/** @typedef {{ backupId: string; createdAt: number; kind: BackupKind; sealed: boolean }} BackupEntry */

/** @param {string} realPath */
function fileKeyFor(realPath) {
  return crypto.createHash('sha1').update(realPath, 'utf8').digest('hex');
}

/**
 * @param {{
 *   fs: typeof import('fs');
 *   rootDir: () => string;
 *   getKey: (accountId: string) => Buffer | null;
 *   getPreviousKeys: (accountId: string) => Buffer[];
 *   requiresSeal?: (accountId: string) => boolean;
 *   now?: () => number;
 *   randomHex?: () => string;
 * }} deps rootDir: userData/external-file-backups. requiresSeal: the account is encrypted, so its backups
 *   must be sealed; missing or throwing counts as true (fail closed: no plain copy unless the caller says so).
 */
function createBackupStore(deps) {
  const fs = deps.fs;
  const now = deps.now ?? (() => Date.now());
  const randomHex = deps.randomHex ?? (() => crypto.randomBytes(4).toString('hex'));

  /** @param {string} accountId */
  function mustSeal(accountId) {
    if (typeof deps.requiresSeal !== 'function') return true;
    try {
      return deps.requiresSeal(accountId) !== false;
    } catch {
      return true;
    }
  }

  /** @param {string} accountId @param {string} realPath */
  function dirFor(accountId, realPath) {
    if (typeof accountId !== 'string' || !ACCOUNT_ID_RE.test(accountId)) return null;
    return path.join(deps.rootDir(), accountId, fileKeyFor(realPath));
  }

  /** @param {string} dir @returns {BackupEntry[]} newest first; foreign names are ignored */
  function entriesIn(dir) {
    let names;
    try {
      names = fs.readdirSync(dir);
    } catch {
      return [];
    }
    /** @type {BackupEntry[]} */
    const out = [];
    for (const name of names) {
      const m = BACKUP_NAME_RE.exec(name);
      if (!m) continue;
      out.push({ backupId: name, createdAt: Number(m[1]), kind: /** @type {BackupKind} */ (m[2]), sealed: m[4] === 'sealed' });
    }
    out.sort((a, b) => b.createdAt - a.createdAt || (a.backupId < b.backupId ? 1 : -1));
    return out;
  }

  /**
   * @param {BackupEntry} entry
   * @param {Buffer} stored
   * @param {string} accountId
   * @returns {Buffer | null}
   */
  function openStored(entry, stored, accountId) {
    if (!entry.sealed) return stored;
    const text = stored.toString('utf8');
    const key = deps.getKey(accountId);
    const keys = [...(key ? [key] : []), ...(key ? deps.getPreviousKeys(accountId) : [])];
    for (const k of keys) {
      const plain = decryptBuffer(text, k);
      if (plain) return plain;
    }
    return null;
  }

  /**
   * Writes one backup and reads it back. Nothing is pruned unless this succeeded. An encrypted account with
   * no key in memory gets 'no-key' and nothing is written.
   * @param {string} accountId
   * @param {string} realPath the file the bytes belong to
   * @param {Buffer} bytes
   * @param {BackupKind} kind
   * @returns {{ ok: true; backupId: string; sealed: boolean; pruned: number } | { ok: false; error: string }}
   */
  function writeBackup(accountId, realPath, bytes, kind) {
    const dir = dirFor(accountId, realPath);
    if (!dir) return { ok: false, error: 'no-account' };
    if (kind !== 'original' && kind !== 'recovered') return { ok: false, error: 'invalid' };
    const key = deps.getKey(accountId);
    const sealed = !!key;
    if (!sealed && mustSeal(accountId)) return { ok: false, error: 'no-key' };
    const name = `${now()}-${kind}-${randomHex()}.${sealed ? 'sealed' : 'plain'}.bak`;
    if (!BACKUP_NAME_RE.test(name)) return { ok: false, error: 'invalid' };
    const finalPath = path.join(dir, name);
    const tmpPath = `${finalPath}.tmp`;
    const stored = sealed ? Buffer.from(encryptBuffer(bytes, /** @type {Buffer} */ (key)), 'utf8') : bytes;
    let fd = null;
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      fd = fs.openSync(tmpPath, 'wx', 0o600);
      writeAllSync(fs, fd, stored);
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      fd = null;
      fs.renameSync(tmpPath, finalPath);
      fsyncDir(fs, dir);
    } catch (err) {
      if (fd !== null) {
        try {
          fs.closeSync(fd);
        } catch {
          /* ignore */
        }
      }
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        /* not there */
      }
      return { ok: false, error: `backup-write-failed: ${errCode(err)}` };
    }
    // Read back: a backup that does not open to the same bytes is no backup.
    let verified = false;
    try {
      const back = openStored({ backupId: name, createdAt: 0, kind, sealed }, fs.readFileSync(finalPath), accountId);
      verified = !!back && sha256Hex(back) === sha256Hex(bytes);
    } catch {
      verified = false;
    }
    if (!verified) {
      try {
        fs.unlinkSync(finalPath);
      } catch {
        /* ignore */
      }
      return { ok: false, error: 'backup-verify-failed' };
    }
    // A marker means an earlier write of this file may have left it damaged: no 'original' goes until the
    // user discards the recovery. 'recovered' copies (the editor's text) keep their normal count so they
    // cannot pile up.
    const pruned = prune(dir, name, !hasMarkerIn(dir));
    return { ok: true, backupId: name, sealed, pruned };
  }

  /**
   * Per kind ('original' and 'recovered' each have their own BACKUP_KEEP_COUNT slots, so many reloads from
   * disk never push out the backups of the file's own earlier versions, and the other way round): keep the
   * newest BACKUP_KEEP_COUNT; the one just written (`keepName`) and the newest entry of each kind always
   * stay. The oldest 'original' stays too, outside the count: it is the file as it was before Cadence first
   * changed it, the one copy no later save can give back. No age limit: backups end with the file's session.
   * Errors are swallowed: a backup that stays is never a loss.
   * @param {string} dir @param {string} keepName @param {boolean} pruneOriginals false while a marker is there
   */
  function prune(dir, keepName, pruneOriginals) {
    const entries = entriesIn(dir);
    // entriesIn is newest first, so the last 'original' is the oldest one.
    const oldestOriginal = entries.filter((e) => e.kind === 'original').pop()?.backupId;
    /** @type {Record<BackupKind, number>} */
    const seen = { original: 0, recovered: 0 };
    let removed = 0;
    for (const entry of entries) {
      const index = seen[entry.kind];
      seen[entry.kind] = index + 1;
      if (index === 0 || entry.backupId === keepName || entry.backupId === oldestOriginal) continue;
      if (entry.kind === 'original' && !pruneOriginals) continue;
      if (index < BACKUP_KEEP_COUNT) continue;
      try {
        fs.unlinkSync(path.join(dir, entry.backupId));
        removed += 1;
      } catch {
        /* keep it */
      }
    }
    return removed;
  }

  /** @param {string} accountId @param {string} realPath @returns {BackupEntry[]} */
  function listBackups(accountId, realPath) {
    const dir = dirFor(accountId, realPath);
    return dir ? entriesIn(dir) : [];
  }

  /**
   * @param {string} accountId @param {string} realPath @param {unknown} backupId
   * @returns {{ ok: true; bytes: Buffer; entry: BackupEntry } | { ok: false; error: string }}
   */
  function readBackup(accountId, realPath, backupId) {
    const dir = dirFor(accountId, realPath);
    if (!dir || typeof backupId !== 'string' || !BACKUP_NAME_RE.test(backupId)) return { ok: false, error: 'invalid' };
    const entry = entriesIn(dir).find((e) => e.backupId === backupId);
    if (!entry) return { ok: false, error: 'not-found' };
    let stored;
    try {
      stored = fs.readFileSync(path.join(dir, backupId));
    } catch {
      return { ok: false, error: 'unreadable' };
    }
    const bytes = openStored(entry, stored, accountId);
    return bytes ? { ok: true, bytes, entry } : { ok: false, error: 'sealed-under-another-key' };
  }

  /** Any entry with the name counts (a file, a link, anything): when in doubt the backup stays. */
  function hasMark(dir, name) {
    try {
      fs.lstatSync(path.join(dir, name));
      return true;
    } catch (err) {
      return errCode(err) !== 'ENOENT';
    }
  }

  /** Either mark keeps the folder (the damage mark alone should not occur; it still counts). */
  function hasMarkerIn(dir) {
    return hasMark(dir, WRITE_MARKER_NAME) || hasMark(dir, DAMAGE_MARKER_NAME);
  }

  /**
   * Creates the mark `name` in `dir` unless it is there: exclusively ('wx' never follows a link), fsynced, and
   * the folder fsynced, so it survives a crash. A mark this call created and could not make durable is
   * removed again (the save stops before the file is touched). Only a mark known to be absent is created;
   * anything else unknown fails (B1).
   * @param {string} dir @param {string} name
   * @returns {{ ok: true; existed: boolean } | { ok: false; error: string }}
   */
  function createMark(dir, name) {
    const markPath = path.join(dir, name);
    try {
      fs.lstatSync(markPath);
      return { ok: true, existed: true };
    } catch (err) {
      if (errCode(err) !== 'ENOENT') return { ok: false, error: `marker-write-failed: ${errCode(err)}` };
    }
    let fd = null;
    let created = false;
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      fd = fs.openSync(markPath, 'wx', 0o600);
      created = true;
      writeAllSync(fs, fd, Buffer.from(`${now()}\n`, 'utf8'));
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      fd = null;
      fsyncDir(fs, dir);
      return { ok: true, existed: false };
    } catch (err) {
      if (fd !== null) {
        try {
          fs.closeSync(fd);
        } catch {
          /* ignore */
        }
      }
      if (created) {
        try {
          fs.unlinkSync(markPath);
        } catch {
          /* it stays: it only keeps a backup longer */
        }
      }
      return { ok: false, error: `marker-write-failed: ${errCode(err)}` };
    }
  }

  /** @param {string} dir @param {string} name @returns {boolean} the mark is gone */
  function removeMark(dir, name) {
    try {
      fs.unlinkSync(path.join(dir, name));
    } catch (err) {
      if (errCode(err) !== 'ENOENT') return false;
    }
    fsyncDir(fs, dir);
    return true;
  }

  /**
   * Before the user's file is touched, after its backup was written: records on disk that a write is under
   * way (WRITE_MARKER_NAME). A marker already there (an earlier write that never verified) is left as it is
   * and reported; this write could then add damage that marker does not describe, so DAMAGE_MARKER_NAME is
   * set too (`damageExisted` says whether it was already there).
   * @param {string} accountId @param {string} realPath
   * @returns {{ ok: true; existed: boolean; damageExisted: boolean } | { ok: false; error: string }}
   */
  function beginWrite(accountId, realPath) {
    const dir = dirFor(accountId, realPath);
    if (!dir) return { ok: false, error: 'no-account' };
    const marker = createMark(dir, WRITE_MARKER_NAME);
    if (!marker.ok) return marker;
    if (!marker.existed) return { ok: true, existed: false, damageExisted: false };
    const damage = createMark(dir, DAMAGE_MARKER_NAME);
    if (!damage.ok) return damage;
    return { ok: true, existed: true, damageExisted: damage.existed };
  }

  /**
   * The save that set the marker ended with the file whole, or the user discarded the recovery: the backup
   * folder follows the normal rules again. Never deletes a backup. Refused (false) while the damage mark is
   * there: a later save may have damaged the file again and the newest copy from before must stay.
   * @param {string} accountId @param {string} realPath @returns {boolean} no marker is left
   */
  function endWrite(accountId, realPath) {
    const dir = dirFor(accountId, realPath);
    if (!dir) return false;
    if (hasMark(dir, DAMAGE_MARKER_NAME)) return false;
    return removeMark(dir, WRITE_MARKER_NAME);
  }

  /**
   * A save under an existing marker ended whole (or did not touch the file when it set the damage mark):
   * the damage mark goes, the write marker stays.
   * @param {string} accountId @param {string} realPath @returns {boolean}
   */
  function endDamage(accountId, realPath) {
    const dir = dirFor(accountId, realPath);
    return !!dir && removeMark(dir, DAMAGE_MARKER_NAME);
  }

  /** @param {string} accountId @param {string} realPath */
  function hasDamageMark(accountId, realPath) {
    const dir = dirFor(accountId, realPath);
    return !!dir && hasMark(dir, DAMAGE_MARKER_NAME);
  }

  /** @param {string} accountId @param {string} realPath */
  function hasWriteMarker(accountId, realPath) {
    const dir = dirFor(accountId, realPath);
    return !!dir && hasMarkerIn(dir);
  }

  // ---- Deletion (session scope). Nothing here follows a link or leaves the root. ----

  /**
   * The root as a real directory. A root that is missing, not a directory, or a symlink gives null, and then
   * nothing is deleted.
   * @returns {{ path: string; real: string } | null}
   */
  function rootInfo() {
    const root = deps.rootDir();
    try {
      if (!fs.lstatSync(root).isDirectory()) return null;
      return { path: root, real: fs.realpathSync(root) };
    } catch {
      return null;
    }
  }

  /**
   * `parent/name` when it is a real directory (lstat: a symlink is not one) whose resolved path is exactly
   * `parentReal/name`.
   * @param {{ path: string; real: string }} parent @param {string} name
   * @returns {{ path: string; real: string; dev: number; ino: number } | null}
   */
  function ownedDir(parent, name) {
    const p = path.join(parent.path, name);
    try {
      const st = fs.lstatSync(p);
      if (!st.isDirectory()) return null;
      const real = fs.realpathSync(p);
      if (real !== path.join(parent.real, name)) return null;
      return { path: p, real, dev: st.dev, ino: st.ino };
    } catch {
      return null;
    }
  }

  /** @param {{ path: string; dev: number; ino: number }} d */
  function stillSameDir(d) {
    try {
      const st = fs.lstatSync(d.path);
      return st.isDirectory() && st.dev === d.dev && st.ino === d.ino;
    } catch {
      return false;
    }
  }

  /** @param {string} p */
  function removeDirIfEmpty(p) {
    try {
      fs.rmdirSync(p);
    } catch {
      /* not empty, or gone */
    }
  }

  /** @typedef {{ removedFiles: number; keptDirs: number }} SweepResult */

  /**
   * One file's backup folder: kept whole when it holds a marker; otherwise its backups and backup temp files
   * (regular files only) are removed, then the folder if that left it empty.
   * @param {{ path: string; real: string }} accountDir @param {string} fileKey @param {SweepResult} acc
   */
  function clearFileDir(accountDir, fileKey, acc) {
    if (!FILE_KEY_RE.test(fileKey)) return;
    const d = ownedDir(accountDir, fileKey);
    if (!d) return;
    if (hasMarkerIn(d.path)) {
      acc.keptDirs += 1;
      return;
    }
    let names;
    try {
      names = fs.readdirSync(d.path);
    } catch {
      return;
    }
    for (const name of names) {
      if (!BACKUP_NAME_RE.test(name) && !BACKUP_TMP_RE.test(name)) continue;
      // The folder must still be the one checked above (not swapped for a link meanwhile).
      if (!stillSameDir(d)) return;
      const p = path.join(d.path, name);
      try {
        if (!fs.lstatSync(p).isFile()) continue;
        fs.unlinkSync(p);
        acc.removedFiles += 1;
      } catch {
        /* stays */
      }
    }
    removeDirIfEmpty(d.path);
  }

  /** @param {{ path: string; real: string }} root @param {string} accountId @param {string[] | null} fileKeys null: all */
  function clearAccount(root, accountId, fileKeys, acc) {
    if (typeof accountId !== 'string' || !ACCOUNT_ID_RE.test(accountId)) return;
    const a = ownedDir(root, accountId);
    if (!a) return;
    let keys = fileKeys;
    if (!keys) {
      try {
        keys = fs.readdirSync(a.path);
      } catch {
        return;
      }
    }
    for (const key of keys) clearFileDir(a, key, acc);
    removeDirIfEmpty(a.path);
  }

  /**
   * The file was closed: its backups go, unless a marker keeps them.
   * @param {string} accountId @param {string} realPath @returns {SweepResult}
   */
  function removeFileBackups(accountId, realPath) {
    const acc = { removedFiles: 0, keptDirs: 0 };
    const root = rootInfo();
    if (root && typeof realPath === 'string') clearAccount(root, accountId, [fileKeyFor(realPath)], acc);
    return acc;
  }

  /** The account signed out, or another signed in. @param {string} accountId @returns {SweepResult} */
  function sweepAccount(accountId) {
    const acc = { removedFiles: 0, keptDirs: 0 };
    const root = rootInfo();
    if (root) clearAccount(root, accountId, null, acc);
    return acc;
  }

  /**
   * Quit, and start-up (before any file opens) for what a crash or a force quit left; a session change sweeps
   * every account but the one now signed in.
   * @param {string | null} [exceptAccount] @returns {SweepResult}
   */
  function sweepAll(exceptAccount = null) {
    const acc = { removedFiles: 0, keptDirs: 0 };
    const root = rootInfo();
    if (!root) return acc;
    let names;
    try {
      names = fs.readdirSync(root.path);
    } catch {
      return acc;
    }
    for (const name of names) if (name !== exceptAccount) clearAccount(root, name, null, acc);
    return acc;
  }

  return {
    writeBackup,
    listBackups,
    readBackup,
    dirFor,
    beginWrite,
    endWrite,
    endDamage,
    hasWriteMarker,
    hasDamageMark,
    removeFileBackups,
    sweepAccount,
    sweepAll,
  };
}

/** @param {typeof import('fs')} fs @param {string} dir */
function fsyncDir(fs, dir) {
  try {
    const dfd = fs.openSync(dir, 'r');
    try {
      fs.fsyncSync(dfd);
    } finally {
      fs.closeSync(dfd);
    }
  } catch {
    // Windows cannot fsync a directory; the rename is still atomic.
  }
}

/** @param {unknown} err */
function errCode(err) {
  const code = err && typeof err === 'object' && 'code' in err ? /** @type {{ code?: unknown }} */ (err).code : null;
  return typeof code === 'string' ? code : 'error';
}

module.exports = {
  EXTERNAL_FILE_BACKUPS_DIRNAME,
  BACKUP_KEEP_COUNT,
  WRITE_MARKER_NAME,
  DAMAGE_MARKER_NAME,
  createBackupStore,
  fileKeyFor,
  fsyncDir,
  errCode,
};
