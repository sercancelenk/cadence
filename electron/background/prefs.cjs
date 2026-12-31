'use strict';

const path = require('path');

/**
 * Background / menu bar preferences, stored in `reminder-background.json` under userData (the file the Linux
 * tray has always used). Settings only; no user content.
 *
 * Expand-only: keys this build does not know survive a save, and a key missing from the file takes its
 * default, so a file written by an older or newer build keeps working.
 */

const PREFS_FILENAME = 'reminder-background.json';
const DOCK_MODES = Object.freeze(['dockAndMenuBar', 'menuBarOnly', 'dockOnly']);

/**
 * @typedef {'dockAndMenuBar' | 'menuBarOnly' | 'dockOnly'} DockMode
 * @typedef {{
 *   launchAtLogin: boolean;
 *   hideToTrayOnClose: boolean;
 *   keepRunningOnClose: boolean;
 *   dockMode: DockMode;
 *   showFocusInMenu: boolean;
 *   openForAgents: boolean;
 * }} BackgroundPrefs
 */

/** @type {Readonly<BackgroundPrefs>} */
const DEFAULT_PREFS = Object.freeze({
  launchAtLogin: false,
  // Linux: hide to the tray on close (unchanged from the Linux-only module).
  hideToTrayOnClose: true,
  // macOS: hide the window on close and stay in the menu bar.
  keepRunningOnClose: true,
  dockMode: 'dockAndMenuBar',
  showFocusInMenu: true,
  // macOS: an assistant the user connected may open Cadence in the background (agentAccess/openForAgent.cjs).
  openForAgents: true,
});

/**
 * Known keys read with the same rules the Linux module used (`launchAtLogin === true`,
 * `hideToTrayOnClose !== false`); new keys fall back to their default when missing or of the wrong type.
 * @param {unknown} raw
 * @returns {BackgroundPrefs}
 */
function normalizePrefs(raw) {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? /** @type {Record<string, unknown>} */ (raw) : {};
  return {
    launchAtLogin: o.launchAtLogin === true,
    hideToTrayOnClose: o.hideToTrayOnClose !== false,
    keepRunningOnClose:
      typeof o.keepRunningOnClose === 'boolean' ? o.keepRunningOnClose : DEFAULT_PREFS.keepRunningOnClose,
    dockMode: typeof o.dockMode === 'string' && DOCK_MODES.includes(o.dockMode)
      ? /** @type {DockMode} */ (o.dockMode)
      : DEFAULT_PREFS.dockMode,
    showFocusInMenu: typeof o.showFocusInMenu === 'boolean' ? o.showFocusInMenu : DEFAULT_PREFS.showFocusInMenu,
    openForAgents: typeof o.openForAgents === 'boolean' ? o.openForAgents : DEFAULT_PREFS.openForAgents,
  };
}

/**
 * @param {typeof import('fs')} fsImpl
 * @param {string} filePath
 * @returns {{ prefs: BackgroundPrefs; raw: Record<string, unknown> }}
 *   `raw` is the file's object as read (unknown keys included), `{}` when the file is missing or unreadable.
 */
function loadPrefs(fsImpl, filePath) {
  /** @type {Record<string, unknown>} */
  let raw = {};
  try {
    const parsed = JSON.parse(fsImpl.readFileSync(filePath, 'utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) raw = parsed;
  } catch {
    raw = {};
  }
  return { prefs: normalizePrefs(raw), raw };
}

/**
 * Applies a partial change. Only known keys with the right type are taken; everything else is ignored.
 * @param {BackgroundPrefs} prefs
 * @param {unknown} partial
 * @returns {BackgroundPrefs}
 */
function applyPrefsPatch(prefs, partial) {
  const next = { ...prefs };
  if (!partial || typeof partial !== 'object') return next;
  const p = /** @type {Record<string, unknown>} */ (partial);
  if (typeof p.launchAtLogin === 'boolean') next.launchAtLogin = p.launchAtLogin;
  if (typeof p.hideToTrayOnClose === 'boolean') next.hideToTrayOnClose = p.hideToTrayOnClose;
  if (typeof p.keepRunningOnClose === 'boolean') next.keepRunningOnClose = p.keepRunningOnClose;
  if (typeof p.dockMode === 'string' && DOCK_MODES.includes(p.dockMode)) {
    next.dockMode = /** @type {DockMode} */ (p.dockMode);
  }
  if (typeof p.showFocusInMenu === 'boolean') next.showFocusInMenu = p.showFocusInMenu;
  if (typeof p.openForAgents === 'boolean') next.openForAgents = p.openForAgents;
  return next;
}

/**
 * Writes the file as the last read object with the known keys laid over it, so keys from other builds stay.
 * tmp + rename, so a crash mid-write leaves the old file whole.
 * @param {typeof import('fs')} fsImpl
 * @param {string} filePath
 * @param {Record<string, unknown>} raw
 * @param {BackgroundPrefs} prefs
 * @returns {{ ok: true; raw: Record<string, unknown> } | { ok: false; error: string }}
 */
function savePrefs(fsImpl, filePath, raw, prefs) {
  const merged = { ...raw, ...prefs };
  const tmp = `${filePath}.tmp`;
  try {
    fsImpl.mkdirSync(path.dirname(filePath), { recursive: true });
    fsImpl.writeFileSync(tmp, `${JSON.stringify(merged, null, 2)}\n`, 'utf8');
    fsImpl.renameSync(tmp, filePath);
    return { ok: true, raw: merged };
  } catch (err) {
    try {
      fsImpl.rmSync(tmp, { force: true });
    } catch {
      /* the tmp file may not exist */
    }
    return { ok: false, error: String(err) };
  }
}

module.exports = { PREFS_FILENAME, DOCK_MODES, DEFAULT_PREFS, normalizePrefs, loadPrefs, applyPrefsPatch, savePrefs };
