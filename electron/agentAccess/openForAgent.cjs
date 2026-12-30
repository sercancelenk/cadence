'use strict';

/**
 * Cadence opens by itself, in the background, when a connected assistant asks something while it is closed.
 *
 * The helper program does the opening (native/main.swift, `Opener`). This side says who may, in `agent-access/start.json`,
 * and knows a start that came from there. The file grants nothing but opening the app: a start leaves Cadence locked, and
 * every request passes the same checks as always once the user has unlocked it.
 */

const nodeFs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const START_FLAG = '--opened-for-agent';
const PERMIT_FILENAME = 'start.json';
/** Someone who quits wants it closed, or replaces files by hand: an assistant in the middle of its work waits this long. */
const AFTER_QUIT_S = 30;
/** macOS swaps the app after a quit with an update ready; opening it then would put the update off. */
const AFTER_UPDATE_S = 180;
/** Opened for an assistant and quit without a look at it: that was a no. Not for good, a shutdown of the Mac looks the same. */
const AFTER_DECLINED_S = 3600;
const PAUSE_S = { quit: AFTER_QUIT_S, update: AFTER_UPDATE_S, declined: AFTER_DECLINED_S };

/**
 * @param {{ file: () => string; appBundle: () => string | null; version: () => string; now?: () => number; fs?: typeof nodeFs }} deps
 *   appBundle: the `.app` that may be opened, or null when this copy or data folder must not be (a dev build, a disk image)
 */
function createStartPermit({ file, appBundle, version, now = Date.now, fs = nodeFs }) {
  let closed = false;

  function put(body) {
    const target = file();
    const tmp = `${target}.tmp`;
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    fs.rmSync(tmp, { force: true });
    // `wx`: a new file, so the mode applies and a planted link is not followed.
    fs.writeFileSync(tmp, `${JSON.stringify(body)}\n`, { mode: 0o600, flag: 'wx' });
    fs.renameSync(tmp, target);
  }

  function read() {
    try {
      return JSON.parse(fs.readFileSync(file(), 'utf8'));
    } catch {
      return null;
    }
  }

  return {
    /** @param {string[] | null} clients who may open Cadence. null: not known before the first unlock, so what is there stays */
    set(clients) {
      if (closed) return;
      const bundle = appBundle();
      if (bundle === null || clients?.length === 0) {
        fs.rmSync(file(), { force: true });
        return;
      }
      if (clients === null) return;
      const next = { v: 1, app: bundle, version: version(), clients: [...clients].sort() };
      if (JSON.stringify(read()) !== JSON.stringify(next)) put(next);
    },
    /** The last word on the way out. @param {keyof typeof PAUSE_S} why */
    closing(why) {
      closed = true;
      const permit = read();
      if (!permit) return;
      put({ ...permit, closing: why, notBefore: Math.ceil(now() / 1000) + PAUSE_S[why] });
    },
  };
}

/** The `.app` around an executable in its `Contents/MacOS`, or null. */
function bundleOf(executable, fs = nodeFs) {
  let real;
  try {
    real = fs.realpathSync(executable);
  } catch {
    return null;
  }
  const bundle = path.resolve(path.dirname(real), '..', '..');
  return bundle.endsWith('.app') && path.dirname(real) === path.join(bundle, 'Contents', 'MacOS') ? bundle : null;
}

/** The program a process runs, by name: '' when it is gone, null when that cannot be told. */
function programOf(pid) {
  try {
    // `-ww`: the whole path, however long.
    return path.basename(execFileSync('/bin/ps', ['-ww', '-p', String(pid), '-o', 'comm='], { encoding: 'utf8', timeout: 5000 }).trim());
  } catch {
    try {
      process.kill(pid, 0);
      return null;
    } catch (err) {
      return err && err.code === 'EPERM' ? null : '';
    }
  }
}

/**
 * Whether another Cadence has this data folder open. Electron's own lock says it with a link named after the process.
 *
 * Asked before that lock is taken, and only for a start by an assistant: taking the lock waits 20 seconds for the one
 * that holds it and then ends it, with whatever it had not saved yet.
 */
function isOpenElsewhere(dataDir, { fs = nodeFs, program = programOf, own = path.basename(process.execPath) } = {}) {
  let holder;
  try {
    holder = Number(/-(\d+)$/.exec(fs.readlinkSync(path.join(dataDir, 'SingletonLock')))?.[1]);
  } catch {
    return false;
  }
  if (!Number.isInteger(holder) || holder <= 0 || holder === process.pid) return false;
  // In doubt it runs: the assistant asks again, unsaved text does not come back.
  const runs = program(holder);
  return runs === null || runs === own;
}

/** @returns {boolean} whether a start by an assistant goes on. Without an account there is nothing to ask, and a first start is for the user to see. */
function mayOpenForAgent({ dataDir, accountsFile, fs = nodeFs, ...rest }) {
  return fs.existsSync(path.join(dataDir, accountsFile)) && !isOpenElsewhere(dataDir, { fs, ...rest });
}

module.exports = { START_FLAG, PERMIT_FILENAME, AFTER_QUIT_S, AFTER_UPDATE_S, AFTER_DECLINED_S, createStartPermit, bundleOf, isOpenElsewhere, mayOpenForAgent };
