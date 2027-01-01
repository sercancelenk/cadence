/**
 * "What's new" in the app: which release notes to show. Pure, so every case is a test.
 *
 * The notes are docs/release-notes/v<version>.md, the same files the website and GitHub use (format: the README
 * there; the website's reader is scripts/release-notes.mjs, and `releaseNotes.test.ts` checks that both read every
 * file the same way). Versions are `YYYY.M.<run>` with `-beta.<n>` for a beta; the run number only grows, also across
 * a new month or year, so 2026.12.109 < 2027.1.110.
 */

export type ReleaseNote = {
  /** `2026.12.106`, `2027.1.110-beta.1`. */
  version: string;
  beta: boolean;
  /** The day it was opened to everyone; null for `<!-- released: not yet -->` (always so for a beta). */
  released: string | null;
  /** Markdown without the first line. */
  body: string;
};

const FILE = /^v(\d{4})\.([1-9]\d?)\.([1-9]\d*)(-beta\.\d+)?\.md$/;
const FIRST_LINE = /^<!-- released: (\d{4}-\d{2}-\d{2}|not yet) -->$/;

/** One file, checked as strictly as scripts/release-notes.mjs does. Throws with the file's name. */
export function parseReleaseNote(fileName: string, text: string): ReleaseNote {
  const name = FILE.exec(fileName);
  if (!name) throw new Error(`docs/release-notes/${fileName}: the name must be v<version>.md`);
  const [first = '', ...rest] = text.replace(/\r\n/g, '\n').split('\n');
  const line = FIRST_LINE.exec(first.trim());
  if (!line) throw new Error(`docs/release-notes/${fileName}: the first line must be <!-- released: YYYY-MM-DD --> (or: not yet)`);
  const released = line[1] === 'not yet' ? null : line[1]!;
  if (released && new Date(`${released}T00:00:00Z`).toJSON()?.slice(0, 10) !== released) {
    throw new Error(`docs/release-notes/${fileName}: ${released} is not a day`);
  }
  const body = rest.join('\n').trim();
  if (!body) throw new Error(`docs/release-notes/${fileName}: there is no text`);
  if (/^# /m.test(body)) throw new Error(`docs/release-notes/${fileName}: no "# " title, both places show the version`);
  const version = `${Number(name[1])}.${Number(name[2])}.${Number(name[3])}${name[4] ?? ''}`;
  return { version, beta: !!name[4], released, body };
}

/** The app never fails over a note: a file without the format is left out (the tests fail on it instead). */
export function readReleaseNote(fileName: string, text: unknown): ReleaseNote | null {
  if (typeof text !== 'string') return null;
  try {
    return parseReleaseNote(fileName, text);
  } catch {
    return null;
  }
}

/** `v2027.1.110-beta.1.md` → `2027.1.110-beta.1`; null for anything else (README.md). */
export function versionOfFileName(fileName: string): string | null {
  const name = FILE.exec(fileName);
  return name ? `${Number(name[1])}.${Number(name[2])}.${Number(name[3])}${name[4] ?? ''}` : null;
}

type Parsed = { core: [number, number, number]; pre: string | null };

const VERSION = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

/** Numbers and prerelease of a version; build metadata (`+abc`, the web build) is dropped. */
export function parseVersion(v: string | null | undefined): Parsed | null {
  const m = typeof v === 'string' ? VERSION.exec(v.trim()) : null;
  if (!m) return null;
  return { core: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ?? null };
}

/** A release version (`YYYY.M.<run>`), not the dev `0.2.0`. */
export function isReleaseVersion(v: string | null | undefined): boolean {
  const p = parseVersion(v);
  return !!p && p.core[0] >= 2000 && p.core[1] >= 1 && p.core[1] <= 12;
}

/** Orders like electron-updater for our versions: numbers, then a prerelease below its release. Same as electron/updates/whatsNewMark.cjs. */
export function compareVersions(a: string, b: string): number {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) throw new Error('not a version');
  for (let i = 0; i < 3; i += 1) {
    const d = x.core[i]! - y.core[i]!;
    if (d !== 0) return Math.sign(d);
  }
  if (!x.pre && !y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  const p = x.pre.split('.');
  const q = y.pre.split('.');
  for (let i = 0; i < Math.max(p.length, q.length); i += 1) {
    const a1 = p[i];
    const b1 = q[i];
    if (a1 === undefined) return -1;
    if (b1 === undefined) return 1;
    const d = /^\d+$/.test(a1) && /^\d+$/.test(b1) ? Number(a1) - Number(b1) : a1 < b1 ? -1 : a1 > b1 ? 1 : 0;
    if (d !== 0) return Math.sign(d);
  }
  return 0;
}

const sameVersion = (a: string, b: string) => compareVersions(a, b) === 0;

/**
 * Whether a note belongs to what this install can have got, up to the running version:
 * - a stable install sees stable versions only (what a beta brought is in the next stable's notes);
 * - a beta install sees betas too;
 * - another stable counts only once it was opened to everyone (a stable trial that was never opened is in the next
 *   one's notes, as on the website); the running version's own note counts while it still says "not yet".
 */
function belongs(note: Pick<ReleaseNote, 'version' | 'beta' | 'released'>, running: string): boolean {
  if (!parseVersion(note.version) || compareVersions(note.version, running) > 0) return false;
  if (sameVersion(note.version, running)) return true;
  const runningIsBeta = !!parseVersion(running)?.pre;
  if (note.beta) return runningIsBeta;
  return note.released !== null;
}

const newestFirst = (a: { version: string }, b: { version: string }) => compareVersions(b.version, a.version);

/**
 * What the window shows by itself after an update, newest first.
 * - `seen` null (an update from a version that did not keep the mark): the running version's note only.
 * - otherwise: every note newer than `seen` and not newer than the running version.
 * - nothing for a dev build, for `seen` at or above the running version (fresh install, a downgrade), or a mark that
 *   is no version.
 */
export function notesToShow<N extends Pick<ReleaseNote, 'version' | 'beta' | 'released'>>(
  running: string | null | undefined,
  seen: string | null,
  notes: readonly N[],
): N[] {
  if (!running || !isReleaseVersion(running)) return [];
  if (seen === null) return notes.filter((n) => parseVersion(n.version) && sameVersion(n.version, running)).slice(0, 1);
  if (!parseVersion(seen) || compareVersions(seen, running) >= 0) return [];
  return notes.filter((n) => belongs(n, running) && compareVersions(n.version, seen) > 0).sort(newestFirst);
}

/** The most versions Settings > About shows; the website has the rest. */
export const ABOUT_LIMIT = 8;

/**
 * Settings > About: the versions up to the running one, newest first. When the running version has no note (a dev
 * build, a build without its file), the newest ones for everyone, as on the website.
 */
export function notesForAbout<N extends Pick<ReleaseNote, 'version' | 'beta' | 'released'>>(
  running: string | null | undefined,
  notes: readonly N[],
  limit = ABOUT_LIMIT,
): N[] {
  const valid = notes.filter((n) => parseVersion(n.version));
  const own = running && parseVersion(running) && valid.some((n) => sameVersion(n.version, running));
  const picked = own ? valid.filter((n) => belongs(n, running)) : valid.filter((n) => !n.beta && n.released !== null);
  return picked.sort(newestFirst).slice(0, limit);
}

/**
 * Which files are worth loading, from their names alone, so a start loads a few small files and not every note ever
 * written. A superset of what `notesToShow` / `notesForAbout` keep (they also read the first line).
 */
export function candidateVersions(
  running: string | null | undefined,
  seen: string | null | undefined,
  versions: readonly string[],
  mode: 'update' | 'about',
): string[] {
  const stub = versions
    .filter((v) => parseVersion(v))
    .map((version) => ({ version, beta: !!parseVersion(version)?.pre, released: 'unknown' as string | null }));
  if (mode === 'update') return notesToShow(running, seen ?? null, stub).map((n) => n.version);
  // About: up to the limit of the kind that can be shown, plus a few in case some are "not yet" (dropped after reading).
  const own = running && parseVersion(running) && stub.some((n) => sameVersion(n.version, running));
  const kept = own ? stub.filter((n) => belongs(n, running)) : stub.filter((n) => !n.beta);
  return kept.sort(newestFirst).slice(0, ABOUT_LIMIT * 2).map((n) => n.version);
}
