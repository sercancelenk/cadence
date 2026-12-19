'use strict';

/**
 * What a pressed shortcut does, with the lock rules, as pure functions so tests can check them without
 * Electron. electron/main.cjs passes the real window and quick capture functions in.
 *
 * Lock rule (same as the menu bar menu, electron/main.cjs handleTrayAction): anything that shows or accepts
 * content runs only while the lock gate allows content; otherwise the main window comes forward, where the
 * lock screen or sign-in is.
 */

const { APP_SHORTCUTS } = require('./keymapDefaults.cjs');

const APP_COMMAND_IDS = Object.freeze(APP_SHORTCUTS.map((e) => e.id));

/**
 * @typedef {{
 *   contentAllowed: () => boolean;
 *   openQuickCapture: (kind: 'note' | 'task') => void;
 *   showMainWindow: () => void;
 *   hideMainWindow: () => void;
 *   isMainWindowFrontmost: () => boolean;
 *   openPath: (routePath: string) => void;
 *   toggleStickies?: () => 'locked' | 'shown' | 'hidden' | 'unsupported';
 * }} GlobalActionDeps
 */

/**
 * @param {string} id a global shortcut id
 * @param {GlobalActionDeps} deps
 */
function runGlobalShortcutAction(id, deps) {
  switch (id) {
    case 'quickNote':
    case 'newTask':
      if (deps.contentAllowed()) deps.openQuickCapture(id === 'newTask' ? 'task' : 'note');
      else deps.showMainWindow();
      return;
    case 'toggleCadence':
      // The window shows its own lock screen, so no gate here.
      if (deps.isMainWindowFrontmost()) deps.hideMainWindow();
      else deps.showMainWindow();
      return;
    case 'todayFocus':
      if (deps.contentAllowed()) deps.openPath('/planning');
      else deps.showMainWindow();
      return;
    case 'toggleStickies':
      // Sticky notes show content: while locked or signed out the main window comes forward instead.
      if (!deps.contentAllowed() || typeof deps.toggleStickies !== 'function') {
        deps.showMainWindow();
        return;
      }
      if (deps.toggleStickies() === 'locked') deps.showMainWindow();
      return;
    default:
  }
}

/**
 * An app menu item was chosen: bring the main window forward, and pass the command to its renderer only
 * while content is allowed (the renderer also ignores it unless its own lock phase is open).
 * @param {string} id
 * @param {{ contentAllowed: () => boolean; showMainWindow: () => void; send: (id: string) => void }} deps
 */
function dispatchAppCommand(id, deps) {
  if (!APP_COMMAND_IDS.includes(id)) return;
  deps.showMainWindow();
  if (deps.contentAllowed()) deps.send(id);
}

module.exports = { APP_COMMAND_IDS, runGlobalShortcutAction, dispatchAppCommand };
