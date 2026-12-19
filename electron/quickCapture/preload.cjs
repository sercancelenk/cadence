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
  /** @returns {Promise<{ notesEncrypted: boolean }>} yes/no facts for hints; never any content. */
  getHints: () => ipcRenderer.invoke('quick-capture:hints'),
  platform: process.platform,
});
