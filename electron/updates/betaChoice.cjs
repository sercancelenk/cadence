'use strict';

const path = require('path');
const { readTextIfPresent } = require('../persistence/readIfPresent.cjs');

/**
 * Whether this install wants beta versions too, and how that choice is handed to electron-updater.
 *
 * The choice lives in `update-prefs.json` under userData: settings only, no user content. Expand-only like
 * `background/prefs.cjs`: keys this build does not know survive a save, and a missing, unreadable or wrong-typed
 * `wantsBetas` means "as before this setting existed" (a beta install takes betas, a stable install does not).
 *
 * Nothing here may ever move an install to an older version: `allowDowngrade` is set to false before every check,
 * and `autoUpdater.channel` is never set (its setter turns `allowDowngrade` on).
 */

const FILENAME = 'update-prefs.json';

/** A version with a prerelease part, e.g. `2026.12.110-beta.1`. Build metadata (`+...`) alone does not count. */
function isPrereleaseVersion(version) {
  return typeof version === 'string' && /^\d+\.\d+\.\d+-[0-9A-Za-z.-]+/.test(version);
}

/**
 * Reads the file. `stored` is the saved choice, or null when there is none that can be used.
 * `readable` is false only when the file exists but could not be read: then it is never written over.
 * @returns {{ stored: boolean | null; raw: Record<string, unknown>; readable: boolean; broken: boolean }}
 */
function readChoice(fsImpl, file) {
  let text;
  try {
    text = readTextIfPresent(file, fsImpl);
  } catch {
    return { stored: null, raw: {}, readable: false, broken: false };
  }
  if (text == null) return { stored: null, raw: {}, readable: true, broken: false };
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { stored: null, raw: {}, readable: true, broken: true };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { stored: null, raw: {}, readable: true, broken: true };
  }
  const raw = /** @type {Record<string, unknown>} */ (parsed);
  return { stored: typeof raw.wantsBetas === 'boolean' ? raw.wantsBetas : null, raw, readable: true, broken: false };
}

/**
 * Saves the choice over what is on disk now, keeping every other key. tmp + rename, so a crash mid-write leaves the
 * old file whole. A file that exists but cannot be read is left alone; one that is not JSON is kept beside it.
 * @returns {{ ok: true } | { ok: false; error: string }}
 */
function saveChoice(fsImpl, file, wantsBetas) {
  const current = readChoice(fsImpl, file);
  if (!current.readable) return { ok: false, error: 'unreadable' };
  const tmp = `${file}.tmp`;
  try {
    fsImpl.mkdirSync(path.dirname(file), { recursive: true });
    if (current.broken) fsImpl.copyFileSync(file, `${file}.unreadable`);
    fsImpl.writeFileSync(tmp, `${JSON.stringify({ ...current.raw, wantsBetas }, null, 2)}\n`, 'utf8');
    fsImpl.renameSync(tmp, file);
    return { ok: true };
  } catch (err) {
    try {
      fsImpl.rmSync(tmp, { force: true });
    } catch {
      /* the tmp file may not exist */
    }
    return { ok: false, error: String(err) };
  }
}

/** The choice in effect: the saved one, else what this install did before the setting existed. */
function effectiveWantsBetas(stored, appVersion) {
  return typeof stored === 'boolean' ? stored : isPrereleaseVersion(appVersion);
}

/**
 * @param {{
 *   fs: typeof import('fs');
 *   userDataDir: string;
 *   appVersion: string;
 *   isChecking: () => boolean;
 *   recheck: () => Promise<unknown>;
 *   log?: { warn: (...a: unknown[]) => void; info?: (...a: unknown[]) => void };
 * }} deps
 */
function createBetaChoice(deps) {
  const file = path.join(deps.userDataDir, FILENAME);
  const log = deps.log ?? console;
  let stored = readChoice(deps.fs, file).stored;
  /** Whether the feed options were replaced to read the stable update file (see `applyTo`). */
  let feedReplaced = false;
  /** The download under way: its token, the version, and whether the check that found it allowed prereleases. */
  let pending = null;
  /** An update handed to macOS in this run: Squirrel.Mac installs it on quit, and nothing in Electron takes it back. */
  let staged = null;
  let recheckWanted = false;

  const wantsBetas = () => effectiveWantsBetas(stored, deps.appVersion);

  /**
   * Sets the updater up for the choice. Call right before every check, never while one runs.
   * A beta build's app-update.yml says `channel: beta`. Without prereleases electron-updater would ask the latest
   * stable release for `beta-mac.yml`, find none and fail, so the feed options get `channel: latest` instead.
   * @returns {Promise<{ allowPrerelease: boolean }>}
   */
  async function applyTo(u) {
    const want = wantsBetas();
    let config = null;
    try {
      config = u.configOnDisk && typeof u.configOnDisk.value?.then === 'function' ? await u.configOnDisk.value : null;
    } catch (err) {
      log.warn('[cadence] could not read the update config', err);
    }
    const channel = config && typeof config.channel === 'string' ? config.channel : null;
    // Only a beta build's own feed is replaced. Another one (the build for companies has `enterprise`) is another product:
    // its updates are signed and named differently, so it never reads the public files.
    const needsStableFeed = !want && channel === 'beta';
    let allowPrerelease = want;
    if (needsStableFeed && !feedReplaced) {
      if (typeof u.setFeedURL === 'function') {
        u.setFeedURL({ ...config, channel: 'latest' });
        feedReplaced = true;
      } else {
        // Cannot point it at the stable file: keep updating as before rather than not at all.
        log.warn('[cadence] cannot leave the beta feed in this build; betas stay on');
        allowPrerelease = true;
      }
    } else if (!needsStableFeed && feedReplaced && config) {
      u.setFeedURL({ ...config });
      feedReplaced = false;
    }
    u.allowPrerelease = allowPrerelease;
    u.allowDowngrade = false;
    return { allowPrerelease };
  }

  /** Called with what a check returned, and whether that check allowed prereleases. */
  function noteCheckResult(result, allowPrerelease) {
    if (!result || !result.isUpdateAvailable || !result.downloadPromise || pending) return;
    const entry = {
      version: result.updateInfo?.version,
      token: result.cancellationToken ?? null,
      byPrerelease: !!allowPrerelease,
      cancelled: false,
    };
    pending = entry;
    const settle = (ok) => {
      if (pending === entry) pending = null;
      // A hand-over that failed (Squirrel.Mac said no) leaves nothing to install.
      if (!ok && staged && staged.version === entry.version) staged = null;
      maybeRecheck();
    };
    result.downloadPromise.then(
      () => settle(true),
      () => settle(false),
    );
    // Betas were given up while the check that found this one ran.
    if (!wantsBetas()) stopPrereleaseDownload();
  }

  /** Stops a download that a check with prereleases allowed started. Bytes still coming in can be dropped; a file
   *  already handed to macOS cannot (`noteDownloaded` then reports it). */
  function stopPrereleaseDownload() {
    if (!pending || !pending.byPrerelease || pending.cancelled || !pending.token) return;
    // A stable version found with betas allowed is wanted either way.
    if (typeof pending.version === 'string' && !isPrereleaseVersion(pending.version)) return;
    pending.cancelled = true;
    try {
      pending.token.cancel();
    } catch (err) {
      log.warn('[cadence] could not stop the download', err);
    }
  }

  /** electron-updater's `update-downloaded`: the file is being handed to macOS. */
  function noteDownloaded(version) {
    if (typeof version === 'string') staged = { version };
  }

  function maybeRecheck() {
    if (!recheckWanted || pending || deps.isChecking()) return;
    recheckWanted = false;
    Promise.resolve()
      .then(() => deps.recheck())
      .catch((err) => log.warn('[cadence] update check after the beta choice failed', err));
  }

  /** The check that main runs has ended; a change made meanwhile gets its own check now. */
  function checkEnded() {
    maybeRecheck();
  }

  function describe() {
    const v = staged?.version;
    return {
      wantsBetas: wantsBetas(),
      // Shown only when betas are given up while one is already on its way in.
      stagedBeta: !wantsBetas() && isPrereleaseVersion(v) ? v : null,
    };
  }

  /**
   * Saves and applies a choice. A download found while betas were allowed is stopped when they are given up; one that
   * macOS already holds cannot be, and `describe()` says so. A new check follows as soon as nothing else runs.
   */
  function choose(next) {
    if (typeof next !== 'boolean') return { ok: false, error: 'invalid', ...describe() };
    const saved = saveChoice(deps.fs, file, next);
    if (!saved.ok) return { ok: false, error: saved.error, ...describe() };
    stored = next;
    if (!next) stopPrereleaseDownload();
    recheckWanted = true;
    maybeRecheck();
    return { ok: true, ...describe() };
  }

  /** The version handed to macOS in this run, if any. */
  const stagedVersion = () => staged?.version ?? null;

  return { applyTo, noteCheckResult, noteDownloaded, checkEnded, describe, choose, wantsBetas, stagedVersion, file };
}

module.exports = {
  FILENAME,
  isPrereleaseVersion,
  readChoice,
  saveChoice,
  effectiveWantsBetas,
  createBetaChoice,
};
