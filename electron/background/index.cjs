'use strict';

/**
 * Running in the background: the tray / menu bar icon, hide-on-close, the Dock icon and launch at login.
 *
 * Linux behaves exactly as the former electron/reminder/linuxBackground.cjs did (same tray menu, same
 * `launchAtLogin` / `hideToTrayOnClose` rules, same prefs file). macOS adds a menu bar icon whose menu is
 * built fresh on every click (electron/background/trayMenu.cjs), hide-on-close, and a Dock mode.
 *
 * Data safety: this module never touches workspace data. Hiding the main window keeps its renderer alive,
 * so nothing unsaved is dropped (the renderer also flushes on blur / visibilitychange). Quitting still goes
 * through main.cjs `before-quit` → `app:request-flush` → `finishAppQuit`, which calls `markQuitting()` before
 * `app.quit()`, so the close handler below lets the window close on the way out.
 */

const { app, BrowserWindow, Menu, Tray, nativeImage, autoUpdater } = require('electron');
const fs = require('fs');
const path = require('path');

const { PREFS_FILENAME, DEFAULT_PREFS, loadPrefs, applyPrefsPatch, savePrefs } = require('./prefs.cjs');
const { buildTrayMenuTemplate, buildLinuxTrayMenuTemplate, TRAY_ACTIONS } = require('./trayMenu.cjs');

/** @typedef {import('./prefs.cjs').BackgroundPrefs} BackgroundPrefs */
/** @typedef {import('./trayMenu.cjs').TrayMenuState} TrayMenuState */

const IS_LINUX = process.platform === 'linux';
const IS_MAC = process.platform === 'darwin';

/** @type {Tray | null} */
let tray = null;
let isQuitting = false;
/** An update install is closing the windows one by one; no `before-quit` was asked yet. */
let closingForUpdate = false;
/** @type {BackgroundPrefs} */
let prefs = { ...DEFAULT_PREFS };
/** @type {Record<string, unknown>} */
let rawPrefs = {};
let openedAtLogin = false;
/** @type {{ showMainWindow: () => void; requestQuit: () => void; onTrayAction: (action: string, payload?: { itemId: string }) => void; getMenuState: () => TrayMenuState; isMainWindowVisible: () => boolean } | null} */
let handlers = null;

function prefsPath() {
  return path.join(app.getPath('userData'), PREFS_FILENAME);
}

function readPrefsFromDisk() {
  const loaded = loadPrefs(fs, prefsPath());
  prefs = loaded.prefs;
  rawPrefs = loaded.raw;
}

/** @returns {{ ok: boolean; error?: string }} */
function writePrefsToDisk() {
  const result = savePrefs(fs, prefsPath(), rawPrefs, prefs);
  if (result.ok) {
    rawPrefs = result.raw;
    return { ok: true };
  }
  console.warn('[cadence] background prefs save failed', result.error);
  return { ok: false, error: result.error };
}

function applyLaunchAtLogin() {
  try {
    if (IS_MAC) {
      // `openAsHidden` is deprecated and ignored on macOS 13+ (Electron 41 typings); a launch at login is
      // detected with `wasOpenedAtLogin` instead (see shouldStartHidden).
      app.setLoginItemSettings({ openAtLogin: prefs.launchAtLogin });
      return;
    }
    // Linux: the call the Linux-only module made, unchanged.
    app.setLoginItemSettings({
      openAtLogin: prefs.launchAtLogin,
      openAsHidden: prefs.launchAtLogin && prefs.hideToTrayOnClose,
    });
  } catch (err) {
    console.warn('[cadence] setLoginItemSettings failed', err);
  }
}

/** @returns {boolean | undefined} true when macOS waits for the user to allow the login item. */
function loginItemNeedsApproval() {
  if (!IS_MAC) return undefined;
  try {
    return app.getLoginItemSettings().status === 'requires-approval';
  } catch {
    return undefined;
  }
}

function findResource(fileName) {
  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, 'build', fileName) : null,
    path.join(__dirname, '..', '..', 'build', fileName),
    path.join(app.getAppPath(), 'build', fileName),
  ];
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function createLinuxTray() {
  if (tray || !IS_LINUX) return;
  const icon = findResource('icon.png');
  if (!icon) {
    console.warn('[cadence] tray icon missing — background reminders need build/icon.png');
    return;
  }
  tray = new Tray(icon);
  tray.setToolTip('Cadence');
  tray.setContextMenu(
    Menu.buildFromTemplate(
      buildLinuxTrayMenuTemplate((action) => {
        if (action === TRAY_ACTIONS.QUIT) handlers?.requestQuit();
        else handlers?.showMainWindow();
      }),
    ),
  );
  tray.on('click', () => handlers?.showMainWindow());
}

function popUpMacMenu() {
  if (!tray || !handlers) return;
  const h = handlers;
  // Built on every click from the current gate state, so a locked app never shows content from before.
  const template = buildTrayMenuTemplate(h.getMenuState(), (action, payload) => h.onTrayAction(action, payload));
  tray.popUpContextMenu(Menu.buildFromTemplate(template));
}

function createMacTray() {
  if (tray || !IS_MAC || prefs.dockMode === 'dockOnly') return;
  const iconPath = findResource('trayTemplate.png');
  const image = iconPath ? nativeImage.createFromPath(iconPath) : null;
  if (!image || image.isEmpty()) {
    // Without an icon there is no way back to a hidden window, so hide-on-close stays off (trayActive false).
    console.warn('[cadence] menu bar icon missing — build/trayTemplate.png');
    return;
  }
  image.setTemplateImage(true);
  tray = new Tray(image);
  tray.setToolTip('Cadence');
  // No setContextMenu: it would show a menu built earlier. Both clicks build it fresh.
  tray.on('click', popUpMacMenu);
  tray.on('right-click', popUpMacMenu);
}

function showDock() {
  if (!IS_MAC || !app.dock) return;
  try {
    if (app.dock.isVisible()) return;
    Promise.resolve(app.dock.show()).catch((err) => console.warn('[cadence] app.dock.show failed', err));
  } catch (err) {
    console.warn('[cadence] app.dock.show failed', err);
  }
}

function hideDock() {
  if (!IS_MAC || !app.dock) return;
  try {
    if (!app.dock.isVisible()) return;
    app.dock.hide();
  } catch (err) {
    console.warn('[cadence] app.dock.hide failed', err);
  }
}

/** "Menu bar only" hides the Dock icon while the main window is away, and only while the menu bar icon exists. */
function hidesDockWithoutWindow() {
  return IS_MAC && prefs.dockMode === 'menuBarOnly' && tray !== null;
}

/**
 * Sets the Dock for the main window's state, at start and when the Dock mode changes. Window events do not
 * drive it: only our own transitions do (close-to-hide, window closed, revealDockThen).
 */
function syncDockToWindow(mainWindowVisible) {
  if (!IS_MAC) return;
  if (prefs.dockMode === 'menuBarOnly' && tray) {
    if (mainWindowVisible) showDock();
    else hideDock();
  } else {
    showDock();
  }
}

/**
 * @param {{ showMainWindow: () => void; requestQuit: () => void; onTrayAction: (action: string, payload?: { itemId: string }) => void; getMenuState: () => TrayMenuState; isMainWindowVisible: () => boolean }} h
 */
function initBackground(h) {
  if (!IS_LINUX && !IS_MAC) return;
  handlers = h;
  readPrefsFromDisk();
  if (IS_LINUX) {
    applyLaunchAtLogin();
    createLinuxTray();
    return;
  }
  try {
    openedAtLogin = app.getLoginItemSettings().wasOpenedAtLogin === true;
  } catch {
    openedAtLogin = false;
  }
  createMacTray();
  // quitAndInstall closes every window before `before-quit` (Electron autoUpdater docs); without this the
  // hide-on-close handler would keep the window open and the update would never install.
  try {
    autoUpdater?.on?.('before-quit-for-update', () => {
      // Electron says this twice: before it closes the windows, and again once none is left.
      closingForUpdate = BrowserWindow.getAllWindows().length > 0;
      markQuitting();
    });
    // If the install fails after that, the main window can be opened again from the Dock.
    app.on('window-all-closed', () => {
      closingForUpdate = false;
    });
  } catch (err) {
    console.warn('[cadence] autoUpdater listener failed', err);
  }
}

/** macOS: opened by launch at login with the menu bar icon in place → start with the window hidden. */
function shouldStartHidden() {
  return IS_MAC && openedAtLogin && tray !== null;
}

/** Call once after initBackground, with whether the main window will be shown at start. */
function applyInitialDock(windowWillShow) {
  if (!IS_MAC) return;
  syncDockToWindow(windowWillShow);
}

/**
 * Shows the Dock icon if it is hidden, then runs `then` (show and focus the main window). On macOS a window
 * shown before `app.dock.show()` resolves may not come to the front, so the window waits for it. When the
 * Dock is already visible, or off macOS, `then` runs at once.
 * @param {() => void} then
 */
function revealDockThen(then) {
  if (!IS_MAC || !app.dock) {
    then();
    return;
  }
  let shown;
  try {
    if (app.dock.isVisible()) {
      then();
      return;
    }
    shown = Promise.resolve(app.dock.show());
  } catch (err) {
    console.warn('[cadence] app.dock.show failed', err);
    then();
    return;
  }
  shown.then(
    () => then(),
    (err) => {
      console.warn('[cadence] app.dock.show failed', err);
      then();
    },
  );
}

function shouldHideOnClose() {
  if (isQuitting) return false;
  if (IS_LINUX) return prefs.hideToTrayOnClose;
  if (IS_MAC) return tray !== null && prefs.dockMode !== 'dockOnly' && prefs.keepRunningOnClose;
  return false;
}

/**
 * @param {import('electron').BrowserWindow} win
 */
function attachWindowCloseHandler(win) {
  if (!IS_LINUX && !IS_MAC) return;
  win.on('close', (event) => {
    if (!shouldHideOnClose()) return;
    event.preventDefault();
    win.hide();
    if (hidesDockWithoutWindow()) hideDock();
  });
  // Minimize and other hide/show events leave the Dock alone; only closing the window takes it away.
  win.on('closed', () => {
    if (hidesDockWithoutWindow()) hideDock();
  });
}

/**
 * The "Open/hide Cadence" shortcut hides the main window the way closing it does in the background: the
 * window (and its renderer) stays, and in "menu bar only" mode the Dock icon goes too.
 *
 * macOS: hiding a window alone leaves Cadence the active app with no window, so keystrokes go nowhere. When no
 * other Cadence window is visible (quick capture), `app.hide()` hides the app as ⌘H does and macOS gives focus
 * back to the app used before. With quick capture visible the app stays active, so that window keeps focus.
 * @param {import('electron').BrowserWindow} win
 * @param {() => boolean} [isOtherWindowVisible] whether another Cadence window is visible; when missing, or when
 *   it throws, it counts as visible (the app is not hidden)
 */
function hideWindowToBackground(win, isOtherWindowVisible) {
  win.hide();
  if (hidesDockWithoutWindow()) hideDock();
  if (!IS_MAC || typeof app.hide !== 'function') return;
  let otherVisible = true;
  try {
    otherVisible = typeof isOtherWindowVisible !== 'function' || isOtherWindowVisible() !== false;
  } catch (err) {
    console.warn('[cadence] window visibility check failed', err);
    otherVisible = true;
  }
  if (otherVisible) return;
  try {
    app.hide();
  } catch (err) {
    console.warn('[cadence] app.hide failed', err);
  }
}

function markQuitting() {
  isQuitting = true;
}

/** Whether a quit is under way (`markQuitting` was called and not cancelled since). */
function isQuittingNow() {
  return isQuitting;
}

/** Whether an update install is closing the windows right now. */
function isClosingForUpdate() {
  return closingForUpdate;
}

/**
 * A quit was cancelled (a page's beforeunload kept the main window open): hide-on-close works again, and the
 * tray, destroyed on the way out, comes back. The caller shows the window (through revealDockThen).
 */
function cancelQuitting() {
  isQuitting = false;
  closingForUpdate = false;
  if (tray) return;
  if (IS_LINUX) createLinuxTray();
  else if (IS_MAC) createMacTray();
}

/** Linux: the tray keeps the app alive when every window is closed (`window-all-closed`). */
function isActive() {
  return IS_LINUX && tray !== null;
}

function destroyTray() {
  if (tray) {
    tray.destroy();
    tray = null;
  }
}

/** Legacy `reminder:status` fields (Linux). @returns {{ backgroundMode: boolean; launchAtLogin: boolean; hideToTrayOnClose: boolean }} */
function getBackgroundStatus() {
  return {
    backgroundMode: isActive(),
    launchAtLogin: prefs.launchAtLogin,
    hideToTrayOnClose: prefs.hideToTrayOnClose,
  };
}

/**
 * Legacy `reminder:setBackgroundSettings` (Linux only), unchanged.
 * @param {{ launchAtLogin?: boolean; hideToTrayOnClose?: boolean }} partial
 */
function setBackgroundSettings(partial) {
  if (!IS_LINUX) {
    return { ok: false, error: 'unsupported-platform' };
  }
  prefs = applyPrefsPatch(prefs, {
    launchAtLogin: partial?.launchAtLogin,
    hideToTrayOnClose: partial?.hideToTrayOnClose,
  });
  writePrefsToDisk();
  applyLaunchAtLogin();
  return { ok: true, ...getBackgroundStatus() };
}

/**
 * `background:get`. On Linux `keepRunningOnClose` reads and writes the existing `hideToTrayOnClose`, so one
 * toggle works on both platforms; `dockMode` and `showFocusInMenu` have no effect there.
 */
function getSettings() {
  const supported = IS_LINUX || IS_MAC;
  /** @type {Record<string, unknown>} */
  const out = {
    platform: process.platform,
    supported,
    trayActive: tray !== null,
    keepRunningOnClose: IS_LINUX ? prefs.hideToTrayOnClose : prefs.keepRunningOnClose,
    launchAtLogin: prefs.launchAtLogin,
    dockMode: prefs.dockMode,
    showFocusInMenu: prefs.showFocusInMenu,
  };
  const approval = loginItemNeedsApproval();
  if (approval !== undefined) out.loginItemNeedsApproval = approval;
  return out;
}

/**
 * `background:set`.
 * @param {unknown} partial
 */
function setSettings(partial) {
  if (!IS_LINUX && !IS_MAC) return { ok: false, error: 'unsupported-platform', ...getSettings() };
  const p = partial && typeof partial === 'object' ? /** @type {Record<string, unknown>} */ (partial) : {};
  const before = prefs;
  const patch = IS_LINUX
    ? {
        launchAtLogin: p.launchAtLogin,
        hideToTrayOnClose: p.keepRunningOnClose,
        dockMode: p.dockMode,
        showFocusInMenu: p.showFocusInMenu,
      }
    : {
        launchAtLogin: p.launchAtLogin,
        keepRunningOnClose: p.keepRunningOnClose,
        dockMode: p.dockMode,
        showFocusInMenu: p.showFocusInMenu,
        openForAgents: p.openForAgents,
      };
  prefs = applyPrefsPatch(prefs, patch);
  const saved = writePrefsToDisk();
  // Linux re-applies on every change, as the legacy setter did (`openAsHidden` follows hideToTrayOnClose).
  if (IS_LINUX || prefs.launchAtLogin !== before.launchAtLogin) applyLaunchAtLogin();
  if (IS_MAC && prefs.dockMode !== before.dockMode) {
    if (prefs.dockMode === 'dockOnly') destroyTray();
    else createMacTray();
    syncDockToWindow(handlers ? handlers.isMainWindowVisible() : true);
  }
  return { ok: saved.ok, ...(saved.ok ? {} : { error: 'save-failed' }), ...getSettings() };
}

function getPrefs() {
  return { ...prefs };
}

module.exports = {
  initBackground,
  shouldStartHidden,
  applyInitialDock,
  attachWindowCloseHandler,
  hideWindowToBackground,
  markQuitting,
  isQuittingNow,
  isClosingForUpdate,
  cancelQuitting,
  revealDockThen,
  isActive,
  destroyTray,
  getBackgroundStatus,
  setBackgroundSettings,
  getSettings,
  setSettings,
  getPrefs,
};
