'use strict';

/**
 * Closes what would let another program of the same user look into a running Cadence, past the PIN and the sign-in.
 *
 * Node's ways in (ELECTRON_RUN_AS_NODE, NODE_OPTIONS, --inspect and the signal that starts the debugger) are switched off in
 * the packaged program itself, with fuses: `build.electronFuses` in package.json. Fuses do not cover Chromium's command line.
 * `--remote-debugging-port` alone hands every page to whoever connects, so a program could start Cadence with it and wait
 * for the user to unlock. macOS starts an app with no switches at all, so with one that is not ours Cadence starts anew
 * without it. Taking it out of the running one is not enough: a few (`--js-flags`, `--enable-logging`) work from the
 * first moment, before any code of ours.
 *
 * What stays open is written down in docs/DATA-AND-STORAGE.md, "Another program on the same computer".
 */
const inspector = require('inspector');
const path = require('path');
const { START_FLAG } = require('./agentAccess/openForAgent.cjs');

/** Without a graphics card that works there is no window: harmless, and the one switch a user may be told to use. */
const KEPT = new Set([START_FLAG.replace(/^-+/, ''), 'disable-gpu']);
/** Linux has no released build. As root Chromium ends without this one, and the checks in the cloud run as root. */
if (process.platform === 'linux') KEPT.add('no-sandbox');

/** Variables that work like a switch, before our first line: a log with what a page says in it, and pages without their sandbox. */
const EARLY = ['ELECTRON_ENABLE_LOGGING', 'ELECTRON_LOG_FILE', 'ELECTRON_ENABLE_STACK_DUMPING', 'ELECTRON_DEBUG_NOTIFICATIONS', 'ELECTRON_DISABLE_SANDBOX'];
/**
 * Read later, so it is enough to take them away: the address of the page in development, which would put a stranger's
 * page behind our bridge, and the file Chromium writes the keys of its encrypted connections to.
 */
const LATE = ['VITE_DEV_SERVER_URL', 'SSLKEYLOGFILE'];

/**
 * Chromium takes one dash or two (on Windows also a slash) and stops at a bare `--`.
 * @param {string} arg
 */
const isForeign = (arg, platform) => {
  const name = (platform === 'win32' ? /^(?:--|-|\/)([^=]+)/ : /^--?([^=]+)/).exec(arg)?.[1].toLowerCase();
  return !!name && !KEPT.has(name);
};

/**
 * `argv` without the switches that are not ours. Files and links stay.
 * @param {string[]} argv
 */
function ownArguments(argv, platform = process.platform) {
  const end = argv.indexOf('--');
  return argv.filter((arg, i) => (end >= 0 && i >= end) || !isForeign(arg, platform));
}

/**
 * Whether this is the packaged code. Not `app.isPackaged`: that only asks whether the program is called "electron", and
 * a renamed link to the signed program would say no. The code itself can come from nowhere but app.asar (a fuse).
 */
const isShippedCode = (dir = __dirname) => dir.split(path.sep).includes('app.asar');

/**
 * Call before anything else in the main process, and go on only when it returns.
 * @param {{
 *   app: { isPackaged: boolean; relaunch: (options: { args: string[] }) => void };
 *   shipped?: boolean;
 *   argv?: string[];
 *   env?: NodeJS.ProcessEnv;
 *   debuggerOpen?: () => boolean;
 *   exit?: (code: number) => void;
 * }} deps
 */
function closeDoors({ app, shipped = isShippedCode(), argv = process.argv.slice(1), env = process.env, debuggerOpen = () => !!inspector.url(), exit = (code) => process.exit(code) }) {
  if (!shipped) return;
  // Someone gave our program another name, to be taken for a development copy with its menus and tools.
  if (!app.isPackaged) return exit(1);
  for (const name of LATE) delete env[name];
  // Impossible in a build we ship, its fuse is off. A copy made for the checks (scripts/smoke/open-for-checks.mjs) has
  // it on, and Playwright, which drives that copy, needs Chromium's port as well.
  if (debuggerOpen()) return;
  const own = ownArguments(argv);
  const early = EARLY.filter((name) => env[name] !== undefined);
  if (own.length === argv.length && early.length === 0) return;
  for (const name of early) delete env[name];
  // A file or link macOS hands over with this start is lost: it comes as an event, to the process that ends here. No start
  // from the Finder, at login, after an update or by an assistant has anything of the above.
  try {
    if (app.relaunch({ args: own }) === false) console.error('[cadence] could not start again without foreign switches');
  } finally {
    exit(0);
  }
}

module.exports = { closeDoors, isShippedCode, ownArguments };
