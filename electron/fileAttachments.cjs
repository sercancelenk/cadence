'use strict';

/**
 * Files attached to notes (PDF, Word, ZIP, ...), next to the images that were always there.
 *
 * A file is stored exactly like an image: the same `attachments/<userId>/` folder, the same encryption, the same
 * snapshots, exports and password change. In the note it is an `image` node, because that is the only element every
 * supported release keeps and counts as "in use" (docs/COMPATIBILITY.md). What makes it a file is its id, which ends
 * in `-file-<random>`; its name is the node's `alt`.
 *
 * This module holds what images do not need: limits, safe names, which files may be opened directly, the readable
 * copy an opened file needs, and the waiting time before an unused file is deleted. No Electron in here.
 */

const crypto = require('crypto');
const path = require('path');
const { t } = require('./i18n/index.cjs');

/** Mirrored in src/lib/richTextFileAttachment.ts; `fileAttachments.test.ts` keeps the two equal. */
const FILE_MAX_BYTES = 25 * 1024 * 1024;
const FILES_TOTAL_MAX_BYTES = 500 * 1024 * 1024;
const FILE_ID_RE = /-file-[a-z0-9]{8,24}$/;

/** A file no note, task or version uses is kept this long, so an undo or a mistaken delete can bring it back. */
const DAY_MS = 24 * 60 * 60 * 1000;
const UNUSED_FILE_GRACE_MS = 7 * DAY_MS;
/** How often the record is brought up to date when nothing else changed (the clean-up runs after every save). */
const UNUSED_RECORD_STEP_MS = 60 * 60 * 1000;
const UNUSED_RECORD_NAME = 'unused-files.json';

/**
 * Documents and media that open in a viewer. Everything else (programs, scripts, web pages, archives, Office files
 * that can hold macros) is only saved as a copy: a file may come from someone else.
 */
const OPENABLE_EXTENSIONS = new Set([
  'pdf', 'txt', 'md', 'csv', 'tsv', 'log', 'rtf',
  'docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'pages', 'numbers', 'key',
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'tif', 'tiff', 'bmp',
  'mp3', 'm4a', 'wav', 'aac', 'flac', 'mp4', 'm4v', 'mov', 'webm',
]);

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;
const MAX_NAME = 120;
const MAX_NAME_BYTES = 200;

function isFileAttachmentId(id) {
  return typeof id === 'string' && FILE_ID_RE.test(id);
}

/** A name that is safe to create on disk and cannot disguise its extension (no path, control or direction characters). */
function safeFileName(name) {
  const cleaned = String(name ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, '')
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/^[\s.]+/, '')
    .replace(/[\s.]+$/, '');
  if (!cleaned) return 'file';
  const ext = path.extname(cleaned).slice(0, 20);
  // By code point, so a character is never cut in half; the byte limit is what file systems count.
  const letters = Array.from(cleaned.slice(0, cleaned.length - path.extname(cleaned).length)).slice(0, MAX_NAME - ext.length);
  while (Buffer.byteLength(letters.join('') + ext) > MAX_NAME_BYTES) letters.pop();
  const stem = letters.join('');
  // Windows looks at the part before the FIRST dot ("con.tar.gz").
  return `${WINDOWS_RESERVED.test((stem || cleaned).split('.')[0].trim()) ? '_' : ''}${stem}${ext}`;
}

function isOpenable(name) {
  return OPENABLE_EXTENSIONS.has(path.extname(safeFileName(name)).slice(1).toLowerCase());
}

/**
 * Which unused files may go now, and the record to keep: `at` is the previous pass, `unused` how long each file has
 * been unused so far. Time is added up pass by pass, at most a day at a time, so a wrong or corrected clock, or weeks
 * with the app closed, never makes a file due at once. A file that is used again leaves the record, so its time
 * starts over; so does everything when the record cannot be read. Waiting longer never loses a file.
 *
 * @param {{ unusedIds: string[]; record: unknown; now: number }} input
 */
function settleUnusedFiles({ unusedIds, record, now }) {
  const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const seen = isObject(record) && isObject(record.unused) ? record.unused : {};
  const since = isObject(record) && Number.isFinite(record.at) ? now - record.at : 0;
  const passed = Math.min(Math.max(since, 0), DAY_MS);
  const expired = [];
  const unused = {};
  for (const id of unusedIds) {
    const known = Object.prototype.hasOwnProperty.call(seen, id) && Number.isFinite(seen[id]) && seen[id] >= 0;
    const waited = known ? seen[id] + passed : 0;
    if (waited >= UNUSED_FILE_GRACE_MS) expired.push(id);
    else unused[id] = waited;
  }
  const sameFiles = Object.keys(unused).sort().join() === Object.keys(seen).sort().join();
  return { expired, next: { at: now, unused }, changed: !sameFiles || since < 0 || since >= UNUSED_RECORD_STEP_MS };
}

/** Our own sealed format: inside an attachment it could not be told apart from the seal around it. */
function mayBeSealed(bytes) {
  let i = 0;
  while (i < bytes.length && (bytes[i] === 0x20 || (bytes[i] >= 0x09 && bytes[i] <= 0x0d))) i += 1;
  return bytes[i] === 0x7b;
}

/**
 * @param {{ fs: typeof import('fs'); platform: string; execFile: Function; openedDir: () => string;
 *           writeAllSync: (fs: any, fd: number, buffer: Buffer) => void }} deps
 */
function createFileCopies({ fs, platform, execFile, openedDir, writeAllSync }) {
  /** Marks a copy as "came from elsewhere", so macOS and Windows warn before running anything in it. Best effort. */
  function markUntrusted(filePath) {
    return new Promise((resolve) => {
      try {
        if (platform === 'win32') {
          fs.writeFileSync(`${filePath}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=3\r\n');
          resolve();
        } else if (platform === 'darwin') {
          const value = `0083;${Math.floor(Date.now() / 1000).toString(16)};Cadence;`;
          execFile('/usr/bin/xattr', ['-w', 'com.apple.quarantine', value, filePath], { timeout: 5000 }, () => resolve());
        } else {
          resolve();
        }
      } catch {
        resolve();
      }
    });
  }

  /** Writes next to the target under a name nobody uses, then renames: a failed write never damages an existing file. */
  async function saveTo(target, bytes) {
    const tmp = path.join(path.dirname(target), `.cadence-${crypto.randomUUID()}.tmp`);
    try {
      const fd = fs.openSync(tmp, 'wx');
      try {
        writeAllSync(fs, fd, bytes);
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      await markUntrusted(tmp);
      fs.renameSync(tmp, target);
      // The Windows mark is a stream of the file and moves with it; so does the macOS attribute.
      return { ok: true };
    } catch (err) {
      try {
        fs.rmSync(tmp, { force: true });
      } catch {
        /* nothing was created */
      }
      return { ok: false, error: t('The file could not be saved: {reason}', { reason: err?.code || err?.message || err }) };
    }
  }

  /**
   * A readable copy for the program that shows the file. It is read-only, because changes made there would never
   * reach the note. `clearOpened` removes it when Cadence locks or the user signs out, at quit and at the next start.
   */
  async function makeOpenedCopy(name, bytes) {
    const dir = path.join(openedDir(), crypto.randomUUID());
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const target = path.join(dir, safeFileName(name));
    fs.writeFileSync(target, bytes, { flag: 'wx', mode: 0o600 });
    await markUntrusted(target);
    fs.chmodSync(target, 0o400);
    return target;
  }

  function clearOpened() {
    const root = openedDir();
    try {
      // Only a real folder of ours; a link would point the delete somewhere else.
      if (!fs.lstatSync(root).isDirectory()) return;
    } catch {
      return;
    }
    let names = [];
    try {
      names = fs.readdirSync(root);
    } catch {
      return;
    }
    for (const name of names) {
      const dir = path.join(root, name);
      try {
        // Windows refuses to delete a read-only file.
        for (const f of fs.lstatSync(dir).isDirectory() ? fs.readdirSync(dir) : []) {
          if (fs.lstatSync(path.join(dir, f)).isFile()) fs.chmodSync(path.join(dir, f), 0o600);
        }
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        /* still open in another program (Windows): the next start tries again */
      }
    }
  }

  return { saveTo, makeOpenedCopy, clearOpened };
}

module.exports = {
  FILE_MAX_BYTES,
  FILES_TOTAL_MAX_BYTES,
  UNUSED_FILE_GRACE_MS,
  UNUSED_RECORD_NAME,
  isFileAttachmentId,
  safeFileName,
  isOpenable,
  settleUnusedFiles,
  mayBeSealed,
  createFileCopies,
};
