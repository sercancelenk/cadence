'use strict';

/**
 * Closes what would let another program of the same user look into a running Cadence, past the PIN and the sign-in.
 *
 * Node's ways in (ELECTRON_RUN_AS_NODE, NODE_OPTIONS, --inspect and the signal that starts the debugger) are switched off in
 * the packaged program itself, with fuses: `build.electronFuses` in package.json. Fuses do not cover Chromium's command line.
 * `--remote-debugging-port` alone hands every page to whoever connects, so a program could start Cadence with it and wait
 * for the user to unlock. macOS starts an app with no switches at all, so every one that is not ours is taken away.
 *
 * What stays open is written down in docs/DATA-AND-STORAGE.md, "Another program on the same computer".
 */
const inspector = require('inspector');
const { START_FLAG } = require('./agentAccess/openForAgent.cjs');

/** Without a graphics card that works there is no window: harmless, and the one switch a user may be told to use. */
const KEPT = new Set([START_FLAG.replace(/^-+/, ''), 'disable-gpu']);
/** Linux has no released build. As root Chromium ends without this one, and the checks in the cloud run as root. */
if (process.platform === 'linux') KEPT.add('no-sandbox');

/**
 * The names of the switches in `argv` that are not ours. Chromium takes one dash or two (on Windows also a slash) and
 * stops at a bare `--`.
 * @param {string[]} argv
 */
function foreignSwitches(argv, platform = process.platform) {
  const end = argv.indexOf('--');
  const names = (end < 0 ? argv : argv.slice(0, end))
    .map((arg) => (platform === 'win32' ? /^(?:--|-|\/)([^=]+)/ : /^--?([^=]+)/).exec(arg)?.[1].toLowerCase())
    .filter((name) => name && !KEPT.has(name));
  return [...new Set(names)];
}

/**
 * Call before anything else in the main process: Chromium reads these switches only after our first code has run.
 * @param {{
 *   app: { isPackaged: boolean; commandLine: { removeSwitch: (name: string) => void } };
 *   argv?: string[];
 *   env?: NodeJS.ProcessEnv;
 *   debuggerOpen?: () => boolean;
 * }} deps
 */
function closeDoors({ app, argv = process.argv.slice(1), env = process.env, debuggerOpen = () => !!inspector.url() }) {
  if (!app.isPackaged) return;
  // Only `npm run dev` loads its page from an address. Here it would put a stranger's page behind our bridge.
  delete env.VITE_DEV_SERVER_URL;
  // Impossible in a build we ship, its fuse is off. A copy made for the checks (scripts/smoke/open-for-checks.mjs) has
  // it on, and Playwright, which drives that copy, needs Chromium's port as well.
  if (debuggerOpen()) return;
  for (const name of foreignSwitches(argv)) app.commandLine.removeSwitch(name);
}

module.exports = { closeDoors, foreignSwitches };
