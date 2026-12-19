'use strict';

// Preload of a sticky note window. It exposes these calls and nothing else: the window never reads or writes
// workspace data. Main sends it a display model (or null to clear it) and checks every call against the note
// this window shows.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cadenceSticky', {
  /**
   * Content for this sticky: { noteId, model, revision, color, onTop }, or null when Cadence locked (the page
   * then drops everything it shows). Subscribing tells main the page is ready for it.
   * @param {(payload: unknown) => void} cb
   */
  onContent: (cb) => {
    if (typeof cb !== 'function') return;
    ipcRenderer.on('sticky:content', (_event, payload) => cb(payload ?? null));
    ipcRenderer.send('sticky:ready');
  },
  /**
   * Tick or untick one task. Answers { ok } or { ok: false, error }.
   * @param {{ noteId: string; taskIndex: number; checked: boolean; baseRevision: string | number }} payload
   */
  toggleTask: (payload) => ipcRenderer.invoke('sticky:toggle-task', payload),
  /** Open this note in the main window. Main uses the note this window shows. */
  openInCadence: () => ipcRenderer.send('sticky:open'),
  /** Remove this sticky from the desktop (the note itself stays). */
  unpin: () => ipcRenderer.send('sticky:unpin'),
  /** @param {string} color one of yellow, pink, blue, green, purple, gray */
  setColor: (color) => ipcRenderer.send('sticky:set-color', color),
  /** @param {boolean} onTop */
  setOnTop: (onTop) => ipcRenderer.send('sticky:set-on-top', onTop === true),
});
