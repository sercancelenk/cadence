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

  const keptUnder = (entry, salt) => Array.isArray(entry?.keptUnder) && entry.keptUnder.includes(salt);
  const addKeptUnder = (entry, salt) => {
    if (!keptUnder(entry, salt)) entry.keptUnder = [...(Array.isArray(entry.keptUnder) ? entry.keptUnder : []), salt];
  };

  /**
   * Before the account record names the new salt. Both marks name the salt they are true for: when the change fails,
   * or another release changes the password later, that salt is not the current one and the marks mean nothing.
   * `everyFile`: all of them were prepared for the new key, so the old entry goes with `dropReplaced`. Otherwise its
   * key, and those kept with it, are on the list of earlier keys sealed under the new one (`keptUnder`).
   */
  function markReplaced(uid, oldSalt, newSalt, everyFile = true) {
    return attempt('mark a replaced key salt', () => {
      const record = read(uid);
      const old = find(record, oldSalt);
      for (const entry of record.salts) if (keptUnder(entry, oldSalt)) addKeptUnder(entry, newSalt);
      if (old && everyFile) old.replacedBy = newSalt;
      else if (old) addKeptUnder(old, newSalt);
      return save(uid, record);
    });
  }

  /** The change to this salt did not happen: no file is under it. */
  function forgetUnused(uid, salt) {
    return attempt('drop an unused key salt', () => {
      const record = read(uid);
      const left = record.salts.filter((s) => s?.salt !== salt);
      return left.length === record.salts.length || save(uid, { ...record, salts: left });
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

  const isKept = (entry, currentSalt) => keptUnder(entry, currentSalt);

  /**
   * The key of `salt` was given back and is on the list of earlier keys (persistence/keyHistory.cjs), sealed under the
   * current one: nobody has to be asked for it again. The keys on its own list came along.
   */
  function markKept(uid, salt, currentSalt) {
    return attempt('mark a key salt', () => {
      const record = read(uid);
      for (const entry of record.salts) if (entry?.salt === salt || keptUnder(entry, salt)) addKeptUnder(entry, currentSalt);
      return save(uid, record);
    });
  }

  /** Once no file is left that a key on that list opens (earlierPassword.cjs). */
  function dropKept(uid, currentSalt) {
    return attempt('drop a key salt', () => {
      const record = read(uid);
      if (!isSalt(currentSalt) || !find(record, currentSalt)) return false;
      const left = record.salts.filter((s) => s?.salt === currentSalt || !keptUnder(s, currentSalt));
      return left.length === record.salts.length || save(uid, { ...record, salts: left });
    });
  }

  /** When every file was last found open under the current key, so that a later look only reads what changed since. */
  function lastLook(uid, currentSalt) {
    const look = attempt('read the key salts', () => read(uid).lastLook);
    return look && look.salt === currentSalt && look.at <= now().getTime() ? look.at : 0;
  }
  const saveLook = (uid, currentSalt, at) => attempt('save the last look', () => save(uid, { ...read(uid), lastLook: { salt: currentSalt, at } }));

  return { remember, markReplaced, forgetUnused, hasReplaced, dropReplaced, others, isKept, markKept, dropKept, lastLook, saveLook };
}

module.exports = { createKeySalts, KDF };
