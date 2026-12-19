'use strict';

const path = require('path');

/**
 * Shortcut overrides, stored in `shortcuts.json` under userData:
 *   { version: 1, overrides: { [id]: { accelerator?: string, enabled?: boolean } }, ...unknown keys kept }
 *
 * Machine-level settings, not workspace data: no notes or todos, no DATA_VERSION change. Main reads it before
 * unlock because global shortcuts are registered at start.
 *
 * Expand-only and tolerant: a missing, unreadable or malformed file reads as "no overrides" and is never
 * deleted or rewritten by a read. A save keeps every top-level key and every override entry this build does
 * not know (ids from a newer build, extra fields inside an entry), except the unsafe ids `__proto__`,
 * `constructor` and `prototype`, which are never read or written. tmp + rename, so a crash mid-write leaves
 * the old file whole.
 */

const SHORTCUTS_FILENAME = 'shortcuts.json';
const SHORTCUTS_FILE_VERSION = 1;

/**
 * @typedef {{ accelerator?: string; enabled?: boolean }} ShortcutOverride
 * @typedef {Record<string, ShortcutOverride>} ShortcutOverrides
 */

/**
 * Keys never used as an override id. A file could hold them (JSON.parse makes `"__proto__"` an own key);
 * assigning one to a plain object would change its prototype. They are skipped on read and not written back.
 */
const UNSAFE_KEYS = Object.freeze(['__proto__', 'constructor', 'prototype']);

/** @param {string} key */
function isUnsafeKey(key) {
  return UNSAFE_KEYS.includes(key);
}

/** @param {unknown} v @returns {v is Record<string, unknown>} */
function isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Known fields of one override with the right type; anything else is dropped from the parsed view (the raw
 * object still keeps it for the next save).
 * @param {unknown} raw
 * @returns {ShortcutOverride | null}
 */
function readOverride(raw) {
  if (!isPlainObject(raw)) return null;
  /** @type {ShortcutOverride} */
  const out = {};
  if (typeof raw.accelerator === 'string' && raw.accelerator) out.accelerator = raw.accelerator;
  if (typeof raw.enabled === 'boolean') out.enabled = raw.enabled;
  return Object.keys(out).length > 0 ? out : null;
}

/**
 * @param {typeof import('fs')} fsImpl
 * @param {string} filePath
 * @returns {{ overrides: ShortcutOverrides; raw: Record<string, unknown> }}
 *   `raw` is the file's object as read, `{}` when the file is missing or unreadable. Never throws.
 */
function loadShortcutPrefs(fsImpl, filePath) {
  /** @type {Record<string, unknown>} */
  let raw = {};
  try {
    const parsed = JSON.parse(fsImpl.readFileSync(filePath, 'utf8'));
    if (isPlainObject(parsed)) raw = parsed;
  } catch {
    raw = {};
  }
  /** @type {ShortcutOverrides} */
  const overrides = Object.create(null);
  if (isPlainObject(raw.overrides)) {
    for (const [id, value] of Object.entries(raw.overrides)) {
      if (isUnsafeKey(id)) continue;
      const o = readOverride(value);
      if (o) overrides[id] = o;
    }
  }
  return { overrides, raw };
}

/**
 * Lays `overrides` over the last read object. For an id in `overrides`, the known fields are replaced and
 * unknown fields of that entry are kept; an id in `removedIds` loses its entry; every other entry of the raw
 * file (ids this build does not know included) stays as it was.
 * @param {typeof import('fs')} fsImpl
 * @param {string} filePath
 * @param {Record<string, unknown>} raw
 * @param {ShortcutOverrides} overrides the full set of overrides this build knows about
 * @param {ReadonlyArray<string>} knownIds ids this build manages; their raw entries are rebuilt from `overrides`
 * @returns {{ ok: true; raw: Record<string, unknown> } | { ok: false; error: string }}
 */
function saveShortcutPrefs(fsImpl, filePath, raw, overrides, knownIds) {
  const rawOverrides = isPlainObject(raw.overrides) ? raw.overrides : {};
  /** @type {Record<string, unknown>} */
  const nextOverrides = Object.create(null);
  for (const [id, value] of Object.entries(rawOverrides)) {
    if (isUnsafeKey(id)) continue;
    if (!knownIds.includes(id)) nextOverrides[id] = value;
  }
  for (const id of knownIds) {
    if (isUnsafeKey(id)) continue;
    const prev = isPlainObject(rawOverrides[id]) ? { ...rawOverrides[id] } : {};
    delete prev.accelerator;
    delete prev.enabled;
    const o = overrides[id];
    const entry = { ...prev, ...(o?.accelerator ? { accelerator: o.accelerator } : {}), ...(typeof o?.enabled === 'boolean' ? { enabled: o.enabled } : {}) };
    if (Object.keys(entry).length > 0) nextOverrides[id] = entry;
  }
  const merged = { ...raw, version: SHORTCUTS_FILE_VERSION, overrides: nextOverrides };
  // A file written by a newer build keeps its higher version number.
  if (typeof raw.version === 'number' && raw.version > SHORTCUTS_FILE_VERSION) merged.version = raw.version;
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

module.exports = { UNSAFE_KEYS, SHORTCUTS_FILENAME, SHORTCUTS_FILE_VERSION, loadShortcutPrefs, saveShortcutPrefs };
