'use strict';

/**
 * The quick capture window: a small always-on-top window for one note or task.
 *
 * Single writer: this window never touches workspace data. Its text goes to the main process, which checks
 * it again and relays it to the main window's renderer (electron/quickCapture/relay.cjs); that renderer
 * creates the note or task through AppDataContext and answers. The window closes only when that answer is
 * a success, so a failure never loses the text.
 */

const { app, BrowserWindow } = require('electron');
const path = require('path');

const { validateQuickCaptureInput } = require('./validation.cjs');

const WINDOW_WIDTH = 520;
const WINDOW_HEIGHT = 300;

/**
 * @param {{
 *   gate: { contentAllowed: () => boolean };
 *   relay: { submit: (mode: 'note' | 'task', text: string) => Promise<{ ok: boolean; error?: string }> };
 *   ensureMainRenderer: () => void;
 * }} deps ensureMainRenderer: makes sure a main window exists (created hidden when there is none).
 */
function createQuickCaptureController(deps) {
  /** @type {BrowserWindow | null} */
  let win = null;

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
      },
    });
    const own = win;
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

  function close() {
    if (win && !win.isDestroyed()) win.close();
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
    deps.ensureMainRenderer();
    const outcome = await deps.relay.submit(checked.mode, checked.text);
    if (outcome.ok) {
      // Answer first, then close; a reply to a closed window is simply dropped.
      setImmediate(close);
      return { ok: true };
    }
    return { ok: false, error: outcome.error || 'failed' };
  }

  /** @param {import('electron').IpcMain} ipcMain */
  function registerIpc(ipcMain) {
    ipcMain.handle('quick-capture:submit', handleSubmit);
    ipcMain.on('quick-capture:close', (event) => {
      if (isOwnSender(event.sender)) close();
    });
  }

  return { open, close, registerIpc, isOpen: () => !!win && !win.isDestroyed() };
}

module.exports = { createQuickCaptureController };
