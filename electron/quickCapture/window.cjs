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
 */

const { app, BrowserWindow } = require('electron');
const path = require('path');

const { validateQuickCaptureInput } = require('./validation.cjs');

const WINDOW_WIDTH = 520;
const WINDOW_HEIGHT = 300;

/**
 * @param {{
 *   gate: { contentAllowed: () => boolean };
 *   relay: { submit: (mode: 'note' | 'task', text: string, captureId: string) => Promise<{ ok: boolean; error?: string }> };
 *   ensureMainRenderer: () => void;
 *   isQuitting: () => boolean;
 *   getHints: () => { notesEncrypted: boolean };
 * }} deps ensureMainRenderer: makes sure a main window exists (created hidden when there is none).
 *   isQuitting: the app is quitting, so the window closes without asking.
 */
function createQuickCaptureController(deps) {
  /** @type {BrowserWindow | null} */
  let win = null;
  /** The page (or a successful save) said the window may close. Reset for each new window. */
  let allowClose = false;
  /** Submits of the current window still waiting for the main renderer's answer. */
  let inFlight = 0;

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
    win = new BrowserWindow({
      width: WINDOW_WIDTH,
      height: WINDOW_HEIGHT,
      minWidth: 360,
      minHeight: 200,
      title: 'Quick capture',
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
    own.on('close', (event) => {
      if (win !== own || allowClose || deps.isQuitting()) return;
      event.preventDefault();
      if (inFlight > 0) return;
      try {
        own.webContents.send('quick-capture:close-requested');
      } catch {
        /* the page is gone; nothing to ask */
      }
    });
    own.on('closed', () => {
      if (win === own) win = null;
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
    own.loadFile(path.join(__dirname, 'index.html'), { query: { mode: mode === 'task' ? 'task' : 'note' } });
  }

  /** Closes without asking the page: after a successful save, or when the page said it may close. */
  function closeNow() {
    if (!win || win.isDestroyed()) return;
    allowClose = true;
    win.close();
  }

  /**
   * @param {import('electron').IpcMainInvokeEvent} event
   * @param {unknown} payload
   * @returns {Promise<{ ok: boolean; error?: string }>}
   */
  async function handleSubmit(event, payload) {
    if (!isOwnSender(event.sender)) return { ok: false, error: 'invalid' };
    const checked = validateQuickCaptureInput(payload);
    if (!checked.ok) return { ok: false, error: checked.error };
    if (!deps.gate.contentAllowed()) return { ok: false, error: 'locked' };
    const own = win;
    deps.ensureMainRenderer();
    inFlight += 1;
    let outcome;
    try {
      outcome = await deps.relay.submit(checked.mode, checked.text, checked.captureId);
    } finally {
      if (win === own) inFlight = Math.max(0, inFlight - 1);
    }
    if (outcome.ok) {
      // Answer first, then close; a reply to a closed window is simply dropped.
      setImmediate(() => {
        if (win === own) closeNow();
      });
      return { ok: true };
    }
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
  }

  return { open, registerIpc, isOpen: () => !!win && !win.isDestroyed() };
}

module.exports = { createQuickCaptureController };
