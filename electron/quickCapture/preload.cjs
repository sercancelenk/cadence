'use strict';

// Preload of the quick capture window. It exposes these calls and nothing else: the window never reads or
// writes workspace data, it only hands text to the main process.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cadenceQuickCapture', {
  /** @param {{ mode: 'note' | 'task'; text: string; captureId: string }} payload */
  submit: (payload) => ipcRenderer.invoke('quick-capture:submit', payload),
  /** Close the window. The page calls this only once it may close (empty box, or the user chose Discard). */
  close: () => ipcRenderer.send('quick-capture:close'),
  /** The window frame or ⌘W asked to close; the page decides. @param {() => void} cb */
  onCloseRequested: (cb) => {
    if (typeof cb !== 'function') return;
    ipcRenderer.on('quick-capture:close-requested', () => cb());
  },
  /** Whether the box has text, so a quit can ask first. A yes/no only. @param {boolean} value */
  setHasText: (value) => ipcRenderer.send('quick-capture:text-state', value === true),
  /** Cadence is quitting and the box has text: the page asks what to do. @param {() => void} cb */
  onQuitRequested: (cb) => {
    if (typeof cb !== 'function') return;
    ipcRenderer.on('quick-capture:quit-requested', () => cb());
  },
  /** The answer to a held quit; a save goes through submit. @param {'discard' | 'keep'} choice */
  quitChoice: (choice) => {
    if (choice === 'discard' || choice === 'keep') ipcRenderer.send('quick-capture:quit-choice', choice);
  },
  /** @returns {Promise<{ notesEncrypted: boolean }>} yes/no facts for hints; never any content. */
  getHints: () => ipcRenderer.invoke('quick-capture:hints'),
  platform: process.platform,
});
