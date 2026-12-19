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
 * Retention: per file and per kind (original / recovered), newest 5, none older than 30 days. Never pruned:
 * the newest one of each kind, and the oldest 'original' (the file as it was before Cadence first changed
 * it). Pruning runs only after a backup was written and verified, and only touches names this module writes.
 */

const crypto = require('crypto');
const path = require('path');

const { writeAllSync } = require('../persistence/writeAllSync.cjs');
const { encryptBuffer, decryptBuffer } = require('../persistence/dataEnvelope.cjs');
const { sha256Hex } = require('./codec.cjs');

const EXTERNAL_FILE_BACKUPS_DIRNAME = 'external-file-backups';
const BACKUP_KEEP_COUNT = 5;
const BACKUP_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

const ACCOUNT_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const BACKUP_NAME_RE = /^(\d{13,16})-(original|recovered)-([a-f0-9]{8})\.(sealed|plain)\.bak$/;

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
    const pruned = prune(dir, name);
    return { ok: true, backupId: name, sealed, pruned };
  }

  /**
   * Per kind ('original' and 'recovered' each have their own BACKUP_KEEP_COUNT slots, so many reloads from
   * disk never push out the backups of the file's own earlier versions, and the other way round): keep the
   * newest BACKUP_KEEP_COUNT and drop anything older than BACKUP_MAX_AGE_MS; the one just written
   * (`keepName`) and the newest entry of each kind always stay. The oldest 'original' stays too, outside the
   * count and the age limit: it is the file as it was before Cadence first changed it, the one copy no
   * later save can give back. Errors are swallowed: a backup that stays is never a loss.
   * @param {string} dir @param {string} keepName
   */
  function prune(dir, keepName) {
    const entries = entriesIn(dir);
    const cutoff = now() - BACKUP_MAX_AGE_MS;
    // entriesIn is newest first, so the last 'original' is the oldest one.
    const oldestOriginal = entries.filter((e) => e.kind === 'original').pop()?.backupId;
    /** @type {Record<BackupKind, number>} */
    const seen = { original: 0, recovered: 0 };
    let removed = 0;
    for (const entry of entries) {
      const index = seen[entry.kind];
      seen[entry.kind] = index + 1;
      if (index === 0 || entry.backupId === keepName || entry.backupId === oldestOriginal) continue;
      if (index < BACKUP_KEEP_COUNT && entry.createdAt >= cutoff) continue;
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

  return { writeBackup, listBackups, readBackup, dirFor };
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
  BACKUP_MAX_AGE_MS,
  createBackupStore,
  fileKeyFor,
  fsyncDir,
  errCode,
};
