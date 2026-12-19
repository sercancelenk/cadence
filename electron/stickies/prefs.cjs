'use strict';

const path = require('path');

const {
  DEFAULT_STICKY_COLOR,
  MIN_STICKY_WIDTH,
  MIN_STICKY_HEIGHT,
  isStickyColor,
  isValidNoteId,
} = require('./validation.cjs');

/**
 * Sticky note placement, stored in `stickies.json` under userData (decision Y6: this Mac only). Settings only:
 * which notes are pinned, where, how big, which colour, kept on top, and whether stickies are shown. No note
 * content and no workspace data. Nothing here changes the notes model.
 *
 * Each entry records the account that pinned it (`accountId`), so one account never sees, or unpins, another
 * account's stickies on a shared Mac.
 *
 * Expand-only: keys this build does not know survive a save (top level and inside each entry), entries this
 * build cannot read are kept as they are, and a missing key takes its default. Written with tmp + rename.
 */

const STICKIES_FILENAME = 'stickies.json';
const STICKIES_PREFS_VERSION = 1;
const MAX_COORDINATE = 100_000;
const MAX_SIZE = 10_000;
const ACCOUNT_ID_MAX_LENGTH = 200;

/**
 * @typedef {{ x: number; y: number; w: number; h: number; displayId: number | null; color: string; onTop: boolean; accountId: string }} StickyEntry
 * @typedef {{ visible: boolean; entries: Record<string, StickyEntry> }} StickyPrefs
 *   `entries` is a null-prototype map keyed by note id, in pin order.
 */

/** @returns {Record<string, StickyEntry>} */
function emptyEntries() {
  return /** @type {Record<string, StickyEntry>} */ (Object.create(null));
}

/** @param {unknown} v @param {number} min @param {number} max */
function finiteIn(v, min, max) {
  return typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
}

/**
 * @param {unknown} raw
 * @returns {StickyEntry | null}
 */
function normalizeEntry(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = /** @type {Record<string, unknown>} */ (raw);
  if (typeof o.accountId !== 'string' || !o.accountId || o.accountId.length > ACCOUNT_ID_MAX_LENGTH) return null;
  if (!finiteIn(o.x, -MAX_COORDINATE, MAX_COORDINATE) || !finiteIn(o.y, -MAX_COORDINATE, MAX_COORDINATE)) return null;
  if (!finiteIn(o.w, 1, MAX_SIZE) || !finiteIn(o.h, 1, MAX_SIZE)) return null;
  return {
    x: Math.round(/** @type {number} */ (o.x)),
    y: Math.round(/** @type {number} */ (o.y)),
    w: Math.max(MIN_STICKY_WIDTH, Math.round(/** @type {number} */ (o.w))),
    h: Math.max(MIN_STICKY_HEIGHT, Math.round(/** @type {number} */ (o.h))),
    displayId: typeof o.displayId === 'number' && Number.isFinite(o.displayId) ? o.displayId : null,
    color: isStickyColor(o.color) ? /** @type {string} */ (o.color) : DEFAULT_STICKY_COLOR,
    onTop: o.onTop === true,
    accountId: o.accountId,
  };
}

/**
 * @param {unknown} raw the file's parsed object
 * @returns {StickyPrefs}
 */
function normalizeStickyPrefs(raw) {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? /** @type {Record<string, unknown>} */ (raw) : {};
  const entries = emptyEntries();
  const stickies = o.stickies && typeof o.stickies === 'object' && !Array.isArray(o.stickies) ? o.stickies : null;
  if (stickies) {
    for (const noteId of Object.keys(stickies)) {
      if (!isValidNoteId(noteId)) continue;
      const entry = normalizeEntry(/** @type {Record<string, unknown>} */ (stickies)[noteId]);
      if (entry) entries[noteId] = entry;
    }
  }
  return { visible: o.visible !== false, entries };
}

/**
 * Tolerant read: a missing, unreadable or malformed file gives the defaults (nothing pinned, shown).
 * @param {typeof import('fs')} fsImpl
 * @param {string} filePath
 * @returns {{ prefs: StickyPrefs; raw: Record<string, unknown> }}
 */
function loadStickyPrefs(fsImpl, filePath) {
  /** @type {Record<string, unknown>} */
  let raw = {};
  try {
    const parsed = JSON.parse(fsImpl.readFileSync(filePath, 'utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) raw = parsed;
  } catch {
    raw = {};
  }
  return { prefs: normalizeStickyPrefs(raw), raw };
}

/**
 * Writes the last read object with this build's values laid over it. Entries this build could not read stay
 * as they were; an entry this build removed (unpinned) goes.
 * @param {typeof import('fs')} fsImpl
 * @param {string} filePath
 * @param {Record<string, unknown>} raw
 * @param {StickyPrefs} prefs
 * @returns {{ ok: true; raw: Record<string, unknown> } | { ok: false; error: string }}
 */
function saveStickyPrefs(fsImpl, filePath, raw, prefs) {
  const rawStickies =
    raw.stickies && typeof raw.stickies === 'object' && !Array.isArray(raw.stickies)
      ? /** @type {Record<string, unknown>} */ (raw.stickies)
      : {};
  /** @type {Record<string, unknown>} */
  const stickies = Object.create(null);
  const known = normalizeStickyPrefs(raw).entries;
  // Entries this build cannot read (a newer build's, or damaged): kept unchanged.
  for (const noteId of Object.keys(rawStickies)) {
    if (known[noteId] || prefs.entries[noteId]) continue;
    stickies[noteId] = rawStickies[noteId];
  }
  for (const noteId of Object.keys(prefs.entries)) {
    const before = rawStickies[noteId];
    const extra = before && typeof before === 'object' && !Array.isArray(before) ? before : {};
    stickies[noteId] = { ...extra, ...prefs.entries[noteId] };
  }
  const version =
    typeof raw.version === 'number' && Number.isInteger(raw.version) && raw.version > STICKIES_PREFS_VERSION
      ? raw.version
      : STICKIES_PREFS_VERSION;
  const merged = { ...raw, version, visible: prefs.visible, stickies };
  const tmp = `${filePath}.tmp`;
  try {
    fsImpl.mkdirSync(path.dirname(filePath), { recursive: true });
    fsImpl.writeFileSync(tmp, `${JSON.stringify(merged, null, 2)}\n`, 'utf8');
    fsImpl.renameSync(tmp, filePath);
    return { ok: true, raw: merged };
  } catch (err) {
    try {
      fsImpl.rmSync(tmp, { force: true });
    } catch {
      /* the tmp file may not exist */
    }
    return { ok: false, error: String(err) };
  }
}

module.exports = {
  STICKIES_FILENAME,
  STICKIES_PREFS_VERSION,
  emptyEntries,
  normalizeEntry,
  normalizeStickyPrefs,
  loadStickyPrefs,
  saveStickyPrefs,
};
