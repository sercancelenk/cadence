'use strict';

/**
 * Up to 2026.12.97 the desktop app also kept every image in the window's IndexedDB, which is not encrypted. This is
 * the main process half of removing those copies (src/lib/retirePlainImageCopies.ts drives it).
 *
 * A copy may go only when the encrypted image next to the workspace was read back from disk, opened, and holds the
 * same bytes. A missing or damaged encrypted image is written again from the copy first. Whenever that cannot be
 * shown the copy stays, and the next pass tries again. Nothing in here ever deletes an encrypted image.
 */

const { settleUnusedFiles, UNUSED_FILE_GRACE_MS } = require('./fileAttachments.cjs');

/** How long each copy that nothing uses any more has waited, beside the attachments; see `settleUnusedFiles`. */
const UNUSED_COPIES_RECORD_NAME = 'unused-browser-copies.json';
/** Images that were put back or repaired: an automatic snapshot may use one without holding it in a form that opens. */
const REPAIRED_RECORD_NAME = 'repaired-images.json';
const MAX_IMAGE_BYTES = 40 * 1024 * 1024;

/** The formats an image was ever stored in. A copy that is none of them is not trusted to repair anything. */
function isStoredImage(bytes) {
  const ascii = (from, to) => bytes.toString('latin1', from, to);
  if (bytes.length < 12) return false;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return true;
  if (ascii(1, 4) === 'PNG' && bytes[0] === 0x89) return true;
  if (ascii(0, 4) === 'GIF8') return true;
  return ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP';
}

/**
 * @param {{
 *   fs: typeof import('fs');
 *   keyFor: (uid: string) => Buffer | null;
 *   rememberSalt: (uid: string) => boolean;
 *   earlierKeysFor: (uid: string) => Buffer[];
 *   pathFor: (uid: string, id: string, sealed: boolean) => string | null;
 *   recordPathFor: (uid: string, name: string) => string;
 *   isEnvelope: (text: string) => boolean;
 *   open: (text: string, key: Buffer) => Buffer | null;
 *   seal: (bytes: Buffer, key: Buffer) => string;
 *   writeFile: (filePath: string, bytes: Buffer) => boolean;
 *   usedIds: (uid: string) => Set<string> | null;
 *   usedBySnapshots: (uid: string, ids: string[]) => Promise<Set<string>>;
 * }} deps
 *   rememberSalt: whether the salt of the current key is on record. writeFile: atomic and durable. usedIds: every id the workspace on disk and its versions use; null when that
 *   cannot be said for sure. usedBySnapshots: which of these the automatic snapshots mention; slow, so only asked
 *   about ids that would otherwise go.
 */
function createPlainImageCopies(deps) {
  const { fs } = deps;

  /** Repaired images the clean-up must leave alone until no snapshot needs them. Throws when that cannot be read just now. */
  function repairedIds(uid) {
    const text = readText(deps.recordPathFor(uid, REPAIRED_RECORD_NAME));
    try {
      const ids = JSON.parse(text ?? '[]');
      return new Set(Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : []);
    } catch {
      return new Set();
    }
  }

  function saveRepairedIds(uid, ids) {
    const file = deps.recordPathFor(uid, REPAIRED_RECORD_NAME);
    if (ids.size) return deps.writeFile(file, Buffer.from(JSON.stringify([...ids]), 'utf8'));
    fs.rmSync(file, { force: true });
    return true;
  }

  function readText(file) {
    try {
      return fs.readFileSync(file, 'utf8');
    } catch (err) {
      if (err?.code === 'ENOENT') return null;
      throw err;
    }
  }

  /**
   * Sorts the copies the window holds: `check` go one by one through `settle`, `expired` may be removed now, and the
   * rest wait. A copy with no encrypted image that nothing uses is what a deleted image left behind. It is not
   * written back (it would reappear in backups); it waits as long as any unused attachment.
   */
  async function sort(uid, ids, now) {
    if (!deps.keyFor(uid)) return { ok: false, reason: 'no-key' };
    // Without it a password change in 2026.10.82 to 84 would leave the images unopenable for good (keySalts.cjs).
    if (!deps.rememberSalt(uid)) return { ok: false, reason: 'no-salt-record' };
    const used = deps.usedIds(uid);
    const check = [];
    const unused = [];
    for (const id of ids) {
      if (fs.existsSync(deps.pathFor(uid, id, true)) || fs.existsSync(deps.pathFor(uid, id, false)) || used?.has(id)) check.push(id);
      else unused.push(id);
    }
    if (!used) return { ok: true, check, expired: [] };

    const repaired = repairedIds(uid);
    const doneWith = [...repaired].filter((id) => !used.has(id));
    if (doneWith.length) {
      const inSnapshots = await deps.usedBySnapshots(uid, doneWith);
      // Read again: `settle` may have added one while the snapshots were read.
      const left = repairedIds(uid);
      for (const id of doneWith) if (!inSnapshots.has(id)) left.delete(id);
      if (left.size !== repaired.size) saveRepairedIds(uid, left);
    }

    const recordPath = deps.recordPathFor(uid, UNUSED_COPIES_RECORD_NAME);
    let record = null;
    try {
      record = JSON.parse(readText(recordPath) ?? 'null');
    } catch {
      /* damaged: every wait starts over */
    }
    const settled = settleUnusedFiles({ unusedIds: unused, record, now });
    const { next } = settled;
    // Restoring a snapshot brings the note back, but not an image the snapshot could not hold.
    const inSnapshots = settled.expired.length ? await deps.usedBySnapshots(uid, settled.expired) : new Set();
    const expired = settled.expired.filter((id) => !inSnapshots.has(id));
    for (const id of inSnapshots) next.unused[id] = UNUSED_FILE_GRACE_MS;
    if (Object.keys(next.unused).length) {
      if (!deps.writeFile(recordPath, Buffer.from(JSON.stringify(next), 'utf8'))) return { ok: true, check, expired: [] };
    } else {
      fs.rmSync(recordPath, { force: true });
    }
    return { ok: true, check, expired };
  }

  /** @returns {{ removable: boolean; reason: string }} `removable` only after the encrypted image was read back. */
  function settle(uid, id, bytes) {
    const key = deps.keyFor(uid);
    const sealedPath = deps.pathFor(uid, id, true);
    const plainPath = deps.pathFor(uid, id, false);
    const keep = (reason) => ({ removable: false, reason });
    if (!key || !sealedPath || !plainPath) return keep('no-key');
    if (!deps.rememberSalt(uid)) return keep('no-salt-record');
    if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) return keep('unusable-copy');

    const onDisk = () => {
      const text = readText(sealedPath);
      return text != null && deps.isEnvelope(text) ? deps.open(text, key) : null;
    };
    const proven = (reason) => {
      if (!onDisk()?.equals(bytes)) return keep('not-verified');
      // An image from before encryption, now next to its encrypted twin.
      const text = fs.existsSync(plainPath) ? fs.readFileSync(plainPath) : null;
      if (text?.equals(bytes)) fs.rmSync(plainPath, { force: true });
      return { removable: true, reason };
    };
    const write = () => {
      const repaired = repairedIds(uid);
      if (!repaired.has(id) && !saveRepairedIds(uid, repaired.add(id))) return false;
      return deps.writeFile(sealedPath, Buffer.from(deps.seal(bytes, key), 'utf8'));
    };

    const sealedText = readText(sealedPath);
    if (sealedText != null) {
      const now = deps.isEnvelope(sealedText) ? deps.open(sealedText, key) : null;
      if (now) return now.equals(bytes) ? proven('same') : keep('different');
      if (deps.isEnvelope(sealedText)) {
        for (const earlier of deps.earlierKeysFor(uid)) {
          const old = deps.open(sealedText, earlier);
          if (!old) continue;
          if (!old.equals(bytes)) return keep('different');
          return write() ? proven('resealed') : keep('write-failed');
        }
      }
      // It opens under no key we hold. A copy of it is set aside and never deleted; the file itself is replaced in one
      // step or not at all.
      if (!isStoredImage(bytes)) return keep('unusable-copy');
      const aside = `${sealedPath}.unreadable`;
      const asideText = readText(aside);
      if (asideText == null) fs.copyFileSync(sealedPath, aside, fs.constants.COPYFILE_EXCL);
      // From an earlier try that got no further. Two different damaged files are more than we should touch.
      else if (asideText !== sealedText) return keep('set-aside-before');
      return write() ? proven('repaired') : keep('write-failed');
    }

    if (fs.existsSync(plainPath)) {
      const raw = fs.readFileSync(plainPath);
      if (!raw.equals(bytes)) return keep('different');
    } else if (!isStoredImage(bytes)) {
      return keep('unusable-copy');
    }
    return write() ? proven('restored') : keep('write-failed');
  }

  return { sort, settle, repairedIds };
}

module.exports = { createPlainImageCopies, isStoredImage, UNUSED_COPIES_RECORD_NAME };
