'use strict';

/**
 * Reads and changes another program's settings file. Such a file is its owner's: a link, a file of someone else or
 * anything else unusual is never written, every change is backed up first, and a file that changed since it was read
 * is left alone. Callers read the file again afterwards; no result here means "it worked".
 */

const crypto = require('crypto');
const nodeFs = require('fs');
const path = require('path');

const MAX_BYTES = 4 * 1024 * 1024;
const BACKUP_MS = 7 * 24 * 60 * 60 * 1000;
const BACKUP_RE = /^[\w-]+\.\d{13}\.bak$/;

/** @typedef {{ state: 'missing' } | { state: 'refused' } | { state: 'ok'; text: string; ino: number; mode: number }} Read */

/**
 * @param {{ backupDir: string; fs?: typeof nodeFs; now?: () => number; uid?: number }} deps
 *   backupDir: a folder only the user can enter; the copies may hold other programs' keys.
 */
function createSettingsFiles({ backupDir, fs = nodeFs, now = Date.now, uid = process.getuid?.() }) {
  /** @returns {Read} */
  function read(file) {
    let stat;
    try {
      stat = fs.lstatSync(file);
    } catch (err) {
      return { state: err && err.code === 'ENOENT' ? 'missing' : 'refused' };
    }
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > MAX_BYTES || (uid !== undefined && stat.uid !== uid)) return { state: 'refused' };
    try {
      const bytes = fs.readFileSync(file);
      const text = bytes.toString('utf8');
      // Not UTF-8: writing it back would change its characters.
      return Buffer.from(text, 'utf8').equals(bytes) ? { state: 'ok', text, ino: stat.ino, mode: stat.mode & 0o777 } : { state: 'refused' };
    } catch {
      return { state: 'refused' };
    }
  }

  function unchanged(file, before) {
    const after = read(file);
    return after.state === 'ok' && after.ino === before.ino && after.text === before.text;
  }

  /** Copies older than a week go. */
  function pruneBackups() {
    try {
      for (const name of fs.readdirSync(backupDir)) {
        if (BACKUP_RE.test(name) && now() - Number(name.split('.')[1]) > BACKUP_MS) fs.rmSync(path.join(backupDir, name), { force: true });
      }
    } catch {
      /* no backup yet */
    }
  }

  function backUp(label, before) {
    fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
    fs.chmodSync(backupDir, 0o700);
    pruneBackups();
    let at = now();
    for (;;) {
      try {
        writeNew(path.join(backupDir, `${label}.${at}.bak`), before.text, 0o600);
        return;
      } catch (err) {
        if (!err || err.code !== 'EEXIST') throw err;
        at += 1;
      }
    }
  }

  function writeNew(file, text, mode) {
    const fd = fs.openSync(file, 'wx', mode);
    try {
      fs.writeFileSync(fd, text);
      fs.fsyncSync(fd);
    } catch (err) {
      fs.rmSync(file, { force: true });
      throw err;
    } finally {
      fs.closeSync(fd);
    }
  }

  /** Makes a file that is not there yet; never replaces one. */
  function create(file, text) {
    writeNew(file, text, 0o600);
  }

  /**
   * Adds text at the end. Nothing in front of it is rewritten, so whatever another program saves meanwhile stays.
   * @returns {boolean} false: the file changed since it was read and was left alone
   */
  function append(label, file, before, addition) {
    backUp(label, before);
    if (!unchanged(file, before)) return false;
    const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_APPEND | (fs.constants.O_NOFOLLOW ?? 0));
    try {
      if (fs.fstatSync(fd).ino !== before.ino) return false;
      try {
        fs.writeFileSync(fd, addition);
        fs.fsyncSync(fd);
      } catch (err) {
        // A full disk can leave part of it: take that part back, unless something else was written after it.
        const now = fs.readFileSync(file, 'utf8');
        if (now.startsWith(before.text) && addition.startsWith(now.slice(before.text.length))) {
          fs.ftruncateSync(fd, Buffer.byteLength(before.text, 'utf8'));
        }
        throw err;
      }
    } finally {
      fs.closeSync(fd);
    }
    return true;
  }

  /** Replaces the whole file at once. @returns {boolean} false: it changed since it was read and was left alone */
  function replace(label, file, before, text) {
    // Read-only on purpose, or of another group: a new file in its place would not keep that.
    if (!(before.mode & 0o200)) return false;
    backUp(label, before);
    const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${crypto.randomBytes(6).toString('hex')}.tmp`);
    try {
      writeNew(tmp, text, before.mode);
      fs.chmodSync(tmp, before.mode);
      if (!unchanged(file, before) || fs.statSync(tmp).gid !== fs.statSync(file).gid) return false;
      fs.renameSync(tmp, file);
      return true;
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }

  return { read, create, append, replace, pruneBackups };
}

module.exports = { createSettingsFiles };
