'use strict';

/**
 * Brings the main window's page back after it crashed. Without this the window stays blank, and assistants, reminders and
 * quick capture that need the page get nothing, until the user quits and opens Cadence again.
 *
 * Nothing is written here. The new page reads what is on disk, exactly like View > Reload, and starts on the lock screen
 * when a PIN is set. What was typed in the seconds before the crash went with the old page.
 */

const { t } = require('./i18n/index.cjs');

const MAX_RELOADS = 2;
const WITHIN_MS = 10 * 60_000;
const BUSY_RETRY_MS = 1_000;
/** Ended on purpose, or a page that cannot start at all: a reload would change nothing. */
const LEFT_ALONE = ['clean-exit', 'launch-failed'];

/**
 * @param {{
 *   getWindow: () => import('electron').BrowserWindow | null;
 *   load: (win: import('electron').BrowserWindow) => void;
 *   isBusy: () => boolean;
 *   ask: (win: import('electron').BrowserWindow, options: import('electron').MessageBoxOptions) => Promise<{ response: number }>;
 *   quit: () => void;
 *   onReloaded: (win: import('electron').BrowserWindow) => void;
 *   now?: () => number;
 * }} deps isBusy: a quit is under way (it may still be called off), or an import writes the workspace and
 *   refuses the page's saves.
 */
function createWindowRecovery(deps) {
  const now = deps.now ?? Date.now;
  /** @type {number[]} */
  let reloads = [];
  /** One recovery at a time: a crash while it waits or asks is the same crash. */
  let underway = false;

  const stillCrashed = (win) => win === deps.getWindow() && !win.isDestroyed() && win.webContents.isCrashed();

  function attempt(win) {
    if (!stillCrashed(win)) {
      underway = false;
      return;
    }
    if (deps.isBusy()) {
      setTimeout(() => attempt(win), BUSY_RETRY_MS);
      return;
    }
    reloads = reloads.filter((at) => now() - at < WITHIN_MS);
    if (reloads.length < MAX_RELOADS) reload(win);
    else if (win.isVisible()) void question(win);
    else {
      // Nobody is looking: the question waits until the window is opened. A window that ends first takes it along.
      const over = () => (underway = false);
      win.once('closed', over);
      win.once('show', () => {
        win.removeListener('closed', over);
        attempt(win);
      });
    }
  }

  function reload(win) {
    underway = false;
    reloads.push(now());
    deps.load(win);
    deps.onReloaded(win);
  }

  async function question(win) {
    let response = -1;
    try {
      const options = {
        type: 'warning',
        message: t('The Cadence window closed unexpectedly several times'),
        detail: t('What was saved is safe. The last few seconds of typing may be missing.'),
        buttons: [t('Open it again'), t('Quit Cadence')],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      };
      response = (await deps.ask(win, options)).response;
    } catch (err) {
      console.warn('[cadence] the question after a crash could not be shown', err);
    }
    if (response === 0 && stillCrashed(win)) {
      reloads = [];
      reload(win);
      return;
    }
    underway = false;
    if (response === 1) deps.quit();
  }

  return {
    /** From `render-process-gone`. @param {string | undefined} reason */
    crashed(win, reason) {
      if (underway || LEFT_ALONE.includes(reason)) return;
      underway = true;
      // Never from inside the event: loading a page there ends the whole app (seen with Electron 41).
      setTimeout(() => attempt(win), 0);
    },
  };
}

module.exports = { createWindowRecovery, MAX_RELOADS, WITHIN_MS };
