import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import Module, { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Drives electron/background/index.cjs against a fake Electron, as macOS and as Linux, to check what the
 * pure tests cannot: hide-on-close against the quit path, the Dock in "menu bar only" mode, the tray menu
 * being built fresh per click, and the legacy Linux setters.
 */

const require = createRequire(import.meta.url);
const MODULE_PATH = require.resolve('./index.cjs');

class FakeTray extends EventEmitter {
  static instances: FakeTray[] = [];
  destroyed = false;
  contextMenu: unknown = null;
  popped: unknown[] = [];
  constructor(public image: unknown) {
    super();
    FakeTray.instances.push(this);
  }
  setToolTip() {}
  setContextMenu(menu: unknown) {
    this.contextMenu = menu;
  }
  popUpContextMenu(menu: unknown) {
    this.popped.push(menu);
  }
  destroy() {
    this.destroyed = true;
  }
}

class FakeWindow extends EventEmitter {
  visible = true;
  destroyed = false;
  hide() {
    this.visible = false;
    this.emit('hide');
  }
  show() {
    this.visible = true;
    this.emit('show');
  }
  /** Mimics BrowserWindow.close(): 'close' can be prevented, otherwise the window is destroyed. */
  close() {
    let prevented = false;
    this.emit('close', { preventDefault: () => { prevented = true; } });
    if (prevented) return false;
    this.destroyed = true;
    this.visible = false;
    this.emit('closed');
    return true;
  }
}

type BackgroundModule = {
  initBackground: (h: Record<string, unknown>) => void;
  shouldStartHidden: () => boolean;
  applyInitialDock: (show: boolean) => void;
  attachWindowCloseHandler: (win: FakeWindow) => void;
  hideWindowToBackground: (win: FakeWindow, isOtherWindowVisible?: () => boolean) => void;
  markQuitting: () => void;
  isQuittingNow: () => boolean;
  isClosingForUpdate: () => boolean;
  cancelQuitting: () => void;
  revealDockThen: (then: () => void) => void;
  isActive: () => boolean;
  destroyTray: () => void;
  getBackgroundStatus: () => Record<string, unknown>;
  setBackgroundSettings: (p: Record<string, unknown>) => Record<string, unknown>;
  getSettings: () => Record<string, unknown>;
  setSettings: (p: unknown) => Record<string, unknown>;
  getPrefs: () => Record<string, unknown>;
};

let userDataDir: string;
let dockVisible: boolean;
let appHideCalls: number;
/** When set, app.dock.show() resolves only when the test calls it. */
let holdDockShow: (() => void) | null;
let dockShowHeld: boolean;
let loginItem: { wasOpenedAtLogin: boolean; status: string; openAtLogin: boolean };
const setLoginCalls: unknown[] = [];
const autoUpdater = new EventEmitter();
const app = new EventEmitter();
let openWindows: unknown[];
const originalLoad = (Module as unknown as { _load: Function })._load;
const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!;

function fakeElectron() {
  return {
    app: Object.assign(app, {
      getPath: () => userDataDir,
      getAppPath: () => path.join(__dirname, '..', '..'),
      setLoginItemSettings: (s: unknown) => setLoginCalls.push(s),
      getLoginItemSettings: () => loginItem,
      hide: () => {
        appHideCalls += 1;
      },
      dock: {
        hide: () => {
          dockVisible = false;
        },
        show: () => {
          if (dockShowHeld) {
            return new Promise<void>((resolve) => {
              holdDockShow = () => {
                dockVisible = true;
                resolve();
              };
            });
          }
          dockVisible = true;
          return Promise.resolve();
        },
        isVisible: () => dockVisible,
      },
    }),
    BrowserWindow: { getAllWindows: () => openWindows },
    Menu: { buildFromTemplate: (template: unknown[]) => ({ template }) },
    Tray: FakeTray,
    nativeImage: {
      createFromPath: (p: string) => ({ path: p, isEmpty: () => false, setTemplateImage: vi.fn() }),
    },
    autoUpdater,
  };
}

function load(platform: 'darwin' | 'linux'): BackgroundModule {
  Object.defineProperty(process, 'platform', { value: platform });
  delete require.cache[MODULE_PATH];
  const stub = fakeElectron();
  (Module as unknown as { _load: Function })._load = function patched(request: string, ...rest: unknown[]) {
    if (request === 'electron') return stub;
    return originalLoad.call(this, request, ...rest);
  };
  try {
    return require('./index.cjs') as BackgroundModule;
  } finally {
    (Module as unknown as { _load: Function })._load = originalLoad;
  }
}

function makeHandlers(overrides: Record<string, unknown> = {}) {
  return {
    showMainWindow: vi.fn(),
    requestQuit: vi.fn(),
    onTrayAction: vi.fn(),
    getMenuState: vi.fn(() => ({ signedIn: true, contentAllowed: false, showFocusInMenu: true, focusItems: [] })),
    isMainWindowVisible: vi.fn(() => true),
    ...overrides,
  };
}

const prefsFile = () => path.join(userDataDir, 'reminder-background.json');

beforeEach(() => {
  userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-bg-'));
  dockVisible = true;
  appHideCalls = 0;
  dockShowHeld = false;
  holdDockShow = null;
  loginItem = { wasOpenedAtLogin: false, status: 'enabled', openAtLogin: false };
  setLoginCalls.length = 0;
  FakeTray.instances = [];
  autoUpdater.removeAllListeners();
  app.removeAllListeners();
  openWindows = [{}];
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  Object.defineProperty(process, 'platform', originalPlatform);
  delete require.cache[MODULE_PATH];
  fs.rmSync(userDataDir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe('background on macOS', () => {
  it('creates a template-image menu bar icon whose menu is built on every click', () => {
    const bg = load('darwin');
    const h = makeHandlers();
    bg.initBackground(h);
    expect(FakeTray.instances).toHaveLength(1);
    const tray = FakeTray.instances[0];
    expect(String((tray.image as { path: string }).path)).toMatch(/trayTemplate\.png$/);
    expect(tray.contextMenu).toBeNull();
    tray.emit('click');
    h.getMenuState.mockReturnValue({ signedIn: true, contentAllowed: true, showFocusInMenu: false, focusItems: [] });
    tray.emit('right-click');
    expect(h.getMenuState).toHaveBeenCalledTimes(2);
    const first = (tray.popped[0] as { template: { label?: string }[] }).template.map((i) => i.label);
    const second = (tray.popped[1] as { template: { label?: string }[] }).template.map((i) => i.label);
    expect(first[0]).toBe('Cadence is locked');
    expect(second[0]).toBe('Quick note…');
  });

  it('hides the window on close, and lets it close once quitting', () => {
    const bg = load('darwin');
    bg.initBackground(makeHandlers());
    const win = new FakeWindow();
    bg.attachWindowCloseHandler(win);
    expect(win.close()).toBe(false);
    expect(win.visible).toBe(false);
    expect(win.destroyed).toBe(false);
    bg.markQuitting();
    expect(win.close()).toBe(true);
    expect(win.destroyed).toBe(true);
  });

  it('lets the window close for an update install (before-quit-for-update)', () => {
    const bg = load('darwin');
    bg.initBackground(makeHandlers());
    const win = new FakeWindow();
    bg.attachWindowCloseHandler(win);
    autoUpdater.emit('before-quit-for-update');
    expect(win.close()).toBe(true);
  });

  it('says that an update install is closing the windows until they are gone or the quit is cancelled', () => {
    const bg = load('darwin');
    bg.initBackground(makeHandlers());
    bg.markQuitting(); // an ordinary quit still saving: its windows stay open until it is agreed
    expect(bg.isClosingForUpdate()).toBe(false);
    autoUpdater.emit('before-quit-for-update');
    expect(bg.isClosingForUpdate()).toBe(true);
    bg.cancelQuitting();
    expect(bg.isClosingForUpdate()).toBe(false);
    autoUpdater.emit('before-quit-for-update');
    openWindows = [];
    app.emit('window-all-closed');
    expect(bg.isClosingForUpdate()).toBe(false);
    autoUpdater.emit('before-quit-for-update'); // Electron repeats it with no window left
    expect(bg.isClosingForUpdate()).toBe(false);
  });

  it('closes the window as today when keepRunningOnClose is off or in Dock-only mode', () => {
    fs.writeFileSync(prefsFile(), JSON.stringify({ keepRunningOnClose: false }));
    const bg = load('darwin');
    bg.initBackground(makeHandlers());
    const win = new FakeWindow();
    bg.attachWindowCloseHandler(win);
    expect(win.close()).toBe(true);

    fs.writeFileSync(prefsFile(), JSON.stringify({ dockMode: 'dockOnly' }));
    const bg2 = load('darwin');
    FakeTray.instances = [];
    bg2.initBackground(makeHandlers());
    expect(FakeTray.instances).toHaveLength(0);
    const win2 = new FakeWindow();
    bg2.attachWindowCloseHandler(win2);
    expect(win2.close()).toBe(true);
  });

  it('menu bar only: closing to the menu bar hides the Dock icon; window show/hide events do not move it', () => {
    fs.writeFileSync(prefsFile(), JSON.stringify({ dockMode: 'menuBarOnly' }));
    const bg = load('darwin');
    bg.initBackground(makeHandlers());
    const win = new FakeWindow();
    bg.attachWindowCloseHandler(win);
    // A minimize (or any other hide) is not ours: the Dock stays.
    win.hide();
    expect(dockVisible).toBe(true);
    win.show();
    win.close();
    expect(dockVisible).toBe(false);
    // Showing the window by some other route does not bring the Dock back either; revealDockThen does.
    win.show();
    expect(dockVisible).toBe(false);
  });

  it('hideWindowToBackground (Open/hide Cadence shortcut) hides the window; Dock goes only in menu bar only', () => {
    fs.writeFileSync(prefsFile(), JSON.stringify({ dockMode: 'menuBarOnly' }));
    const bg = load('darwin');
    bg.initBackground(makeHandlers());
    const win = new FakeWindow();
    bg.hideWindowToBackground(win);
    expect(win.visible).toBe(false);
    expect(win.destroyed).toBe(false);
    expect(dockVisible).toBe(false);

    dockVisible = true;
    fs.writeFileSync(prefsFile(), JSON.stringify({ dockMode: 'dockAndMenuBar' }));
    const bg2 = load('darwin');
    bg2.initBackground(makeHandlers());
    const win2 = new FakeWindow();
    bg2.hideWindowToBackground(win2);
    expect(win2.visible).toBe(false);
    expect(dockVisible).toBe(true);
  });

  it('hideWindowToBackground hides the app (focus returns to the previous app) only when no other Cadence window is visible', () => {
    for (const dockMode of ['menuBarOnly', 'dockAndMenuBar']) {
      fs.writeFileSync(prefsFile(), JSON.stringify({ dockMode }));
      dockVisible = true;
      appHideCalls = 0;
      const bg = load('darwin');
      bg.initBackground(makeHandlers());
      const win = new FakeWindow();
      bg.hideWindowToBackground(win, () => false);
      expect(win.visible, dockMode).toBe(false);
      expect(appHideCalls, dockMode).toBe(1);
      // The Dock rule is unchanged: only menu bar only takes the icon away.
      expect(dockVisible, dockMode).toBe(dockMode !== 'menuBarOnly');

      // Quick capture visible: the app stays active so that window keeps focus.
      const win2 = new FakeWindow();
      bg.hideWindowToBackground(win2, () => true);
      expect(win2.visible).toBe(false);
      expect(appHideCalls, dockMode).toBe(1);
    }
  });

  it('hideWindowToBackground does not hide the app when the visibility check is missing or throws', () => {
    const bg = load('darwin');
    bg.initBackground(makeHandlers());
    bg.hideWindowToBackground(new FakeWindow());
    bg.hideWindowToBackground(new FakeWindow(), () => {
      throw new Error('boom');
    });
    expect(appHideCalls).toBe(0);
  });

  it('menu bar only: the main window closing for good hides the Dock icon', () => {
    fs.writeFileSync(prefsFile(), JSON.stringify({ dockMode: 'menuBarOnly', keepRunningOnClose: false }));
    const bg = load('darwin');
    bg.initBackground(makeHandlers());
    const win = new FakeWindow();
    bg.attachWindowCloseHandler(win);
    expect(win.close()).toBe(true);
    expect(dockVisible).toBe(false);
  });

  it('Dock and menu bar: closing to the menu bar keeps the Dock icon', () => {
    const bg = load('darwin');
    bg.initBackground(makeHandlers());
    const win = new FakeWindow();
    bg.attachWindowCloseHandler(win);
    win.close();
    expect(win.visible).toBe(false);
    expect(dockVisible).toBe(true);
  });

  it('revealDockThen shows the window only after app.dock.show() resolves', async () => {
    const bg = load('darwin');
    bg.initBackground(makeHandlers());
    dockVisible = false;
    dockShowHeld = true;
    const then = vi.fn();
    bg.revealDockThen(then);
    await Promise.resolve();
    expect(then).not.toHaveBeenCalled();
    holdDockShow!();
    await vi.waitFor(() => expect(then).toHaveBeenCalledTimes(1));
    expect(dockVisible).toBe(true);

    // Already visible: at once.
    const now = vi.fn();
    bg.revealDockThen(now);
    expect(now).toHaveBeenCalledTimes(1);
  });

  it('a cancelled quit restores hide-on-close and recreates the menu bar icon', () => {
    const bg = load('darwin');
    bg.initBackground(makeHandlers());
    const win = new FakeWindow();
    bg.attachWindowCloseHandler(win);
    bg.markQuitting();
    bg.destroyTray();
    expect(bg.isQuittingNow()).toBe(true);
    expect(bg.getSettings()).toMatchObject({ trayActive: false });

    bg.cancelQuitting();
    expect(bg.isQuittingNow()).toBe(false);
    expect(FakeTray.instances).toHaveLength(2);
    expect(FakeTray.instances[1].destroyed).toBe(false);
    expect(bg.getSettings()).toMatchObject({ trayActive: true });
    expect(win.close()).toBe(false); // hides again instead of closing
    expect(win.destroyed).toBe(false);
  });

  it('a cancelled quit in Dock-only mode creates no menu bar icon', () => {
    fs.writeFileSync(prefsFile(), JSON.stringify({ dockMode: 'dockOnly' }));
    const bg = load('darwin');
    bg.initBackground(makeHandlers());
    bg.markQuitting();
    bg.cancelQuitting();
    expect(FakeTray.instances).toHaveLength(0);
    expect(bg.isQuittingNow()).toBe(false);
  });

  it('starts hidden only when opened at login with the menu bar icon in place', () => {
    loginItem.wasOpenedAtLogin = true;
    fs.writeFileSync(prefsFile(), JSON.stringify({ dockMode: 'menuBarOnly' }));
    const bg = load('darwin');
    bg.initBackground(makeHandlers());
    expect(bg.shouldStartHidden()).toBe(true);
    bg.applyInitialDock(false);
    expect(dockVisible).toBe(false);

    fs.writeFileSync(prefsFile(), JSON.stringify({ dockMode: 'dockOnly' }));
    const bg2 = load('darwin');
    bg2.initBackground(makeHandlers());
    expect(bg2.shouldStartHidden()).toBe(false);
  });

  it('background:set switches Dock mode at runtime and saves, keeping unknown keys', () => {
    fs.writeFileSync(prefsFile(), JSON.stringify({ futureKey: 7 }));
    const bg = load('darwin');
    const h = makeHandlers({ isMainWindowVisible: vi.fn(() => false) });
    bg.initBackground(h);
    expect(bg.setSettings({ dockMode: 'dockOnly' })).toMatchObject({ ok: true, trayActive: false, dockMode: 'dockOnly' });
    expect(FakeTray.instances[0].destroyed).toBe(true);
    expect(bg.setSettings({ dockMode: 'menuBarOnly' })).toMatchObject({ ok: true, trayActive: true });
    expect(dockVisible).toBe(false);
    expect(JSON.parse(fs.readFileSync(prefsFile(), 'utf8'))).toMatchObject({ futureKey: 7, dockMode: 'menuBarOnly' });
  });

  it('launch at login uses openAtLogin only and reports when macOS needs approval', () => {
    loginItem.status = 'requires-approval';
    const bg = load('darwin');
    bg.initBackground(makeHandlers());
    expect(setLoginCalls).toEqual([]);
    const out = bg.setSettings({ launchAtLogin: true });
    expect(setLoginCalls).toEqual([{ openAtLogin: true }]);
    expect(out).toMatchObject({ platform: 'darwin', supported: true, launchAtLogin: true, loginItemNeedsApproval: true });
  });

  it('keeps the legacy Linux-only setter unsupported on macOS', () => {
    const bg = load('darwin');
    bg.initBackground(makeHandlers());
    expect(bg.setBackgroundSettings({ launchAtLogin: true })).toEqual({ ok: false, error: 'unsupported-platform' });
  });
});

describe('background on Linux (unchanged behaviour)', () => {
  it('creates the Show / Quit tray with a static menu and shows the window on click', () => {
    const bg = load('linux');
    const h = makeHandlers();
    bg.initBackground(h);
    const tray = FakeTray.instances[0];
    const template = (tray.contextMenu as { template: { label?: string; click?: () => void }[] }).template;
    expect(template.map((i) => i.label)).toEqual(['Show Cadence', undefined, 'Quit Cadence']);
    template[0].click?.();
    template[2].click?.();
    tray.emit('click');
    expect(h.showMainWindow).toHaveBeenCalledTimes(2);
    expect(h.requestQuit).toHaveBeenCalledTimes(1);
    expect(tray.popped).toEqual([]);
    expect(bg.isActive()).toBe(true);
    expect(setLoginCalls).toEqual([{ openAtLogin: false, openAsHidden: false }]);
  });

  it('hideWindowToBackground never hides the app on Linux', () => {
    const bg = load('linux');
    bg.initBackground(makeHandlers());
    const win = new FakeWindow();
    bg.hideWindowToBackground(win, () => false);
    expect(win.visible).toBe(false);
    expect(appHideCalls).toBe(0);
  });

  it('a cancelled quit brings the tray back', () => {
    const bg = load('linux');
    bg.initBackground(makeHandlers());
    bg.markQuitting();
    bg.destroyTray();
    expect(bg.isActive()).toBe(false);
    bg.cancelQuitting();
    expect(bg.isActive()).toBe(true);
    const then = vi.fn();
    bg.revealDockThen(then);
    expect(then).toHaveBeenCalledTimes(1);
  });

  it('hides to tray on close unless hideToTrayOnClose is false or quitting', () => {
    const bg = load('linux');
    bg.initBackground(makeHandlers());
    const win = new FakeWindow();
    bg.attachWindowCloseHandler(win);
    expect(win.close()).toBe(false);
    bg.setBackgroundSettings({ hideToTrayOnClose: false });
    expect(win.close()).toBe(true);
  });

  it('legacy reminder setter keeps its result shape and maps keepRunningOnClose in background:set', () => {
    const bg = load('linux');
    bg.initBackground(makeHandlers());
    expect(bg.setBackgroundSettings({ launchAtLogin: true })).toEqual({
      ok: true,
      backgroundMode: true,
      launchAtLogin: true,
      hideToTrayOnClose: true,
    });
    expect(setLoginCalls.at(-1)).toEqual({ openAtLogin: true, openAsHidden: true });
    const out = bg.setSettings({ keepRunningOnClose: false });
    expect(out).toMatchObject({ ok: true, platform: 'linux', keepRunningOnClose: false, trayActive: true });
    expect(bg.getBackgroundStatus()).toMatchObject({ hideToTrayOnClose: false });
    expect(out).not.toHaveProperty('loginItemNeedsApproval');
  });
});
