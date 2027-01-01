'use strict';

const path = require('path');
const { readTextIfPresent } = require('../persistence/readIfPresent.cjs');

/**
 * The newest version whose "What's new" this device has seen, for the dialog the window opens once after an update.
 *
 * It lives in `whats-new.json` under userData: device state, no user content, never part of a workspace.
 * Expand-only: keys this build does not know survive a save.
 *
 * Telling a fresh install from an update. Releases up to 2026.12.109-beta.1 never wrote this file, so "no file" means
 * either. `start()` runs once, at app start, before the window can create an account, and looks at what the device
 * already holds:
 *   - no accounts file (or an empty list): a fresh install. The running version is written as seen, so the first
 *     start shows nothing, and the next update shows what is new since this version;
 *   - an accounts file (also one that could not be read, which exists all the same): an update from a version that
 *     did not write the mark. `seen` stays null, and the window shows the running version's notes only.
 * The answer is kept in memory for the whole run, so an account made in this run changes nothing.
 *
 * Failure means "show nothing by itself", never "show every time": a file that exists but cannot be read is never
 * written over, and `describe()` says `ok: false` for it. A file that is not JSON (or holds no usable version) is
 * kept beside it as `.unreadable` when the mark is written again.
 */

const FILENAME = 'whats-new.json';

/** `2026.12.109`, `2027.1.110-beta.1`, `0.2.0`; build metadata (`+abc`) allowed and ignored. */
const VERSION = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

/** Orders two versions as electron-updater does for ours: numbers first, then a prerelease below its release. */
function compareVersions(a, b) {
  const x = VERSION.exec(a);
  const y = VERSION.exec(b);
  if (!x || !y) throw new Error('not a version');
  for (let i = 1; i <= 3; i += 1) {
    const d = Number(x[i]) - Number(y[i]);
    if (d !== 0) return Math.sign(d);
  }
  if (!x[4] && !y[4]) return 0;
  if (!x[4]) return 1;
  if (!y[4]) return -1;
  // Ours are `beta.<n>`: compare the parts, numbers as numbers.
  const p = x[4].split('.');
  const q = y[4].split('.');
  for (let i = 0; i < Math.max(p.length, q.length); i += 1) {
    if (p[i] === undefined) return -1;
    if (q[i] === undefined) return 1;
    const num = /^\d+$/.test(p[i]) && /^\d+$/.test(q[i]);
    const d = num ? Number(p[i]) - Number(q[i]) : p[i] < q[i] ? -1 : p[i] > q[i] ? 1 : 0;
    if (d !== 0) return Math.sign(d);
  }
  return 0;
}

const isVersion = (v) => typeof v === 'string' && v.length <= 64 && VERSION.test(v);

/**
 * @returns {{ readable: boolean; broken: boolean; seen: string | null; exists: boolean; raw: Record<string, unknown> }}
 */
function readMark(fsImpl, file) {
  let text;
  try {
    text = readTextIfPresent(file, fsImpl);
  } catch {
    return { readable: false, broken: false, seen: null, exists: true, raw: {} };
  }
  if (text == null) return { readable: true, broken: false, seen: null, exists: false, raw: {} };
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { readable: true, broken: true, seen: null, exists: true, raw: {} };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !isVersion(parsed.seen)) {
    return { readable: true, broken: true, seen: null, exists: true, raw: {} };
  }
  return { readable: true, broken: false, seen: parsed.seen, exists: true, raw: parsed };
}

/** tmp + rename, so a crash mid-write leaves the old file whole. */
function writeMark(fsImpl, file, current, seen) {
  const tmp = `${file}.tmp`;
  try {
    fsImpl.mkdirSync(path.dirname(file), { recursive: true });
    if (current.broken) fsImpl.copyFileSync(file, `${file}.unreadable`);
    fsImpl.writeFileSync(tmp, `${JSON.stringify({ ...current.raw, seen }, null, 2)}\n`, 'utf8');
    fsImpl.renameSync(tmp, file);
    return true;
  } catch {
    try {
      fsImpl.rmSync(tmp, { force: true });
    } catch {
      /* the tmp file may not exist */
    }
    return false;
  }
}

/**
 * @param {{ fs: typeof import('fs'); userDataDir: string; appVersion: string; hadAccounts: () => boolean }} deps
 *   `hadAccounts`: whether the device held an account (or an accounts file that could not be read) at start.
 */
function createWhatsNewMark(deps) {
  const file = path.join(deps.userDataDir, FILENAME);
  const version = deps.appVersion;
  /** @type {{ ok: true; seen: string | null } | { ok: false } | null} */
  let state = null;

  function start() {
    if (state) return state;
    const current = readMark(deps.fs, file);
    if (!current.readable || current.broken || !isVersion(version)) {
      state = { ok: false };
    } else if (current.seen) {
      state = { ok: true, seen: current.seen };
    } else {
      let had = true;
      try {
        had = deps.hadAccounts() !== false;
      } catch {
        had = true;
      }
      // A fresh install: nothing is new to this device. If writing fails, the next start takes it for an update
      // and shows this version's notes once, which is harmless.
      if (!had && writeMark(deps.fs, file, current, version)) state = { ok: true, seen: version };
      else state = { ok: true, seen: had ? null : version };
    }
    return state;
  }

  return {
    start,
    /** What the window needs: the running version and the newest one seen here (null: an update from before this). */
    describe() {
      const s = start();
      return s.ok ? { ok: true, version, seen: s.seen } : { ok: false, version };
    },
    /**
     * Marks the running version as seen. Never lowers the mark (a downgrade followed by an update does not show the
     * same notes again). `ok: false` when the file could not be read or written: the window then opens nothing by itself.
     */
    markSeen() {
      if (!isVersion(version)) return { ok: false };
      const current = readMark(deps.fs, file);
      if (!current.readable) return { ok: false };
      if (current.seen && compareVersions(current.seen, version) >= 0) {
        state = { ok: true, seen: current.seen };
        return { ok: true, seen: current.seen };
      }
      if (!writeMark(deps.fs, file, current, version)) return { ok: false };
      state = { ok: true, seen: version };
      return { ok: true, seen: version };
    },
  };
}

module.exports = { FILENAME, compareVersions, createWhatsNewMark, isVersion };
