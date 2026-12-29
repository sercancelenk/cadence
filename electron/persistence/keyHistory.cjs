/**
 * The data keys an account used before its password last changed.
 *
 * Snapshots under `backups/` keep the bytes they had, so one taken before a password change is
 * sealed under the key of that time. Without that key, restoring it fails with "cannot be
 * decrypted". The earlier keys are kept here, sealed under the current key, so a restore can
 * open an older snapshot and re-seal what it brings under the current key. Nothing else reads
 * this file, and an older build simply ignores it.
 *
 * A password change is not atomic (workspace, account record, this file), so the file is changed
 * in two steps, like the sidecar re-key:
 *   1. `stagePreviousKey`  writes `<file>.next` (before the account record is saved);
 *   2. the caller saves the account record;
 *   3. `commitPreviousKey` swaps it in, or `discardPreviousKey` if step 2 failed.
 * A stop between 2 and 3 loses nothing: `readPreviousKeys` also reads `.next`, and
 * `finalizePreviousKeys` (run at sign-in) completes the swap. A `.next` sealed under a key that never
 * became current opens under nothing and is ignored.
 *
 * A live file that cannot be opened is set aside as `<file>.unreadable`, never deleted, so a damaged
 * file cannot stop the key just replaced from being recorded.
 */

const fs = require('fs');
const path = require('path');
const { encryptPayload, decryptPayload } = require('./dataEnvelope.cjs');
const { readTextIfPresent } = require('./readIfPresent.cjs');

const MAX_PREVIOUS_KEYS = 20;
const NEXT = '.next';

/** The keys in a list, or null when there is none or `key` does not open it. Throws when it cannot be read just now. */
function openList(file, key) {
  const text = readTextIfPresent(file);
  if (text === null) return null;
  const plain = decryptPayload(text, key);
  if (plain == null) return null;
  try {
    const parsed = JSON.parse(plain);
    if (!parsed || !Array.isArray(parsed.keys)) return null;
    return parsed.keys.filter((x) => typeof x === 'string' && /^[0-9a-f]{64}$/i.test(x));
  } catch {
    return null;
  }
}

/** For looking only: a list that cannot be read opens nothing right now. */
function tryOpenList(file, key) {
  try {
    return openList(file, key);
  } catch {
    return null;
  }
}

function mergedKeys(file, current, open) {
  const merged = [];
  for (const source of [file, `${file}${NEXT}`]) {
    for (const hex of open(source, current) || []) if (!merged.includes(hex)) merged.push(hex);
  }
  return merged;
}

/** The earlier keys, newest first, from the file and from a change that was cut short. */
function readPreviousKeys(file, current) {
  return mergedKeys(file, current, tryOpenList).map((hex) => Buffer.from(hex, 'hex'));
}

function atomicWrite(target, text) {
  const tmp = `${target}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    // Flushed before the rename: after a power cut the list must be whole or absent, never empty. It is the only
    // way into snapshots made under earlier passwords.
    const fd = fs.openSync(tmp, 'w');
    try {
      fs.writeFileSync(fd, text);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, target);
    return { ok: true };
  } catch (err) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      /* nothing to clean */
    }
    return { ok: false, error: String(err && err.message ? err.message : err) };
  }
}

/** Keeps a copy of a list that does not open. An earlier copy is never replaced: `adoptPreviousKey` may still open it. */
function setAside(file, source) {
  const target = `${file}.unreadable`;
  fs.copyFileSync(source, fs.existsSync(target) ? `${target}-${Date.now()}-${process.hrtime.bigint()}` : target, fs.constants.COPYFILE_EXCL);
}

/**
 * Step 1. `previous` is the key the file was last sealed under; `current` is the key it will be sealed under.
 * @returns {{ ok: boolean, setAsideUnreadable?: boolean, error?: string }}
 */
function stagePreviousKey(file, previous, current) {
  const next = `${file}${NEXT}`;
  let existing = [];
  let fromNext = null;
  let setAsideUnreadable = false;
  try {
    // A change that was never swapped in leaves its list in `.next`, sealed under the key that is `previous` now.
    fromNext = openList(next, previous) || openList(next, current);
    const opened = openList(file, previous) || openList(file, current);
    if (opened) {
      existing = opened;
    } else if (!fromNext && readTextIfPresent(file) !== null) {
      setAside(file, file);
      setAsideUnreadable = true;
    }
  } catch (err) {
    // A list that cannot be read just now must not be replaced by one without its keys.
    return { ok: false, error: String(err && err.message ? err.message : err) };
  }
  for (const hex of fromNext || []) if (!existing.includes(hex)) existing.push(hex);
  const hex = previous.toString('hex');
  const keys = [hex, ...existing.filter((x) => x !== hex)].slice(0, MAX_PREVIOUS_KEYS);
  const written = atomicWrite(next, encryptPayload(JSON.stringify({ version: 1, keys }), current));
  return written.ok ? { ok: true, setAsideUnreadable } : written;
}

/**
 * Puts `found`, an earlier key the user just gave back (earlierPassword.cjs), on the list, with the keys that lists
 * sealed under it hold: an older release changed the password without touching this file. The list stays sealed
 * under `current`. One that opens under neither key is set aside first.
 * @returns {boolean} whether the key is on the list on disk
 */
function adoptPreviousKey(file, found, current) {
  const hex = found.toString('hex');
  const next = `${file}${NEXT}`;
  const onList = () => readPreviousKeys(file, current).some((k) => k.equals(found));
  if (onList()) return true;
  try {
    const known = mergedKeys(file, current, openList);
    const dir = path.dirname(file);
    const asides = fs.readdirSync(dir).filter((n) => n.startsWith(`${path.basename(file)}.unreadable`)).map((n) => path.join(dir, n));
    const under = [file, next, ...asides].flatMap((source) => openList(source, found) || []);
    for (const source of [file, next]) if (readTextIfPresent(source) !== null && !openList(source, current) && !openList(source, found)) setAside(file, source);
    const keys = [...new Set([...known, hex, ...under])].slice(0, MAX_PREVIOUS_KEYS);
    if (!keys.includes(hex)) keys[keys.length - 1] = hex;
    // The same two steps as for a password change: a list left in `.next` would otherwise replace this one later.
    if (!atomicWrite(next, encryptPayload(JSON.stringify({ version: 1, keys }), current)).ok) return false;
    commitPreviousKey(file);
    return onList();
  } catch {
    return false;
  }
}

const opensList = (file, key) => tryOpenList(file, key) != null;

/** Step 3: the account record is saved, so the staged list becomes the file. */
function commitPreviousKey(file) {
  const next = `${file}${NEXT}`;
  if (!fs.existsSync(next)) return;
  try {
    fs.renameSync(next, file);
  } catch {
    /* still readable as `.next`; finished at the next sign-in */
  }
}

function discardPreviousKey(file) {
  try {
    fs.rmSync(`${file}${NEXT}`, { force: true });
  } catch {
    /* a leftover is ignored: it opens under no current key */
  }
}

/** Finish a swap that was cut short, using the key the user just signed in with. */
function finalizePreviousKeys(file, current) {
  const next = `${file}${NEXT}`;
  if (openList(next, current)) commitPreviousKey(file);
  else if (openList(file, current)) discardPreviousKey(file);
}

module.exports = {
  MAX_PREVIOUS_KEYS,
  readPreviousKeys,
  adoptPreviousKey,
  opensList,
  stagePreviousKey,
  commitPreviousKey,
  discardPreviousKey,
  finalizePreviousKeys,
};
