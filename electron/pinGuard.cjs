'use strict';

/**
 * Decides whether this device has a PIN, and which one, without trusting the presence of a single file.
 *
 * Files:
 * - The PIN file (`auth-lock.json`, salt + hash). Every release reads it. Here it is a copy: it decides only
 *   when there is no sealed record.
 * - The plain key cache (`cadence-keycache-<uid>.bin`): the "stay signed in" key, wrapped by the OS keychain.
 *   Used while no PIN is set, in the format every release reads.
 * - The sealed record (`cadence-pinseal-<uid>.bin`): used instead of the plain cache while a PIN is set. It
 *   holds the PIN's salt + hash AND the "stay signed in" key, wrapped by the OS keychain.
 *
 * Why the two are kept together: the workspace opens without the account password only through that key. If
 * the sealed record is missing or damaged there is no key, so the app asks for the account password. If it is
 * there, it says a PIN is required, whatever happened to the PIN file.
 *
 * What it never does: read or write notes, tasks or backups. A key is only removed once its replacement was
 * written and read back.
 *
 * Limits (docs/electron-guide.md §7.2): this is a screen lock, not a defence against a program that runs as
 * the same OS user, and it cannot tell a full older copy of the data folder from the current one.
 */

const crypto = require('crypto');

const SEAL_VERSION = 1;
/** The PIN file is there but holds no usable PIN: locked, and only the account password gets past it. */
const UNREADABLE = 'unreadable';
const ASIDE = '.unreadable';

/** @typedef {{ salt: string; hash: string }} PinRecord */

/** @returns {PinRecord | null} */
function asPinRecord(value) {
  if (!value || typeof value !== 'object') return null;
  const { salt, hash } = value;
  if (typeof salt !== 'string' || !/^(?:[0-9a-f]{2})+$/i.test(salt)) return null;
  if (typeof hash !== 'string' || !/^[0-9a-f]{128}$/i.test(hash)) return null;
  return { salt, hash };
}

function samePin(a, b) {
  return !!a && !!b && a.salt === b.salt && a.hash === b.hash;
}

function keyFromHex(hex) {
  return typeof hex === 'string' && /^[0-9a-f]{64}$/i.test(hex) ? Buffer.from(hex, 'hex') : null;
}

function sameKey(a, b) {
  return !!a && !!b && a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * @param {{
 *   fs: typeof import('fs');
 *   pinFile: () => string;
 *   plainKeyFile: (uid: string) => string;
 *   sealedFile: (uid: string) => string;
 *   accounts: () => string[];
 *   opensData: (uid: string, key: Buffer) => boolean;
 *   liveKey: (uid: string) => Buffer | null;
 *   writePinFile: (record: PinRecord) => boolean;
 *   canSeal: () => boolean;
 *   seal: (text: string) => Buffer;
 *   unseal: (bytes: Buffer) => string;
 * }} deps `accounts`: every account on this device. `liveKey`: the key of an open session
 *   whose user wants to stay signed in, else null. `canSeal` is false where the OS offers no keychain; then no key is cached either.
 */
function createPinGuard(deps) {
  const { fs } = deps;
  /**
   * What this process knows, per account. Files are read when an account is first bound and never again, so
   * changing them while the app runs changes nothing.
   * @type {Map<string, PinRecord | typeof UNREADABLE | null>}
   */
  const known = new Map();
  /** @type {{ uid: string | null; pin: PinRecord | typeof UNREADABLE | null } | null} */
  let bound = null;

  // ----- files -----

  function exists(file) {
    try {
      fs.lstatSync(file);
      return true;
    } catch (err) {
      // Only "not there" counts as missing. Anything else means something is there that we cannot look at.
      return !(err && (err.code === 'ENOENT' || err.code === 'ENOTDIR'));
    }
  }

  /** @returns {{ state: 'missing' | 'unreadable' | 'ok'; pin: PinRecord | null }} */
  function readPinFile() {
    if (!exists(deps.pinFile())) return { state: 'missing', pin: null };
    try {
      const pin = asPinRecord(JSON.parse(fs.readFileSync(deps.pinFile(), 'utf8')));
      return pin ? { state: 'ok', pin } : { state: 'unreadable', pin: null };
    } catch {
      return { state: 'unreadable', pin: null };
    }
  }

  function unsealFile(file) {
    return deps.unseal(fs.readFileSync(file));
  }

  function readPlainKey(uid) {
    if (!deps.canSeal() || !exists(deps.plainKeyFile(uid))) return null;
    try {
      return keyFromHex(unsealFile(deps.plainKeyFile(uid)));
    } catch (err) {
      console.warn('[cadence] could not load the persisted data key', err);
      return null;
    }
  }

  /** @returns {{ state: 'missing' | 'unreadable' | 'ok'; pin: PinRecord | null; key: Buffer | null }} */
  function readSealed(uid) {
    if (!exists(deps.sealedFile(uid))) return { state: 'missing', pin: null, key: null };
    const unreadable = { state: 'unreadable', pin: null, key: null };
    if (!deps.canSeal()) return unreadable;
    try {
      const o = JSON.parse(unsealFile(deps.sealedFile(uid)));
      // Bound to its account, so one account's record cannot stand in for another's.
      if (!o || o.v !== SEAL_VERSION || o.uid !== uid) return unreadable;
      const pin = asPinRecord(o.pin);
      if (!pin) return unreadable;
      return { state: 'ok', pin, key: keyFromHex(o.key) };
    } catch (err) {
      console.warn('[cadence] could not open the sealed PIN record', err);
      return unreadable;
    }
  }

  /** Flushed and read back before the rename: what it replaces goes next, so it must be whole and openable. */
  function writeWrapped(file, text) {
    const tmp = `${file}.tmp`;
    try {
      const bytes = deps.seal(text);
      const fd = fs.openSync(tmp, 'w', 0o600);
      try {
        fs.writeFileSync(fd, bytes);
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      if (unsealFile(tmp) !== text) throw new Error('the written file did not read back');
      fs.renameSync(tmp, file);
      try {
        fs.chmodSync(file, 0o600);
      } catch {
        /* best effort */
      }
      return true;
    } catch (err) {
      console.warn('[cadence] could not write a keychain-wrapped file', err);
      remove(tmp);
      return false;
    }
  }

  /** @returns {boolean} true when the file is gone */
  function remove(file) {
    try {
      fs.rmSync(file, { force: true });
    } catch (err) {
      console.warn('[cadence] could not remove', file, err);
    }
    return !exists(file);
  }

  /** @returns {boolean} true when nothing is left under the old name */
  function setAside(file) {
    try {
      fs.renameSync(file, `${file}${ASIDE}`);
    } catch (err) {
      console.warn('[cadence] could not set aside', file, err);
    }
    return !exists(file);
  }

  function writeSealed(uid, pin, key) {
    if (!deps.canSeal()) return false;
    const text = JSON.stringify({ v: SEAL_VERSION, uid, pin, key: key ? key.toString('hex') : null });
    return writeWrapped(deps.sealedFile(uid), text);
  }

  function writePlainKey(uid, key) {
    return deps.canSeal() && writeWrapped(deps.plainKeyFile(uid), key.toString('hex'));
  }

  // ----- which PIN applies -----

  function setPinFor(uid, pin) {
    if (uid) known.set(uid, pin);
    bound = { uid, pin };
  }

  /**
   * An account became the current one (boot, resume, sign-in, sign-out). Only these moments may choose the
   * account; an edited session file does not (see `isBoundTo`).
   */
  function bind(uid) {
    if (bound && bound.uid === uid) return;
    if (uid && known.has(uid)) {
      bound = { uid, pin: known.get(uid) ?? null };
      return;
    }
    const sealed = uid ? readSealed(uid) : { state: 'missing', pin: null, key: null };
    const file = readPinFile();
    let pin;
    if (sealed.state === 'ok') pin = sealed.pin;
    else if (file.state === 'ok') pin = file.pin;
    // A sealed record only exists while a PIN is set, so one that cannot be opened still says "locked".
    else pin = file.state === 'unreadable' || sealed.state === 'unreadable' ? UNREADABLE : null;
    setPinFor(uid, pin);
    // First run of a build with sealed records (or the first run after an older build was used).
    if (!pin || pin === UNREADABLE) return;
    if (uid && sealed.state === 'missing') sealWith(uid, pin);
    sealOtherAccounts(uid, pin);
  }

  function isBound() {
    return bound !== null;
  }

  function isBoundTo(uid) {
    return !!bound && bound.uid === uid;
  }

  /**
   * The key to carry into the file about to be written, or null when none can be read. The one the open session
   * uses comes first: a cached copy can be stale (an older build changed the password and cached the new key) or,
   * for a moment, unreadable. Of two cached copies, the one that opens the account's data.
   * `sure` is false when two copies differ and nothing tells which one is right: then neither may be removed.
   * @returns {{ key: Buffer | null; sure: boolean }}
   */
  function keyToKeep(uid) {
    const live = deps.liveKey(uid);
    if (live) return { key: live, sure: true };
    const cached = cachedKeys(uid);
    if (cached.length < 2) return { key: cached[0] ?? null, sure: true };
    const opens = cached.find((key) => deps.opensData(uid, key));
    return { key: opens ?? cached[0], sure: !!opens };
  }

  /** Moves the "stay signed in" key (if there is one) into a sealed record with `pin`. */
  function sealWith(uid, pin) {
    const { key, sure } = keyToKeep(uid);
    if (!key && readSealed(uid).state === 'unreadable') setAside(deps.sealedFile(uid));
    if (!writeSealed(uid, pin, key)) return false;
    // Without a key the plain cache could not be opened right now, so it is left alone. A copy that could not
    // be removed goes at the next start (`settleKey`).
    if (key && sure) remove(deps.plainKeyFile(uid));
    return true;
  }

  /** The other accounts on this device. */
  function otherAccounts(uid) {
    return deps.accounts().filter((other) => other !== uid);
  }

  /** The PIN covers the device: every account without a sealed record gets one, with its cached key if it has one. */
  function sealOtherAccounts(uid, pin) {
    for (const other of otherAccounts(uid)) {
      if (readSealed(other).state === 'missing' && sealWith(other, pin)) known.set(other, pin);
    }
  }

  // ----- the lock -----

  /** @returns {{ enabled: boolean; needsAccountPassword: boolean; pinFileChanged: boolean }} */
  function status() {
    const pin = bound ? bound.pin : UNREADABLE;
    if (!pin) return { enabled: false, needsAccountPassword: false, pinFileChanged: false };
    // Signed out there is nothing to show and no password to check against: signing in asks for it.
    if (pin === UNREADABLE) return { enabled: !bound || bound.uid !== null, needsAccountPassword: true, pinFileChanged: false };
    const file = readPinFile();
    return { enabled: true, needsAccountPassword: false, pinFileChanged: !samePin(file.pin, pin) };
  }

  /** The PIN to check against, `UNREADABLE`, or null when no PIN is set. */
  function currentPin() {
    return bound ? bound.pin : UNREADABLE;
  }

  /** The right PIN was given: bring the PIN file (the copy older builds read) back in line. */
  function onPinVerified() {
    if (!bound || !bound.pin || bound.pin === UNREADABLE) return;
    if (!samePin(readPinFile().pin, bound.pin)) deps.writePinFile(bound.pin);
  }

  /** @returns {boolean} false: nothing changed, the previous PIN (or none) still applies */
  function setPin(pin) {
    if (!bound) return false;
    const { uid, pin: old } = bound;
    const before = readPinFile();
    // Where a cached key or a sealed record exists, the new PIN must reach the sealed record or not be set.
    const mustSeal = !!uid && (exists(deps.sealedFile(uid)) || exists(deps.plainKeyFile(uid)));
    const written = deps.writePinFile(pin) && samePin(readPinFile().pin, pin);
    // A seal that fails leaves the previous sealed record as it was.
    if (!written || (uid && !sealWith(uid, pin) && mustSeal)) {
      restorePinFile(before);
      return false;
    }
    setPinFor(uid, pin);
    // Same PIN on every account that had none or the one just replaced. One with a PIN of its own keeps it.
    for (const other of otherAccounts(uid)) {
      if (samePin(readSealed(other).pin, old) && sealWith(other, pin)) known.set(other, pin);
    }
    sealOtherAccounts(uid, pin);
    return true;
  }

  function restorePinFile(before) {
    if (before.state === 'ok') deps.writePinFile(before.pin);
    else clearPinFile();
  }

  /** @returns {boolean} true when no PIN file is left. One that cannot be deleted is moved aside. */
  function clearPinFile() {
    return remove(deps.pinFile()) || setAside(deps.pinFile());
  }

  /**
   * Puts the "stay signed in" key back into the plain cache every release reads, then drops the sealed record.
   * @param {boolean} passwordKnown the user just typed the account password, so a key that cannot be written
   *   costs them one sign-in; otherwise it may be their only way in, and nothing is removed.
   */
  function unseal(uid, passwordKnown) {
    const sealed = readSealed(uid);
    if (sealed.state === 'missing') return true;
    const { key, sure } = keyToKeep(uid);
    if (!sure && !passwordKnown) return false;
    if (key && writePlainKey(uid, key)) return remove(deps.sealedFile(uid));
    if (key && !passwordKnown) return false;
    return sealed.state === 'ok' && !key ? remove(deps.sealedFile(uid)) : setAside(deps.sealedFile(uid));
  }

  /**
   * The user proved they may remove the PIN. The sealed record goes first: a stop halfway leaves the PIN on.
   * With the PIN itself it goes for the device. With an account password it goes for that account only: it says
   * nothing about the others.
   * @param {{ passwordKnown?: boolean }} [proof]
   * @returns {boolean} false: the PIN is still set
   */
  function removePin({ passwordKnown = false } = {}) {
    if (!bound) return false;
    const { uid, pin: old } = bound;
    if (uid && !unseal(uid, passwordKnown)) return false;
    if (!clearPinFile()) return false;
    setPinFor(uid, null);
    if (passwordKnown || !old || old === UNREADABLE) return true;
    for (const other of otherAccounts(uid)) {
      if (samePin(readSealed(other).pin, old) && unseal(other, false)) known.set(other, null);
    }
    return true;
  }

  /**
   * The account password (or recovery codes) was just accepted for `uid`. A PIN that can be checked stays; one
   * that cannot is dropped, or the user would be asked for the same password twice.
   */
  function onAccountPasswordAccepted(uid) {
    bind(uid);
    if (!bound || bound.pin !== UNREADABLE) return;
    if (clearPinFile()) setPinFor(uid, null);
  }

  // ----- the "stay signed in" key -----

  function pinOf(uid) {
    if (known.has(uid)) return known.get(uid) ?? null;
    const sealed = readSealed(uid);
    return sealed.state === 'ok' ? sealed.pin : null;
  }

  /** Every cached key that can be read, the sealed one first. An older build may have added a plain one. */
  function cachedKeys(uid) {
    const sealed = readSealed(uid).key;
    const plain = readPlainKey(uid);
    return [sealed, plain && !sameKey(plain, sealed) ? plain : null].filter(Boolean);
  }

  /** @returns {boolean} */
  function cacheKey(uid, key) {
    const pin = pinOf(uid);
    if (pin && pin !== UNREADABLE) {
      return writeSealed(uid, pin, key) && remove(deps.plainKeyFile(uid));
    }
    if (!writePlainKey(uid, key)) return false;
    // UNREADABLE: the sealed record is what says "locked"; it stays until the password is given.
    if (pin !== UNREADABLE) remove(deps.sealedFile(uid));
    return true;
  }

  /** After a resume with `key`: leave exactly one cached copy, in the place that fits the PIN state. */
  function settleKey(uid, key) {
    const pin = pinOf(uid);
    if (pin === UNREADABLE) return;
    const wrong = pin ? deps.plainKeyFile(uid) : deps.sealedFile(uid);
    const sealed = readSealed(uid);
    const right = pin ? samePin(sealed.pin, pin) && sameKey(sealed.key, key) : sameKey(readPlainKey(uid), key);
    if (!right || exists(wrong)) cacheKey(uid, key);
  }

  /** Forget the key (sign-out, "stay signed in" off, a key that no longer fits). The PIN is kept. */
  function dropKey(uid) {
    const pin = pinOf(uid);
    remove(deps.plainKeyFile(uid));
    remove(`${deps.sealedFile(uid)}${ASIDE}`);
    if (!exists(deps.sealedFile(uid))) return;
    if (pin && pin !== UNREADABLE && writeSealed(uid, pin, null)) return;
    remove(deps.sealedFile(uid));
  }

  return {
    bind,
    isBound,
    isBoundTo,
    status,
    currentPin,
    onPinVerified,
    setPin,
    removePin,
    onAccountPasswordAccepted,
    cachedKeys,
    cacheKey,
    settleKey,
    dropKey,
  };
}

module.exports = { createPinGuard, UNREADABLE };
