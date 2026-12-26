import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Drives electron/stickies/window.cjs against fake Electron classes: the lock hides every sticky and clears
 * its content, the 8-sticky limit, an unplugged display, IPC sender checks, account scoping, and the task tick
 * relay to the main renderer.
 */

const require = createRequire(import.meta.url);
const { createStickiesController } = require('./window.cjs') as {
  createStickiesController: (deps: Record<string, unknown>) => Controller;
};
const { createToggleRelay } = require('./relay.cjs') as {
  createToggleRelay: (deps: Record<string, unknown>) => Relay;
};

type Relay = {
  submit: (r: unknown) => Promise<{ ok: boolean; error?: string }>;
  setReady: (flag: boolean) => void;
  handleResult: (r: unknown) => boolean;
  failSent: () => void;
  failAll: (error: string) => void;
  pendingCount: () => number;
};
type Controller = {
  start: () => void;
  stop: () => void;
  registerIpc: (ipc: FakeIpcMain, isMain: (sender: unknown) => boolean) => void;
  onGateChange: (state: { contentAllowed: boolean }) => void;
  onMainRendererReset: (reason: 'closed' | 'navigated') => void;
  toggle: () => string;
  focusSticky: (noteId: string) => void;
  menuState: () => { supported: boolean; visible: boolean; pinnedCount: number; items: { noteId: string; title: string }[] };
  listState: () => { supported: boolean; pinned: string[]; max: number; visible: boolean };
  windowCount: () => number;
};

class FakeWebContents extends EventEmitter {
  sent: [string, unknown][] = [];
  destroyed = false;
  send(channel: string, payload?: unknown) {
    this.sent.push([channel, payload]);
  }
  isDestroyed() {
    return this.destroyed;
  }
  setWindowOpenHandler(fn: () => unknown) {
    this.openHandler = fn;
  }
  openHandler: (() => unknown) | null = null;
  last(channel: string) {
    const hits = this.sent.filter(([c]) => c === channel);
    return hits.length ? hits[hits.length - 1]![1] : undefined;
  }
}

type Bounds = { x: number; y: number; width: number; height: number };

class FakeBrowserWindow extends EventEmitter {
  static all: FakeBrowserWindow[] = [];
  webContents = new FakeWebContents();
  destroyed = false;
  visible = false;
  inactiveShows = 0;
  focused = 0;
  bounds: Bounds;
  onTop: [boolean, string | undefined][] = [];
  workspaces: [boolean, unknown][] = [];
  backgrounds: string[] = [];
  loaded: string | null = null;
  constructor(public options: Record<string, unknown>) {
    super();
    this.bounds = {
      x: options.x as number,
      y: options.y as number,
      width: options.width as number,
      height: options.height as number,
    };
    FakeBrowserWindow.all.push(this);
  }
  loadFile(file: string) {
    this.loaded = file;
  }
  isDestroyed() {
    return this.destroyed;
  }
  isVisible() {
    return this.visible;
  }
  show() {
    this.visible = true;
  }
  showInactive() {
    this.visible = true;
    this.inactiveShows += 1;
  }
  hide() {
    this.visible = false;
  }
  focus() {
    this.focused += 1;
  }
  getBounds() {
    return { ...this.bounds };
  }
  setBounds(b: Bounds) {
    this.bounds = { ...b };
  }
  setAlwaysOnTop(flag: boolean, level?: string) {
    this.onTop.push([flag, level]);
  }
  setVisibleOnAllWorkspaces(flag: boolean, options?: unknown) {
    this.workspaces.push([flag, options]);
  }
  setBackgroundColor(color: string) {
    this.backgrounds.push(color);
  }
  /** Like BrowserWindow.close(): 'close' can be prevented, otherwise the window is destroyed. */
  close() {
    let prevented = false;
    this.emit('close', { preventDefault: () => { prevented = true; } });
    if (prevented) return;
    this.destroy();
  }
  /** Like BrowserWindow.destroy(): no 'close', always 'closed'. */
  destroy() {
    this.destroyed = true;
    this.visible = false;
    this.webContents.destroyed = true;
    this.emit('closed');
  }
}

type Handler = (event: { sender: unknown }, payload?: unknown) => unknown;

class FakeIpcMain {
  handlers = new Map<string, Handler>();
  listeners = new Map<string, Handler>();
  handle(channel: string, fn: Handler) {
    this.handlers.set(channel, fn);
  }
  on(channel: string, fn: Handler) {
    this.listeners.set(channel, fn);
  }
}

class FakeScreen extends EventEmitter {
  displays = [
    { id: 1, workArea: { x: 0, y: 25, width: 1440, height: 875 } },
    { id: 2, workArea: { x: 1440, y: 0, width: 1920, height: 1080 } },
  ];
  getAllDisplays() {
    return this.displays;
  }
  getPrimaryDisplay() {
    return this.displays[0]!;
  }
  getDisplayMatching(r: Bounds) {
    return this.displays.find((d) => r.x >= d.workArea.x && r.x < d.workArea.x + d.workArea.width) ?? this.displays[0]!;
  }
}

const MAIN = { name: 'main window' };
const OTHER = { name: 'some other page' };
const isMain = (sender: unknown) => sender === MAIN;

let dir: string;
let file: string;
let gate: { allowed: boolean; uid: string | null };
let ipc: FakeIpcMain;
let screen: FakeScreen;
let relay: Relay;
let relaySend: ReturnType<typeof vi.fn>;
let requestContent: ReturnType<typeof vi.fn>;
let openNoteInMain: ReturnType<typeof vi.fn>;
let ensureMainRenderer: ReturnType<typeof vi.fn>;
let quitting: boolean;
let c: Controller;

function build(platform = 'darwin') {
  relaySend = vi.fn(() => true);
  relay = createToggleRelay({ send: relaySend, newId: (() => { let n = 0; return () => `req-${++n}`; })(), currentAccount: () => gate.uid });
  requestContent = vi.fn(() => true);
  openNoteInMain = vi.fn();
  ensureMainRenderer = vi.fn();
  c = createStickiesController({
    platform,
    BrowserWindow: FakeBrowserWindow,
    getScreen: () => screen,
    isPackaged: () => true,
    gate: { contentAllowed: () => gate.allowed && gate.uid !== null, currentUserId: () => gate.uid },
    fs,
    filePath: () => file,
    relay,
    requestContent,
    ensureMainRenderer,
    openNoteInMain,
    windowsClosing: () => quitting,
    saveDebounceMs: 50,
  });
  ipc = new FakeIpcMain();
  c.registerIpc(ipc, isMain);
  c.start();
  return c;
}

const invoke = (channel: string, sender: unknown, payload?: unknown) => ipc.handlers.get(channel)!({ sender }, payload) as never;
const emit = (channel: string, sender: unknown, payload?: unknown) => ipc.listeners.get(channel)!({ sender }, payload);
const onDisk = () => JSON.parse(fs.readFileSync(file, 'utf8'));

function model(title: string, tasks: { checked: boolean; taskIndex: number }[] = []) {
  return {
    title,
    truncated: false,
    blocks: [
      { type: 'paragraph', runs: [{ text: `${title} body`, bold: true }] },
      ...tasks.map((t) => ({ type: 'task', runs: [{ text: `task ${t.taskIndex}` }], checked: t.checked, taskIndex: t.taskIndex })),
    ],
  };
}

function windowFor(noteId: string) {
  // The page asks for its content once it loaded; a window is found by the content it was sent.
  return FakeBrowserWindow.all.find((w) => !w.destroyed && w.webContents.sent.some(([ch, p]) => ch === 'sticky:content' && (p as { noteId?: string } | null)?.noteId === noteId))
    ?? FakeBrowserWindow.all.filter((w) => !w.destroyed).at(-1)!;
}

/** Pins a note, has main deliver its content and the sticky page report ready. */
function pinAndShow(noteId: string, revision = 'r1', tasks = [{ checked: false, taskIndex: 0 }]) {
  const before = FakeBrowserWindow.all.length;
  expect(invoke('stickies:pin', MAIN, { noteId })).toMatchObject({ ok: true });
  emit('stickies:content', MAIN, { noteId, model: model(`Title ${noteId}`, tasks), revision });
  const win = FakeBrowserWindow.all[FakeBrowserWindow.all.length - 1]!;
  if (FakeBrowserWindow.all.length > before) emit('sticky:ready', win.webContents);
  return win;
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-stickies-'));
  file = path.join(dir, 'stickies.json');
  gate = { allowed: true, uid: 'user-a' };
  screen = new FakeScreen();
  quitting = false;
  FakeBrowserWindow.all = [];
  build();
  emit('stickies:listening', MAIN, { kind: 'content', listening: true });
  emit('stickies:listening', MAIN, { kind: 'toggle', listening: true });
});

afterEach(() => {
  vi.useRealTimers();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('pinning', () => {
  it('only the main window may pin, and only while unlocked', () => {
    expect(invoke('stickies:pin', OTHER, { noteId: 'n1' })).toMatchObject({ ok: false, error: 'invalid' });
    gate.allowed = false;
    expect(invoke('stickies:pin', MAIN, { noteId: 'n1' })).toMatchObject({ ok: false, error: 'locked' });
    expect(fs.existsSync(file)).toBe(false);
  });

  it('refuses a bad note id', () => {
    for (const noteId of ['', 'a'.repeat(201), 'bad\nid', 42, null]) {
      expect(invoke('stickies:pin', MAIN, { noteId })).toMatchObject({ ok: false, error: 'invalid' });
    }
  });

  it('writes the placement for the signed-in account to stickies.json and asks for the content', () => {
    const r = invoke('stickies:pin', MAIN, { noteId: 'n1' }) as { ok: boolean; pinned: string[]; max: number };
    expect(r).toMatchObject({ ok: true, pinned: ['n1'], max: 8, supported: true, visible: true });
    const disk = onDisk();
    expect(disk.version).toBe(1);
    expect(disk.visible).toBe(true);
    expect(disk.stickies.n1).toMatchObject({ color: 'yellow', onTop: false, accountId: 'user-a', displayId: 1, w: 260, h: 240 });
    // Placed inside the primary display's work area.
    const e = disk.stickies.n1;
    expect(e.x).toBeGreaterThanOrEqual(0);
    expect(e.x + e.w).toBeLessThanOrEqual(1440);
    expect(requestContent).toHaveBeenLastCalledWith(['n1']);
    // No window until there is content to show.
    expect(FakeBrowserWindow.all).toHaveLength(0);
  });

  it('allows at most 8 stickies per account', () => {
    for (let i = 0; i < 8; i += 1) expect(invoke('stickies:pin', MAIN, { noteId: `n${i}` })).toMatchObject({ ok: true });
    expect(invoke('stickies:pin', MAIN, { noteId: 'n8' })).toMatchObject({ ok: false, error: 'limit' });
    // Pinning one that is already pinned is fine.
    expect(invoke('stickies:pin', MAIN, { noteId: 'n3' })).toMatchObject({ ok: true });
    expect(Object.keys(onDisk().stickies)).toHaveLength(8);
  });

  it('is off on other platforms', () => {
    build('win32');
    expect(invoke('stickies:pin', MAIN, { noteId: 'n1' })).toMatchObject({ ok: false, error: 'unsupported' });
    expect(invoke('stickies:list', MAIN)).toMatchObject({ supported: false, pinned: [] });
    expect(c.menuState().supported).toBe(false);
  });

  it('list answers only the main window, and nothing while locked', () => {
    invoke('stickies:pin', MAIN, { noteId: 'n1' });
    expect(invoke('stickies:list', OTHER)).toMatchObject({ pinned: [] });
    expect(invoke('stickies:list', MAIN)).toMatchObject({ pinned: ['n1'] });
    gate.allowed = false;
    expect(invoke('stickies:list', MAIN)).toMatchObject({ pinned: [] });
  });
});

describe('content and windows', () => {
  it('opens a hardened window and shows it once the page has its content', () => {
    invoke('stickies:pin', MAIN, { noteId: 'n1' });
    emit('stickies:content', MAIN, { noteId: 'n1', model: model('Groceries'), revision: 'r1' });
    expect(FakeBrowserWindow.all).toHaveLength(1);
    const win = FakeBrowserWindow.all[0]!;
    expect(win.visible).toBe(false);
    expect(win.options).toMatchObject({
      show: false,
      frame: false,
      transparent: false,
      resizable: true,
      skipTaskbar: true,
      hiddenInMissionControl: true,
      minWidth: 180,
      minHeight: 140,
    });
    expect(win.options.webPreferences).toMatchObject({ contextIsolation: true, sandbox: true, nodeIntegration: false, devTools: false });
    expect(String((win.options.webPreferences as { preload: string }).preload)).toMatch(/stickies[\\/]preload\.cjs$/);
    expect(win.loaded).toMatch(/stickies[\\/]index\.html$/);
    expect(win.workspaces).toEqual([[true, { skipTransformProcessType: true }]]);
    expect(win.webContents.openHandler?.()).toEqual({ action: 'deny' });
    const nav = { preventDefault: vi.fn() };
    win.webContents.emit('will-navigate', nav);
    expect(nav.preventDefault).toHaveBeenCalled();

    emit('sticky:ready', win.webContents);
    expect(win.visible).toBe(true);
    expect(win.inactiveShows).toBe(1);
    expect(win.webContents.last('sticky:content')).toMatchObject({ noteId: 'n1', revision: 'r1', color: 'yellow', onTop: false, model: { title: 'Groceries' } });
  });

  it('ignores content from anyone but the main window, for unpinned notes, and malformed models', () => {
    invoke('stickies:pin', MAIN, { noteId: 'n1' });
    emit('stickies:content', OTHER, { noteId: 'n1', model: model('x'), revision: 'r1' });
    emit('stickies:content', MAIN, { noteId: 'n2', model: model('x'), revision: 'r1' });
    emit('stickies:content', MAIN, { noteId: 'n1', model: { blocks: 'nope' }, revision: 'r1' });
    emit('stickies:content', MAIN, { noteId: 'n1', model: model('x'), revision: { bad: true } });
    expect(FakeBrowserWindow.all).toHaveLength(0);
  });

  it('a sticky page only gets ready for its own window', () => {
    const win = pinAndShow('n1');
    emit('sticky:ready', OTHER);
    expect(win.webContents.sent.filter(([ch]) => ch === 'sticky:content')).toHaveLength(1);
  });
});

describe('lock (Y3)', () => {
  it('locking clears every sticky and hides it; content pushed while locked is ignored', () => {
    const a = pinAndShow('n1');
    const b = pinAndShow('n2');
    expect(a.visible && b.visible).toBe(true);
    gate.allowed = false;
    c.onGateChange({ contentAllowed: false });
    for (const w of [a, b]) {
      expect(w.visible).toBe(false);
      expect(w.webContents.last('sticky:content')).toBeNull();
    }
    emit('stickies:content', MAIN, { noteId: 'n1', model: model('Secret'), revision: 'r2' });
    expect(a.visible).toBe(false);
    expect(c.menuState()).toMatchObject({ visible: false, items: [], pinnedCount: 0 });
    // A page that reloads while locked gets no content.
    emit('sticky:ready', a.webContents);
    expect(a.webContents.last('sticky:content')).toBeNull();
    expect(a.visible).toBe(false);
  });

  it('unlocking asks the renderer for the content again; windows come back only with it', () => {
    const a = pinAndShow('n1');
    gate.allowed = false;
    c.onGateChange({ contentAllowed: false });
    requestContent.mockClear();
    gate.allowed = true;
    c.onGateChange({ contentAllowed: true });
    expect(requestContent).toHaveBeenCalledWith(['n1']);
    expect(a.visible).toBe(false);
    emit('stickies:content', MAIN, { noteId: 'n1', model: model('Back'), revision: 'r3' });
    expect(a.visible).toBe(true);
  });

  it('a renderer that starts listening later is asked then', () => {
    invoke('stickies:pin', MAIN, { noteId: 'n1' });
    c.onMainRendererReset('navigated');
    requestContent.mockClear();
    c.onGateChange({ contentAllowed: true });
    expect(requestContent).not.toHaveBeenCalled();
    emit('stickies:listening', MAIN, { kind: 'content', listening: true });
    expect(requestContent).toHaveBeenCalledWith(['n1']);
  });

  it('another account signing in never sees, or unpins, the first account\'s stickies', () => {
    const a = pinAndShow('n1');
    gate.allowed = false;
    c.onGateChange({ contentAllowed: false });
    gate = { allowed: true, uid: 'user-b' };
    c.onGateChange({ contentAllowed: true });
    expect(a.destroyed).toBe(true);
    expect(invoke('stickies:list', MAIN)).toMatchObject({ pinned: [] });
    emit('stickies:deleted', MAIN, { noteId: 'n1' });
    emit('stickies:content', MAIN, { noteId: 'n1', model: model('x'), revision: 'r1' });
    expect(FakeBrowserWindow.all.filter((w) => !w.destroyed)).toHaveLength(0);
    expect(onDisk().stickies.n1).toMatchObject({ accountId: 'user-a' });
  });
});

describe('account change, cancelled quit', () => {
  it('another account on the gate empties the content cache and fails waiting ticks as account-changed', async () => {
    const a = pinAndShow('n1');
    emit('stickies:listening', MAIN, { kind: 'toggle', listening: false });
    const answer = invoke('sticky:toggle-task', a.webContents, { noteId: 'n1', taskIndex: 0, checked: true, baseRevision: 'r1' }) as Promise<unknown>;
    gate = { allowed: true, uid: 'user-b' };
    c.onGateChange({ contentAllowed: true });
    await expect(answer).resolves.toEqual({ ok: false, error: 'account-changed' });
    expect(relaySend).not.toHaveBeenCalled();
    // Back to the first account with no lock in between: nothing of the old content is shown again.
    gate = { allowed: true, uid: 'user-a' };
    c.onGateChange({ contentAllowed: true });
    expect(c.menuState().items).toEqual([]);
    expect(FakeBrowserWindow.all.filter((w) => !w.destroyed && w.visible)).toHaveLength(0);
  });

  it('the same account on the gate keeps the content', () => {
    pinAndShow('n1');
    c.onGateChange({ contentAllowed: true });
    expect(c.menuState().items).toEqual([{ noteId: 'n1', title: 'Title n1' }]);
  });

  it('stickies closed by a quit that was then cancelled come back on the gate state', () => {
    const a = pinAndShow('n1');
    quitting = true;
    a.close();
    expect(a.destroyed).toBe(true);
    quitting = false;
    // main.cjs cancelAppQuit: stickies.onGateChange(lockGate.getState())
    c.onGateChange({ contentAllowed: true });
    const again = FakeBrowserWindow.all.at(-1)!;
    expect(again).not.toBe(a);
    emit('sticky:ready', again.webContents);
    expect(again.visible).toBe(true);
    expect((again.webContents.last('sticky:content') as { noteId: string }).noteId).toBe('n1');
  });

  it('sticky windows stay out of the Window menu', () => {
    const a = pinAndShow('n1');
    expect((a as unknown as { excludedFromShownWindowsMenu?: boolean }).excludedFromShownWindowsMenu).toBe(true);
  });
});

/**
 * Quitting closes every window; the main window reports back to the controller while it goes away (main.cjs
 * 'closed': onMainRendererReset, then the lock gate). Electron ends the app only when no window is left.
 */
describe('quitting with pinned notes', () => {
  const alive = () => FakeBrowserWindow.all.filter((w) => !w.destroyed);
  const mainWindowCloses = () => {
    c.onMainRendererReset('closed');
    c.onGateChange({ contentAllowed: gate.allowed });
  };
  const placement = (x: number) => ({ x, y: 300, width: 260, height: 240 });

  it.each([
    ['the stickies are gone before the main window', true],
    ['the main window is gone first', false],
  ])('leaves no window behind when %s', (_name, stickiesFirst) => {
    const wins = [pinAndShow('n1'), pinAndShow('n2')];
    quitting = true;
    if (!stickiesFirst) mainWindowCloses();
    for (const w of wins) w.close();
    if (stickiesFirst) mainWindowCloses();
    expect(alive()).toEqual([]);
    expect(Object.keys(onDisk().stickies)).toEqual(['n1', 'n2']);
  });

  it('leaves no window behind with hidden stickies, or while locked', () => {
    const a = pinAndShow('n1');
    const b = pinAndShow('n2');
    a.close(); // ⌘W: only hidden
    expect(a.destroyed).toBe(false);
    invoke('stickies:set-visible', MAIN, false);
    gate.allowed = false;
    c.onGateChange({ contentAllowed: false });
    quitting = true;
    a.close();
    b.close();
    mainWindowCloses();
    expect(alive()).toEqual([]);
  });

  it('opens nothing for what arrives while the windows close: content, a pin, a tick, the shortcut', async () => {
    const a = pinAndShow('n1');
    const b = pinAndShow('n2');
    quitting = true;
    a.close();
    emit('stickies:content', MAIN, { noteId: 'n1', model: model('edited'), revision: 'r2' });
    invoke('stickies:pin', MAIN, { noteId: 'n3' });
    c.toggle();
    c.toggle();
    c.focusSticky('n1');
    await expect(invoke('sticky:toggle-task', b.webContents, { noteId: 'n2', taskIndex: 0, checked: true, baseRevision: 'r1' })).resolves.toEqual({
      ok: false,
      error: 'unavailable',
    });
    expect(ensureMainRenderer).not.toHaveBeenCalled();
    b.close();
    expect(alive()).toEqual([]);
  });

  it('comes back at the next start, where it was dragged right before quitting', () => {
    const a = pinAndShow('n1');
    a.bounds = placement(500);
    a.emit('moved');
    quitting = true;
    a.close();
    mainWindowCloses();
    c.stop();

    quitting = false;
    FakeBrowserWindow.all = [];
    build();
    emit('stickies:listening', MAIN, { kind: 'content', listening: true });
    emit('stickies:content', MAIN, { noteId: 'n1', model: model('Title n1'), revision: 'r1' });
    expect(alive()).toHaveLength(1);
    expect(alive()[0]!.bounds).toEqual(placement(500));
  });

  it('a cancelled quit brings back every sticky, also one whose window goes away after the cancel', () => {
    const a = pinAndShow('n1');
    const b = pinAndShow('n2');
    quitting = true;
    a.close();
    b.emit('close', { preventDefault: () => expect.unreachable() }); // the page still has to go away
    quitting = false;
    c.onGateChange({ contentAllowed: true }); // main.cjs cancelAppQuit
    b.destroy();
    expect(alive()).toHaveLength(2);
    for (const w of alive()) emit('sticky:ready', w.webContents);
    expect(alive().every((w) => w.visible)).toBe(true);
    // And the next quit goes through.
    quitting = true;
    for (const w of alive()) w.close();
    mainWindowCloses();
    expect(alive()).toEqual([]);
  });
});

describe('show / hide all (Y7) and the menu', () => {
  it('toggle hides and shows every sticky and remembers it; locked answers "locked"', () => {
    const a = pinAndShow('n1');
    const b = pinAndShow('n2');
    expect(c.toggle()).toBe('hidden');
    expect(a.visible || b.visible).toBe(false);
    expect(onDisk().visible).toBe(false);
    expect(c.toggle()).toBe('shown');
    expect(a.visible && b.visible).toBe(true);
    expect(onDisk().visible).toBe(true);
    gate.allowed = false;
    expect(c.toggle()).toBe('locked');
  });

  it('menu state lists titles from the content only while unlocked', () => {
    pinAndShow('n1');
    expect(c.menuState()).toEqual({ supported: true, visible: true, pinnedCount: 1, items: [{ noteId: 'n1', title: 'Title n1' }] });
    gate.allowed = false;
    expect(c.menuState().items).toEqual([]);
  });

  it('focusSticky shows and focuses that sticky', () => {
    const a = pinAndShow('n1');
    c.toggle();
    c.focusSticky('n1');
    expect(a.visible).toBe(true);
    expect(a.focused).toBe(1);
  });

  it('set-visible answers the main window only', () => {
    pinAndShow('n1');
    expect(invoke('stickies:set-visible', OTHER, false)).toMatchObject({ ok: false, error: 'invalid' });
    expect(invoke('stickies:set-visible', MAIN, 'no')).toMatchObject({ ok: false, error: 'invalid' });
    expect(invoke('stickies:set-visible', MAIN, false)).toMatchObject({ ok: true, visible: false });
  });
});

describe('closing, unpinning, deleting', () => {
  it('a frame close or ⌘W only hides the sticky; it stays pinned', () => {
    const a = pinAndShow('n1');
    a.close();
    expect(a.destroyed).toBe(false);
    expect(a.visible).toBe(false);
    expect(onDisk().stickies.n1).toBeDefined();
  });

  it('closes for real while quitting', () => {
    const a = pinAndShow('n1');
    quitting = true;
    a.close();
    expect(a.destroyed).toBe(true);
    expect(onDisk().stickies.n1).toBeDefined();
  });

  it('the page\'s unpin removes the sticky and its placement; another page cannot unpin it', () => {
    const a = pinAndShow('n1');
    const b = pinAndShow('n2');
    emit('sticky:unpin', OTHER);
    expect(Object.keys(onDisk().stickies)).toEqual(['n1', 'n2']);
    emit('sticky:unpin', a.webContents);
    expect(a.destroyed).toBe(true);
    expect(b.destroyed).toBe(false);
    expect(Object.keys(onDisk().stickies)).toEqual(['n2']);
  });

  it('a deleted or archived note closes and is forgotten (main window only)', () => {
    const a = pinAndShow('n1');
    emit('stickies:deleted', OTHER, { noteId: 'n1' });
    expect(a.destroyed).toBe(false);
    emit('stickies:deleted', MAIN, { noteId: 'n1' });
    expect(a.destroyed).toBe(true);
    expect(onDisk().stickies.n1).toBeUndefined();
  });

  it('open in Cadence opens the window\'s own note, only while unlocked', () => {
    const a = pinAndShow('n1');
    emit('sticky:open', a.webContents);
    expect(openNoteInMain).toHaveBeenCalledWith('n1');
    gate.allowed = false;
    emit('sticky:open', a.webContents);
    expect(openNoteInMain).toHaveBeenCalledTimes(1);
  });
});

describe('colour, keep on top, placement', () => {
  it('colour and keep-on-top are saved and applied; unknown colours are ignored', () => {
    const a = pinAndShow('n1');
    emit('sticky:set-color', a.webContents, 'chartreuse');
    expect(onDisk().stickies.n1.color).toBe('yellow');
    emit('sticky:set-color', a.webContents, 'blue');
    expect(onDisk().stickies.n1.color).toBe('blue');
    expect(a.backgrounds).toEqual(['#cfe6ff']);
    expect(a.webContents.last('sticky:content')).toMatchObject({ color: 'blue' });
    emit('sticky:set-on-top', a.webContents, true);
    expect(a.onTop.at(-1)).toEqual([true, 'floating']);
    expect(onDisk().stickies.n1.onTop).toBe(true);
    emit('sticky:set-on-top', a.webContents, false);
    expect(a.onTop.at(-1)).toEqual([false, undefined]);
  });

  it('a moved or resized sticky saves its bounds and display, debounced', async () => {
    vi.useFakeTimers();
    const a = pinAndShow('n1');
    a.bounds = { x: 1600, y: 100, width: 300, height: 260 };
    a.emit('moved');
    a.emit('resized');
    expect(onDisk().stickies.n1.x).not.toBe(1600);
    await vi.advanceTimersByTimeAsync(60);
    expect(onDisk().stickies.n1).toMatchObject({ x: 1600, y: 100, w: 300, h: 260, displayId: 2 });
  });

  it('stop() writes a placement still waiting for its debounce', () => {
    vi.useFakeTimers();
    const a = pinAndShow('n1');
    a.bounds = { x: 500, y: 300, width: 300, height: 260 };
    a.emit('moved');
    c.stop();
    expect(onDisk().stickies.n1).toMatchObject({ x: 500, y: 300 });
  });

  it('an unplugged display moves its stickies into the primary work area', () => {
    const a = pinAndShow('n1');
    a.bounds = { x: 2000, y: 500, width: 300, height: 260 };
    vi.useFakeTimers();
    a.emit('moved');
    vi.advanceTimersByTime(60);
    expect(onDisk().stickies.n1.displayId).toBe(2);
    const removed = screen.displays.pop()!;
    screen.emit('display-removed', {}, removed);
    const e = onDisk().stickies.n1;
    expect(e.displayId).toBe(1);
    expect(e.x + e.w).toBeLessThanOrEqual(1440);
    expect(e.y).toBeGreaterThanOrEqual(25);
    expect(a.bounds).toEqual({ x: e.x, y: e.y, width: e.w, height: e.h });
  });

  it('a saved place on a display that is gone opens inside the primary display', () => {
    fs.writeFileSync(
      file,
      JSON.stringify({ version: 1, visible: true, stickies: { n1: { x: 5000, y: 5000, w: 260, h: 240, displayId: 9, color: 'pink', onTop: true, accountId: 'user-a' } } }),
    );
    build();
    emit('stickies:listening', MAIN, { kind: 'content', listening: true });
    emit('stickies:content', MAIN, { noteId: 'n1', model: model('x'), revision: 'r1' });
    const win = FakeBrowserWindow.all.at(-1)!;
    expect(win.bounds.x + win.bounds.width).toBeLessThanOrEqual(1440);
    expect(win.bounds.y + win.bounds.height).toBeLessThanOrEqual(900);
    expect(win.onTop[0]).toEqual([true, 'floating']);
    expect(win.options.backgroundColor).toBe('#ffd1e0');
  });
});

describe('task ticks', () => {
  type Sent = { requestId: string; noteId: string; taskIndex: number; checked: boolean; baseRevision: string };
  const lastSent = () => relaySend.mock.calls.at(-1)![0] as Sent;

  it('relays a tick to the main renderer and answers with its result', async () => {
    const a = pinAndShow('n1', 'r1', [{ checked: false, taskIndex: 0 }, { checked: true, taskIndex: 1 }]);
    const answer = invoke('sticky:toggle-task', a.webContents, { noteId: 'n1', taskIndex: 1, checked: false, baseRevision: 'r1' }) as Promise<unknown>;
    expect(lastSent()).toMatchObject({ noteId: 'n1', taskIndex: 1, checked: false, baseRevision: 'r1' });
    expect(ensureMainRenderer).toHaveBeenCalled();
    emit('stickies:toggle-result', OTHER, { requestId: lastSent().requestId, ok: false, error: 'failed' });
    emit('stickies:toggle-result', MAIN, { requestId: lastSent().requestId, ok: true });
    await expect(answer).resolves.toEqual({ ok: true });
  });

  it('refuses a tick for another note, from another page, or malformed', async () => {
    const a = pinAndShow('n1');
    pinAndShow('n2');
    await expect(invoke('sticky:toggle-task', a.webContents, { noteId: 'n2', taskIndex: 0, checked: true, baseRevision: 'r1' })).resolves.toEqual({ ok: false, error: 'invalid' });
    await expect(invoke('sticky:toggle-task', OTHER, { noteId: 'n1', taskIndex: 0, checked: true, baseRevision: 'r1' })).resolves.toEqual({ ok: false, error: 'invalid' });
    await expect(invoke('sticky:toggle-task', a.webContents, { noteId: 'n1', taskIndex: -1, checked: true, baseRevision: 'r1' })).resolves.toEqual({ ok: false, error: 'invalid' });
    await expect(invoke('sticky:toggle-task', a.webContents, { noteId: 'n1', taskIndex: 0, checked: 'yes', baseRevision: 'r1' })).resolves.toEqual({ ok: false, error: 'invalid' });
    expect(relaySend).not.toHaveBeenCalled();
  });

  it('a tick on an older revision or a missing task is stale and asks for fresh content', async () => {
    const a = pinAndShow('n1', 'r2');
    requestContent.mockClear();
    await expect(invoke('sticky:toggle-task', a.webContents, { noteId: 'n1', taskIndex: 0, checked: true, baseRevision: 'r1' })).resolves.toEqual({ ok: false, error: 'stale' });
    await expect(invoke('sticky:toggle-task', a.webContents, { noteId: 'n1', taskIndex: 5, checked: true, baseRevision: 'r2' })).resolves.toEqual({ ok: false, error: 'stale' });
    expect(requestContent).toHaveBeenCalledWith(['n1']);
    expect(relaySend).not.toHaveBeenCalled();
  });

  it('the renderer\'s refusal comes back and fresh content is requested', async () => {
    const a = pinAndShow('n1');
    requestContent.mockClear();
    const answer = invoke('sticky:toggle-task', a.webContents, { noteId: 'n1', taskIndex: 0, checked: true, baseRevision: 'r1' }) as Promise<unknown>;
    emit('stickies:toggle-result', MAIN, { requestId: lastSent().requestId, ok: false, error: 'stale' });
    await expect(answer).resolves.toEqual({ ok: false, error: 'stale' });
    expect(requestContent).toHaveBeenCalledWith(['n1']);
  });

  it('a tick waiting for an answer when Cadence locks fails as unconfirmed; a locked app refuses ticks', async () => {
    const a = pinAndShow('n1');
    const answer = invoke('sticky:toggle-task', a.webContents, { noteId: 'n1', taskIndex: 0, checked: true, baseRevision: 'r1' }) as Promise<unknown>;
    gate.allowed = false;
    c.onGateChange({ contentAllowed: false });
    await expect(answer).resolves.toEqual({ ok: false, error: 'unconfirmed' });
    await expect(invoke('sticky:toggle-task', a.webContents, { noteId: 'n1', taskIndex: 0, checked: true, baseRevision: 'r1' })).resolves.toEqual({ ok: false, error: 'locked' });
  });

  it('with no renderer listening the tick is never sent and fails as unavailable', async () => {
    vi.useFakeTimers();
    const a = pinAndShow('n1');
    emit('stickies:listening', MAIN, { kind: 'toggle', listening: false });
    const answer = invoke('sticky:toggle-task', a.webContents, { noteId: 'n1', taskIndex: 0, checked: true, baseRevision: 'r1' }) as Promise<unknown>;
    await vi.advanceTimersByTimeAsync(15_001);
    await expect(answer).resolves.toEqual({ ok: false, error: 'unavailable' });
    expect(relaySend).not.toHaveBeenCalled();
  });
});

describe('stickies.json', () => {
  it('keeps keys and entries this build does not know', () => {
    fs.writeFileSync(
      file,
      JSON.stringify({ version: 1, future: { a: 1 }, visible: true, stickies: { old: { x: 'bad' }, n0: { x: 10, y: 40, w: 200, h: 200, displayId: 1, color: 'gray', onTop: false, accountId: 'user-a', extra: 'keep' } } }),
    );
    build();
    invoke('stickies:pin', MAIN, { noteId: 'n1' });
    const disk = onDisk();
    expect(disk.future).toEqual({ a: 1 });
    expect(disk.stickies.old).toEqual({ x: 'bad' });
    expect(disk.stickies.n0).toMatchObject({ extra: 'keep', color: 'gray' });
    expect(disk.stickies.n1).toBeDefined();
  });

  it('a failed save refuses the pin and leaves nothing pinned', () => {
    fs.mkdirSync(file); // a folder where the file should be: rename fails
    build();
    expect(invoke('stickies:pin', MAIN, { noteId: 'n1' })).toMatchObject({ ok: false, error: 'save-failed', pinned: [] });
  });
});
