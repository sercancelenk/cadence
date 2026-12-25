'use strict';

/**
 * Remembers which salt the account's data key was derived with: `key-salts/<uid>.json`.
 *
 * 2026.10.82 to 2026.10.84 encrypt only the notes and tasks again when the password is changed there. Images,
 * attached files and versions stay under the earlier password, and the account record forgets its salt. With this
 * record the earlier password still opens them (`openWithEarlierPassword` in scripts/compat/downgrade-check.mjs does it). Those releases do
 * not know the file and never clean it up.
 *
 * It holds salts and the scrypt settings only: no key, no password, no hash. The current salt is in accounts.json
 * anyway. A password change made here carries every file along, so the replaced salt is dropped once that finished:
 * an earlier password must not stay useful for longer than something still needs it.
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

  /** Every salt on record, oldest first. Throws when the file is there but cannot be read just now. */
  function read(uid) {
    let text;
    try {
      text = fs.readFileSync(fileFor(uid), 'utf8');
    } catch (err) {
      if (err?.code === 'ENOENT') return { salts: [], damaged: false };
      throw err;
    }
    try {
      const { salts } = JSON.parse(text);
      if (Array.isArray(salts)) return { salts: salts.filter((s) => s && isSalt(s.salt)), damaged: false };
    } catch {
      /* damaged */
    }
    return { salts: [], damaged: true };
  }

  const list = (uid) => read(uid).salts;

  function save(uid, salts) {
    return writeFile(fileFor(uid), Buffer.from(JSON.stringify({ version: 1, salts }, null, 2), 'utf8'));
  }

  /** @returns {boolean} whether the salt is on disk, read back */
  function remember(uid, salt) {
    if (!isSalt(salt)) return false;
    try {
      const { salts, damaged } = read(uid);
      if (salts.some((s) => s.salt === salt)) return true;
      // Never write over a damaged list: it may still show a salt to someone who looks.
      if (damaged) fs.renameSync(fileFor(uid), `${fileFor(uid)}.unreadable-${now().getTime()}`);
      if (!save(uid, [...salts, { salt, kdf: KDF, since: now().toISOString() }])) return false;
      return list(uid).some((s) => s.salt === salt);
    } catch (err) {
      console.warn('[cadence] could not record the key salt', err?.code || err?.message);
      return false;
    }
  }

  /** After every file under that salt's key was carried to the next one. */
  function forget(uid, salt) {
    try {
      const salts = list(uid);
      const left = salts.filter((s) => s.salt !== salt);
      if (left.length !== salts.length && left.length > 0) save(uid, left);
    } catch (err) {
      console.warn('[cadence] could not drop a replaced key salt', err?.code || err?.message);
    }
  }

  return { list, remember, forget };
}

module.exports = { createKeySalts, KDF };
