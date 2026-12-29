'use strict';

/**
 * Would this account still be reachable if its password were forgotten?
 *
 * The workspace is sealed under a key made from the password, and nobody else has that key. What is left without
 * it: recovery codes the user really saved, or a recent readable copy outside the app (an export, or the daily
 * backup folder). In-app snapshots do not count: they are sealed under the same key.
 *
 * `cadence-wayback-<uid>.json` holds only what no other file knows: codes shown at sign-up but never confirmed as
 * saved, and when the last full export was made. Losing it costs at most one reminder too many or too few. Older
 * builds ignore it. Nothing here reads or writes notes, tasks or backups.
 */

const { envelopeId } = require('./codeSafe/codeSafe.cjs');
const { readTextIfPresent } = require('./persistence/readIfPresent.cjs');

/** An older copy misses too much of the user's work to count as a way back. */
const RECENT_COPY_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** @param {{ fs: typeof import('fs'); fileFor: (uid: string) => string; writeFile: (file: string, text: string) => { ok: boolean } }} deps */
function createWayBack(deps) {
  function parse(text) {
    try {
      const o = JSON.parse(text);
      return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
    } catch {
      return {};
    }
  }

  function read(uid) {
    try {
      return parse(readTextIfPresent(deps.fileFor(uid), deps.fs));
    } catch {
      return {};
    }
  }

  function patch(uid, fields) {
    try {
      const text = readTextIfPresent(deps.fileFor(uid), deps.fs); // Throws when it cannot be read just now: then it is left as it is.
      return deps.writeFile(deps.fileFor(uid), JSON.stringify({ ...parse(text), v: 1, ...fields })).ok === true;
    } catch (err) {
      console.warn('[cadence] could not note the state of the ways back in', err);
      return false;
    }
  }

  /**
   * @param {{
   *   sealed: boolean;
   *   envelope: object | null;
   *   keptOnThisMac: boolean;
   *   dailyBackup: { lastCompleteAt: string | null };
   *   dailyBackupRunning: boolean;
   *   now?: number;
   * }} state
   * @returns {{ atRisk: boolean; codes: 'saved' | 'unconfirmed' | 'none'; lastCopyAt: string | null }}
   */
  function evaluate(uid, state) {
    const notes = read(uid);
    const now = state.now ?? Date.now();
    let codes = 'none';
    if (state.envelope) codes = notes.unconfirmedCodes === envelopeId(state.envelope) ? 'unconfirmed' : 'saved';
    const copies = [notes.lastExportAt, state.dailyBackup.lastCompleteAt]
      .map((at) => (typeof at === 'string' ? Date.parse(at) : NaN))
      .filter((t) => Number.isFinite(t));
    const last = copies.length ? Math.max(...copies) : null;
    const recentCopy = last !== null && now - last < RECENT_COPY_DAYS * DAY_MS;
    const covered = codes === 'saved' || state.keptOnThisMac || recentCopy || state.dailyBackupRunning;
    return { atRisk: state.sealed && !covered, codes, lastCopyAt: last === null ? null : new Date(last).toISOString() };
  }

  return {
    evaluate,
    /** Sign-up stores the envelope before the user has seen the codes; until they confirm, the codes may be lost. */
    codesShown: (uid, envelope) => patch(uid, { unconfirmedCodes: envelopeId(envelope) }),
    codesSaved: (uid) => patch(uid, { unconfirmedCodes: null }),
    exported: (uid, at = new Date()) => patch(uid, { lastExportAt: at.toISOString() }),
  };
}

module.exports = { createWayBack, RECENT_COPY_DAYS };
