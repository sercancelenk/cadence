'use strict';

// Preload of the quick capture window. It exposes two calls and nothing else: the window never reads or
// writes workspace data, it only hands text to the main process.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cadenceQuickCapture', {
  /** @param {{ mode: 'note' | 'task'; text: string }} payload */
  submit: (payload) => ipcRenderer.invoke('quick-capture:submit', payload),
  close: () => ipcRenderer.send('quick-capture:close'),
  platform: process.platform,
});
