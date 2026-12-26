'use strict';

/**
 * Opens what an earlier password left behind.
 *
 * Someone who goes back to 2026.10.82 to 2026.10.84 and changes or resets the password there finds the notes and
 * tasks under the new key, but images, attached files and versions still under the earlier one, with that key gone.
 * `keySalts.cjs` keeps what makes the key again from the earlier password or from the recovery codes of that time;
 * this asks for one of them and seals every such file again under the current key.
 *
 * In an order where a stop at any point loses nothing and needs no second answer from the user:
 *   1. the key goes on the list of earlier keys, sealed under the current one (persistence/keyHistory.cjs). From
 *      here on it is known for good, and snapshots of that time open again as well;
 *   2. the salt entry is marked as no longer needed for that, as long as the current key stays the current one;
 *   3. a version that is on disk but not listed (those releases start a new list) is listed again;
 *   4. each file is sealed again as a copy, the copy is opened, then it replaces the file (persistence/sidecarRekey.cjs);
 *   5. the entry goes once no file is left that an earlier key opens.
 * `status` picks up at 3 when a run was cut short. A file that opens under no key we have is never touched.
 */

const fs = require('fs');
const path = require('path');
const { isEncryptedEnvelope } = require('./persistence/dataEnvelope.cjs');
const { stageRekey, commitStaged } = require('./persistence/sidecarRekey.cjs');

/** @typedef {{ kind: 'image' | 'file' | 'version' | 'list'; path: string; codec: any; noteId?: string; id?: string }} Item */

/**
 * @param {{
 *   keyFor: (uid: string) => Buffer | null;
 *   currentSalt: (uid: string) => string | undefined;
 *   salts: ReturnType<typeof import('./keySalts.cjs').createKeySalts>;
 *   earlierKeys: (uid: string) => Buffer[];
 *   adopt: (uid: string, key: Buffer) => boolean;
 *   opensKeyHistory: (uid: string, key: Buffer) => boolean;
 *   items: (uid: string) => Item[];
 *   relist: (uid: string, noteId: string, revisionId: string) => void;
 *   deriveKey: (password: string, salt: string, kdf: any) => Buffer | null;
 *   unwrap: (envelope: any, codes: string[]) => Buffer | null;
 *   writeFile: (file: string, bytes: Buffer) => boolean;
 * }} deps
 *   adopt: puts the key on the list of earlier keys, durably, with those it can open there itself.
 *   items: every image, attached file and version file of the account.
 */
const MINUTE = 60_000;

function createEarlierPassword(deps) {
  const pause = () => new Promise((resolve) => setImmediate(resolve));

  function lockedText(item, key) {
    const text = fs.readFileSync(item.path, 'utf8');
    return isEncryptedEnvelope(text) && item.codec.open(text, key) == null ? text : null;
  }

  /** The files the current key does not open. Null when the account was changed or closed meanwhile. */
  async function findLocked(uid, key, since = 0) {
    const locked = [];
    for (const item of deps.items(uid)) {
      await pause();
      if (deps.keyFor(uid) !== key) return null;
      try {
        // A file put back from a snapshot keeps its old time of writing, but not its old time of change.
        const { ctimeMs, mtimeMs } = fs.statSync(item.path);
        if (Math.max(ctimeMs, mtimeMs) < since) continue;
        if (lockedText(item, key) != null) locked.push(item);
      } catch (err) {
        // Gone since it was listed, or busy. Counting it keeps the salt entry until a later look.
        if (err?.code !== 'ENOENT') locked.push(item);
      }
    }
    return locked;
  }

  /** Seals one file again under `key`. @returns {'done' | 'unknown' | 'failed'} */
  function reseal(uid, item, key) {
    let text;
    try {
      text = lockedText(item, key);
    } catch (err) {
      return err?.code === 'ENOENT' ? 'done' : 'failed';
    }
    if (text == null) return 'done';
    const from = deps.earlierKeys(uid).find((k) => item.codec.open(text, k) != null);
    if (!from) return 'unknown';
    try {
      // Before the file is sealed again: after a stop in between it would no longer be found as one to list.
      if (item.kind === 'version') deps.relist(uid, item.noteId, item.id);
      const staged = stageRekey([item.path], from, key, item.codec, deps.writeFile);
      if (!staged.ok || staged.staged !== 1) return 'failed';
      if (!commitStaged([item.path], key, item.codec).ok) return 'failed';
      return lockedText(item, key) == null ? 'done' : 'failed';
    } catch (err) {
      console.warn('[cadence] a file under an earlier key was left as it is', err?.code || err?.message);
      return 'failed';
    }
  }

  /** @returns {Promise<{ left: Item[]; failed: number; done: Item[] } | null>} `left`: opens under no key we have */
  async function settle(uid, key, locked) {
    const result = { left: [], failed: 0, done: [] };
    // Lists first: an unlisted version can only be put on a list that opens.
    for (const item of [...locked].sort((a, b) => (a.kind === 'list' ? 0 : 1) - (b.kind === 'list' ? 0 : 1))) {
      await pause();
      if (deps.keyFor(uid) !== key) return null;
      const outcome = reseal(uid, item, key);
      if (outcome === 'done') result.done.push(item);
      else if (outcome === 'unknown') result.left.push(item);
      else result.failed += 1;
    }
    // Only now is every file proven that a key on the list opens; the salts of those keys are of no further use.
    if (!result.failed) deps.salts.dropKept(uid, deps.currentSalt(uid));
    return result;
  }

  const count = (items) => {
    const of = (kind) => items.filter((i) => i.kind === kind).length;
    return { images: of('image'), files: of('file'), versions: of('version') };
  };
  const any = (c) => c.images + c.files + c.versions > 0;

  /** Entries whose password or codes would tell us something new. */
  const waysLeft = (uid, salt) => (deps.salts.others(uid, salt) ?? []).filter((s) => !deps.salts.isKept(s, salt));

  /**
   * What is still closed and could open with an earlier password or its codes; null when there is no such thing,
   * which for nearly everyone is known from the salt record alone.
   */
  async function look(uid) {
    const key = deps.keyFor(uid);
    const salt = deps.currentSalt(uid);
    if (!key || !salt || !deps.salts.others(uid, salt)?.length) return null;
    const startedAt = Date.now();
    const locked = await findLocked(uid, key, deps.salts.lastLook(uid, salt) - MINUTE);
    if (!locked) return null;
    const settled = await settle(uid, key, locked);
    if (!settled) return null;
    if (!settled.failed && !settled.left.length) deps.salts.saveLook(uid, salt, startedAt);
    const ways = waysLeft(uid, salt);
    const counted = count(settled.left);
    if (!ways.length || !any(counted)) return null;
    return { ...counted, codes: ways.some((s) => s.recoveryEnvelope) };
  }

  /** @param {{ password?: string; codes?: string[] }} secret */
  async function open(uid, { password, codes }) {
    const key = deps.keyFor(uid);
    const salt = deps.currentSalt(uid);
    if (!key || !salt) return { ok: false, reason: 'session' };
    const locked = await findLocked(uid, key);
    if (!locked) return { ok: false, reason: 'session' };
    // Smallest first: a key is tried on whole files.
    const probes = locked.map((item) => ({ item, size: sizeOf(item.path) })).sort((a, b) => a.size - b.size);

    let matched = false;
    for (const entry of deps.salts.others(uid, salt) ?? []) {
      const found = codes ? entry.recoveryEnvelope && deps.unwrap(entry.recoveryEnvelope, codes) : deps.deriveKey(password, entry.salt, entry.kdf);
      if (!found) continue;
      // Known already: the right answer, though there may be nothing left for it to open.
      let proven = !!codes || deps.opensKeyHistory(uid, found) || deps.earlierKeys(uid).some((k) => k.equals(found));
      for (const { item } of probes) {
        if (proven) break;
        await pause();
        if (deps.keyFor(uid) !== key) return { ok: false, reason: 'session' };
        try {
          proven = item.codec.open(fs.readFileSync(item.path, 'utf8'), found) != null;
        } catch {
          /* the next one may tell */
        }
      }
      if (!proven) continue;
      if (deps.keyFor(uid) !== key) return { ok: false, reason: 'session' };
      if (!deps.adopt(uid, found) || !deps.salts.markKept(uid, entry.salt, salt)) return { ok: false, reason: 'not-saved' };
      matched = true;
    }
    if (!matched) return { ok: false, reason: 'wrong' };

    const settled = await settle(uid, key, locked);
    if (!settled) return { ok: false, reason: 'session' };
    return { ok: true, opened: count(settled.done), left: count(settled.left), failed: settled.failed, more: waysLeft(uid, salt).length > 0 };
  }

  // One at a time: a look and an answer must not seal the same file twice.
  let queue = Promise.resolve();
  const next = (run) => {
    const result = queue.then(run);
    queue = result.catch(() => undefined);
    return result;
  };
  return { status: (uid) => next(() => look(uid)), open: (uid, secret) => next(() => open(uid, secret)) };
}

function sizeOf(file) {
  try {
    return fs.statSync(file).size;
  } catch {
    return Infinity;
  }
}

/** What a sealed file is, from its place: `attachments/<uid>/<id>.cadenc`, `note-history/<uid>/<noteId>/<name>.json`. */
function describeFile(file, { isHistory, codec, isFileAttachmentId }) {
  const name = path.basename(file);
  const id = name.replace(/\.[^.]+$/, '');
  if (!isHistory) return { kind: isFileAttachmentId(id) ? 'file' : 'image', path: file, codec };
  return { kind: name === 'index.json' ? 'list' : 'version', path: file, codec, id, noteId: path.basename(path.dirname(file)) };
}

module.exports = { createEarlierPassword, describeFile };
