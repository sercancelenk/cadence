'use strict';

/**
 * Remembers what the account's data key can be made from again: `key-salts/<uid>.json`.
 *
 * 2026.10.82 to 2026.10.84 encrypt only the notes and tasks again when the password is changed or reset there.
 * Images, attached files and versions stay under the earlier key, and the account record forgets that key's salt and
 * its recovery envelope. With this record the earlier password, or the recovery codes of that time, still open them
 * (scripts/compat/downgrade-check.mjs does both). Those releases do not know the file and never clean it up.
 *
 * Per key it holds what accounts.json holds for the current one anyway: the salt with the scrypt settings and, when
 * recovery codes are set up, the envelope only those codes open. No password, no hash, no key in the clear. As long
 * as an entry is here the password or codes of that time also open snapshots made then, so an entry goes as soon as
 * nothing needs it: replaced codes at once, a salt replaced by a password change here when every file was carried over,
 * any other one when the earlier password or codes were given and every file they open is under the current key.
 */

const fs = require('fs');
const path = require('path');

/** What `deriveDataKey` (main.cjs) uses: Node's scrypt defaults and a 32 byte key. */
const KDF = { name: 'scrypt', N: 16384, r: 8, p: 1, keyLength: 32 };
const isSalt = (s) => typeof s === 'string' && /^[0-9a-f]{16,}$/i.test(s);

/**
 * @param {{ dir: () => string; writeFile: (file: string, bytes: Buffer) => boolean; now?: () => Date }} deps
 *   writeFile: atomic and durable.
 */
function createKeySalts({ dir, writeFile, now = () => new Date() }) {
  const fileFor = (uid) => path.join(dir(), `${uid}.json`);

  /** The file as it is, unknown fields and entries included. Throws when it is there but cannot be read just now. */
  function read(uid) {
    let text;
    try {
      text = fs.readFileSync(fileFor(uid), 'utf8');
    } catch (err) {
      if (err?.code === 'ENOENT') return { version: 1, salts: [] };
      throw err;
    }
    let record = null;
    try {
      record = JSON.parse(text);
    } catch {
      // Never write over a damaged list: it may still show a salt to someone who looks.
      fs.renameSync(fileFor(uid), `${fileFor(uid)}.unreadable-${now().getTime()}`);
      return { version: 1, salts: [] };
    }
    // Something a later version wrote. Not ours to change.
    if (!Array.isArray(record?.salts)) throw new Error('key salt record in an unknown form');
    return record;
  }

  const save = (uid, record) => writeFile(fileFor(uid), Buffer.from(JSON.stringify(record, null, 2), 'utf8'));
  const find = (record, salt) => record.salts.find((s) => s?.salt === salt);
  const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

  function attempt(what, run) {
    try {
      return run();
    } catch (err) {
      console.warn(`[cadence] could not ${what}`, err?.code || err?.message);
      return false;
    }
  }

  /**
   * Puts the current key's salt on record, with its recovery envelope as it is now (none when no codes are set up).
   * @returns {boolean} whether both are on disk, read back
   */
  function remember(uid, salt, recoveryEnvelope = null) {
    if (!isSalt(salt)) return false;
    return attempt('record the key salt', () => {
      const record = read(uid);
      const known = find(record, salt);
      if (known && same(known.recoveryEnvelope, recoveryEnvelope)) return true;
      const entry = known ?? { salt, kdf: KDF, since: now().toISOString() };
      if (recoveryEnvelope) entry.recoveryEnvelope = recoveryEnvelope;
      else delete entry.recoveryEnvelope;
      if (!known) record.salts.push(entry);
      if (!save(uid, record)) return false;
      const written = find(read(uid), salt);
      return !!written && same(written.recoveryEnvelope, recoveryEnvelope);
    });
  }

  /** Before the account record names the new salt. The old entry stays until `dropReplaced`. */
  function markReplaced(uid, oldSalt, newSalt) {
    return attempt('mark a replaced key salt', () => {
      const record = read(uid);
      const old = find(record, oldSalt);
      if (!old) return true;
      old.replacedBy = newSalt;
      return save(uid, record);
    });
  }

  const hasReplaced = (uid, currentSalt) => attempt('read the key salts', () => read(uid).salts.some((s) => s?.replacedBy === currentSalt));

  /** Once every file is under the key of `currentSalt`: drops the entries that key replaced. */
  function dropReplaced(uid, currentSalt) {
    return attempt('drop a replaced key salt', () => {
      const record = read(uid);
      if (!isSalt(currentSalt) || !find(record, currentSalt)) return false;
      const left = record.salts.filter((s) => s?.replacedBy !== currentSalt);
      return left.length === record.salts.length || save(uid, { ...record, salts: left });
    });
  }

  /** Every entry that is not the current key's and that the current key did not replace. Null when the record cannot be read. */
  function others(uid, currentSalt) {
    return attempt('read the key salts', () => read(uid).salts.filter((s) => isSalt(s?.salt) && s.salt !== currentSalt && s.replacedBy !== currentSalt)) || null;
  }

  /** The entry's key is on the list of earlier keys now (persistence/keyHistory.cjs): nobody has to be asked for it. */
  function markKeptInHistory(uid, salt) {
    return attempt('mark a key salt', () => {
      const record = read(uid);
      const entry = find(record, salt);
      if (!entry || entry.keptInHistory) return true;
      entry.keptInHistory = true;
      return save(uid, record);
    });
  }

  /** Once no file is left that an earlier key on the list opens (earlierPassword.cjs). */
  function dropKeptInHistory(uid, currentSalt) {
    return attempt('drop a key salt', () => {
      const record = read(uid);
      if (!isSalt(currentSalt) || !find(record, currentSalt)) return false;
      const left = record.salts.filter((s) => !s?.keptInHistory || s.salt === currentSalt);
      return left.length === record.salts.length || save(uid, { ...record, salts: left });
    });
  }

  return { remember, markReplaced, hasReplaced, dropReplaced, others, markKeptInHistory, dropKeptInHistory };
}

module.exports = { createKeySalts, KDF };
