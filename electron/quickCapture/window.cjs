'use strict';

/**
 * The quick capture window: a small always-on-top window for one note or task.
 *
 * Single writer: this window never touches workspace data. Its text goes to the main process, which checks
 * it again and relays it to the main window's renderer (electron/quickCapture/relay.cjs); that renderer
 * creates the note or task through AppDataContext and answers. The window closes only when that answer is
 * a success, so a failure never loses the text.
 *
 * Closing: the page decides (it asks "Discard this note?" when the box has text). A close from the window
 * frame or ⌘W is held here and handed to the page as `quick-capture:close-requested`; the page answers
 * with `quick-capture:close` once it may close. While a submit is in flight nothing closes it, except
 * quitting the app.
 *
 * Quitting: the page reports whether its box has text (`quick-capture:text-state`). When it does, main's
 * `before-quit` asks `holdQuit()` first, before the main window flush: the quit is held, the window comes
 * forward and the page asks "Cadence is quitting. Save this note first?". The answer:
 * - a save (the normal submit path) that succeeds closes the window and resumes the quit (`onQuitResume`);
 *   one that fails cancels the quit (`onQuitCancelled`) and the text stays;
 * - "Discard and quit" closes the window and resumes the quit;
 * - "Keep editing" cancels the quit.
 * The quit only continues from main's `before-quit` as before, so the main window flush is unchanged.
 */

const { app, BrowserWindow } = require('electron');
const path = require('path');
const { t, pageLanguageQuery } = require('../i18n/index.cjs');

const { validateQuickCaptureInput } = require('./validation.cjs');

const WINDOW_WIDTH = 520;
const WINDOW_HEIGHT = 300;

/**
 * @param {{
 *   gate: { contentAllowed: () => boolean };
 *   relay: { submit: (mode: 'note' | 'task', text: string, captureId: string) => Promise<{ ok: boolean; error?: string }> };
 *   ensureMainRenderer: () => void;
 *   isQuitting: () => boolean;
 *   windowsClosing: () => boolean;
 *   getHints: () => { notesEncrypted: boolean };
 *   onQuitResume?: () => void;
 *   onQuitCancelled?: () => void;
 * }} deps ensureMainRenderer: makes sure a main window exists (created hidden when there is none).
 *   isQuitting: the app is quitting, so the window closes without asking.
 *   windowsClosing: the quit is closing the windows; one opened now would keep the app running.
 *   onQuitResume: quit again after a held quit was answered with a save or a discard.
 *   onQuitCancelled: a held quit was cancelled (Keep editing, a failed save, the window went away).
 */
function createQuickCaptureController(deps) {
  /** @type {BrowserWindow | null} */
  let win = null;
  /** The page (or a successful save) said the window may close. Reset for each new window. */
  let allowClose = false;
  /** Submits of the current window still waiting for the main renderer's answer. */
  let inFlight = 0;
  /** The page's box has text (reported by the page). Reset for each new window. */
  let hasText = false;
  /** A quit is held, waiting for the page's answer to "Save this note first?". */
  let quitHeld = false;

  function resumeQuit() {
    quitHeld = false;
    deps.onQuitResume?.();
  }

  /** The quick window's page stopped responding: it cannot answer a quit question. */
  let pageUnresponsive = false;

  function cancelHeldQuit() {
    if (!quitHeld) return;
    quitHeld = false;
    deps.onQuitCancelled?.();
  }

  function isOwnSender(sender) {
    return !!win && !win.isDestroyed() && sender === win.webContents;
  }

  /** @param {'note' | 'task'} mode */
  function open(mode) {
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
      return;
    }
    if (deps.windowsClosing()) return;
    win = new BrowserWindow({
      width: WINDOW_WIDTH,
      height: WINDOW_HEIGHT,
      minWidth: 360,
      minHeight: 200,
      title: t('Quick capture'),
      show: false,
      alwaysOnTop: true,
      fullscreenable: false,
      minimizable: false,
      maximizable: false,
      skipTaskbar: true,
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        spellcheck: true,
        devTools: !app.isPackaged,
      },
    });
    const own = win;
    allowClose = false;
    inFlight = 0;
    hasText = false;
    own.on('close', (event) => {
      if (win !== own || allowClose || deps.isQuitting()) return;
      event.preventDefault();
      // While a quit is held the page already shows its question; a frame close or ⌘W adds nothing.
      if (inFlight > 0 || quitHeld) return;
      try {
        own.webContents.send('quick-capture:close-requested');
      } catch {
        /* the page is gone; nothing to ask */
      }
    });
    // A page that crashed or hangs cannot answer a held quit; never keep the app from quitting for it.
    pageUnresponsive = false;
    const releaseHeldQuit = () => {
      if (win === own) cancelHeldQuit();
    };
    own.webContents.on('render-process-gone', releaseHeldQuit);
    own.webContents.on('unresponsive', () => {
      if (win === own) pageUnresponsive = true;
      releaseHeldQuit();
    });
    own.webContents.on('responsive', () => {
      if (win === own) pageUnresponsive = false;
    });
    own.on('closed', () => {
      if (win !== own) return;
      win = null;
      hasText = false;
      // Closed some other way while a quit waited for an answer: the app stays as it was.
      cancelHeldQuit();
    });
    // Local static page only: no navigation, no new windows.
    own.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    own.webContents.on('will-navigate', (event) => event.preventDefault());
    own.once('ready-to-show', () => {
      if (own.isDestroyed()) return;
      own.show();
      own.focus();
      if (process.platform === 'darwin') {
        // Opened from the menu bar while another app is active: bring Cadence forward so typing lands here.
        try {
          app.focus({ steal: true });
        } catch {
          /* focus is best effort */
        }
      }
    });
    own.loadFile(path.join(__dirname, 'index.html'), { query: { mode: mode === 'task' ? 'task' : 'note', ...pageLanguageQuery() } });
  }

  /** Closes without asking the page: after a successful save, or when the page said it may close. */
  function closeNow() {
    if (!win || win.isDestroyed()) return;
    allowClose = true;
    win.close();
  }

  /** The window has text that is not saved yet (and is not closing on its way out). */
  function hasUnsavedText() {
    return !!win && !win.isDestroyed() && !allowClose && hasText;
  }

  function bringToFront() {
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    if (process.platform === 'darwin') {
      try {
        app.focus({ steal: true });
      } catch {
        /* focus is best effort */
      }
    }
  }

  /**
   * Called from main's `before-quit`, before the main window flush. When the window holds unsaved text,
   * the quit is held: the window comes forward and the page asks what to do. Returns whether it held the
   * quit (the caller then prevents it). An empty box, or a page that cannot answer (crashed), never holds.
   * @returns {boolean}
   */
  function holdQuit() {
    if (!hasUnsavedText()) {
      quitHeld = false;
      return false;
    }
    const contents = win.webContents;
    if (!contents || contents.isDestroyed() || contents.isCrashed() || pageUnresponsive) {
      quitHeld = false;
      return false;
    }
    quitHeld = true;
    bringToFront();
    try {
      contents.send('quick-capture:quit-requested');
    } catch {
      quitHeld = false;
      return false;
    }
    return true;
  }

  /**
   * @param {import('electron').IpcMainInvokeEvent} event
   * @param {unknown} payload
   * @returns {Promise<{ ok: boolean; error?: string }>}
   */
  async function handleSubmit(event, payload) {
    if (!isOwnSender(event.sender)) return { ok: false, error: 'invalid' };
    const checked = validateQuickCaptureInput(payload);
    const refused = !checked.ok ? checked.error : deps.gate.contentAllowed() ? null : 'locked';
    if (refused) {
      // The page closes its quit question on any error, so a held quit must end here too.
      cancelHeldQuit();
      return { ok: false, error: refused };
    }
    const own = win;
    deps.ensureMainRenderer();
    inFlight += 1;
    let outcome;
    try {
      outcome = await deps.relay.submit(checked.mode, checked.text, checked.captureId);
    } catch {
      outcome = { ok: false, error: 'unavailable' };
    } finally {
      if (win === own) inFlight = Math.max(0, inFlight - 1);
    }
    // A quit held for this window waits for this save: success resumes it, failure cancels it.
    const quitWasHeld = quitHeld && win === own;
    if (outcome.ok) {
      if (quitWasHeld) quitHeld = false;
      // Answer first, then close; a reply to a closed window is simply dropped.
      setImmediate(() => {
        if (win === own) closeNow();
        if (quitWasHeld) deps.onQuitResume?.();
      });
      return { ok: true };
    }
    if (quitWasHeld) cancelHeldQuit();
    return { ok: false, error: outcome.error || 'failed' };
  }

  /** @param {import('electron').IpcMain} ipcMain */
  function registerIpc(ipcMain) {
    ipcMain.handle('quick-capture:submit', handleSubmit);
    // Yes/no facts for the page's hints; nothing while locked or signed out.
    ipcMain.handle('quick-capture:hints', (event) => {
      if (!isOwnSender(event.sender) || !deps.gate.contentAllowed()) return { notesEncrypted: false };
      return { notesEncrypted: deps.getHints().notesEncrypted === true };
    });
    // The page asks to close only when it may (empty box, or "Discard" chosen); never mid-submit.
    ipcMain.on('quick-capture:close', (event) => {
      if (isOwnSender(event.sender) && inFlight === 0) closeNow();
    });
    // Whether the box has text, so a quit can ask first. A yes/no only; never the text.
    ipcMain.on('quick-capture:text-state', (event, value) => {
      if (isOwnSender(event.sender)) hasText = value === true;
    });
    // The answer to a held quit (a save goes through 'quick-capture:submit').
    ipcMain.on('quick-capture:quit-choice', (event, choice) => {
      if (!isOwnSender(event.sender) || !quitHeld) return;
      if (choice === 'keep') {
        cancelHeldQuit();
        return;
      }
      if (choice === 'discard' && inFlight === 0) {
        hasText = false;
        quitHeld = false; // before closing: the 'closed' handler must not take this for a cancelled quit
        closeNow();
        resumeQuit();
      }
    });
  }

  return {
    open,
    registerIpc,
    holdQuit,
    hasUnsavedText,
    bringToFront,
    isQuitHeld: () => quitHeld,
    isOpen: () => !!win && !win.isDestroyed(),
  };
}

module.exports = { createQuickCaptureController };
