import { EventEmitter } from 'node:events';
import Module, { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Drives electron/quickCapture/window.cjs against a fake Electron: the quit gate main's `before-quit` asks
 * before the main window flush (empty box → no question; text → held; save → resume or cancel; discard;
 * keep editing), and that the normal submit / close behaviour stays as it was.
 */

const require = createRequire(import.meta.url);
const MODULE_PATH = require.resolve('./window.cjs');

class FakeWebContents extends EventEmitter {
  sent: string[] = [];
  crashed = false;
  destroyed = false;
  send(channel: string) {
    this.sent.push(channel);
  }
  isDestroyed() {
    return this.destroyed;
  }
  isCrashed() {
    return this.crashed;
  }
  setWindowOpenHandler() {}
}

class FakeBrowserWindow extends EventEmitter {
  static last: FakeBrowserWindow | null = null;
  webContents = new FakeWebContents();
  destroyed = false;
  shown = 0;
  constructor(public options: unknown) {
    super();
    FakeBrowserWindow.last = this;
  }
  loadFile() {}
  isDestroyed() {
    return this.destroyed;
  }
  isMinimized() {
    return false;
  }
  restore() {}
  show() {
    this.shown += 1;
  }
  focus() {}
  /** Mimics BrowserWindow.close(): 'close' can be prevented, otherwise the window is destroyed. */
  close() {
    let prevented = false;
    this.emit('close', { preventDefault: () => { prevented = true; } });
    if (prevented) return;
    this.destroyed = true;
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

type Controller = {
  open: (mode: 'note' | 'task') => void;
  registerIpc: (ipc: FakeIpcMain) => void;
  holdQuit: () => boolean;
  hasUnsavedText: () => boolean;
  isQuitHeld: () => boolean;
  isOpen: () => boolean;
};

const originalLoad = (Module as unknown as { _load: Function })._load;

function loadController(deps: Record<string, unknown>): Controller {
  delete require.cache[MODULE_PATH];
  const stub = { app: { isPackaged: true, focus: vi.fn() }, BrowserWindow: FakeBrowserWindow };
  (Module as unknown as { _load: Function })._load = function patched(request: string, ...rest: unknown[]) {
    if (request === 'electron') return stub;
    return originalLoad.call(this, request, ...rest);
  };
  try {
    const { createQuickCaptureController } = require('./window.cjs') as {
      createQuickCaptureController: (d: Record<string, unknown>) => Controller;
    };
    return createQuickCaptureController(deps);
  } finally {
    (Module as unknown as { _load: Function })._load = originalLoad;
  }
}

let ipc: FakeIpcMain;
let relaySubmit: ReturnType<typeof vi.fn>;
let onQuitResume: ReturnType<typeof vi.fn>;
let onQuitCancelled: ReturnType<typeof vi.fn>;
let quitting: boolean;
let closing: boolean;
let allowed: boolean;
let controller: Controller;
let win: FakeBrowserWindow;

function own() {
  return { sender: win.webContents };
}

function setText(hasText: boolean) {
  ipc.listeners.get('quick-capture:text-state')!(own(), hasText);
}

function submit(text = 'Remember the milk') {
  return ipc.handlers.get('quick-capture:submit')!(own(), { mode: 'note', text, captureId: 'capture-0001' }) as Promise<{
    ok: boolean;
    error?: string;
  }>;
}

const flushImmediates = () => new Promise<void>((resolve) => setImmediate(resolve));

beforeEach(() => {
  ipc = new FakeIpcMain();
  relaySubmit = vi.fn(async () => ({ ok: true }));
  onQuitResume = vi.fn();
  onQuitCancelled = vi.fn();
  quitting = false;
  closing = false;
  allowed = true;
  controller = loadController({
    gate: { contentAllowed: () => allowed },
    relay: { submit: relaySubmit },
    ensureMainRenderer: vi.fn(),
    isQuitting: () => quitting,
    windowsClosing: () => closing,
    getHints: () => ({ notesEncrypted: false }),
    onQuitResume,
    onQuitCancelled,
  });
  controller.registerIpc(ipc);
  controller.open('note');
  win = FakeBrowserWindow.last!;
});

afterEach(() => {
  FakeBrowserWindow.last = null;
});

describe('quick capture quit gate', () => {
  it('an empty box does not hold the quit and asks nothing', () => {
    expect(controller.holdQuit()).toBe(false);
    setText(false);
    expect(controller.holdQuit()).toBe(false);
    expect(win.webContents.sent).not.toContain('quick-capture:quit-requested');
    expect(onQuitResume).not.toHaveBeenCalled();
  });

  it('does not open while the quit closes the windows', () => {
    ipc.listeners.get('quick-capture:close')!(own());
    closing = true;
    controller.open('note');
    expect(controller.isOpen()).toBe(false);
  });

  it('no window at all does not hold the quit', () => {
    ipc.listeners.get('quick-capture:close')!(own()); // the page closes an empty box
    expect(controller.isOpen()).toBe(false);
    expect(controller.holdQuit()).toBe(false);
  });

  it('text holds the quit, brings the window forward and asks the page', () => {
    setText(true);
    const shownBefore = win.shown;
    expect(controller.holdQuit()).toBe(true);
    expect(controller.isQuitHeld()).toBe(true);
    expect(win.shown).toBeGreaterThan(shownBefore);
    expect(win.webContents.sent).toContain('quick-capture:quit-requested');
    expect(onQuitResume).not.toHaveBeenCalled();
  });

  it('save while the quit is held goes through the normal submit path, then closes and resumes the quit', async () => {
    setText(true);
    controller.holdQuit();
    await expect(submit()).resolves.toEqual({ ok: true });
    expect(relaySubmit).toHaveBeenCalledWith('note', 'Remember the milk', 'capture-0001');
    expect(onQuitResume).not.toHaveBeenCalled(); // the page gets its answer first
    await flushImmediates();
    expect(win.destroyed).toBe(true);
    expect(onQuitResume).toHaveBeenCalledTimes(1);
    expect(onQuitCancelled).not.toHaveBeenCalled();
    // The resumed quit runs `before-quit` again: nothing is held a second time.
    expect(controller.holdQuit()).toBe(false);
  });

  it('a failed save cancels the quit and keeps the window and its text', async () => {
    relaySubmit.mockResolvedValueOnce({ ok: false, error: 'unavailable' });
    setText(true);
    controller.holdQuit();
    await expect(submit()).resolves.toEqual({ ok: false, error: 'unavailable' });
    await flushImmediates();
    expect(win.destroyed).toBe(false);
    expect(onQuitCancelled).toHaveBeenCalledTimes(1);
    expect(onQuitResume).not.toHaveBeenCalled();
    expect(controller.isQuitHeld()).toBe(false);
    expect(controller.hasUnsavedText()).toBe(true);
  });

  it('keep editing cancels the quit and leaves the window open', () => {
    setText(true);
    controller.holdQuit();
    ipc.listeners.get('quick-capture:quit-choice')!(own(), 'keep');
    expect(controller.isQuitHeld()).toBe(false);
    expect(onQuitCancelled).toHaveBeenCalledTimes(1);
    expect(onQuitResume).not.toHaveBeenCalled();
    expect(win.destroyed).toBe(false);
    // A later quit asks again.
    expect(controller.holdQuit()).toBe(true);
  });

  it('discard and quit closes the window and resumes the quit', () => {
    setText(true);
    controller.holdQuit();
    ipc.listeners.get('quick-capture:quit-choice')!(own(), 'discard');
    expect(win.destroyed).toBe(true);
    expect(onQuitResume).toHaveBeenCalledTimes(1);
    expect(onQuitCancelled).not.toHaveBeenCalled();
  });

  it('ignores a quit choice when no quit is held, from another sender, or an unknown value', () => {
    setText(true);
    ipc.listeners.get('quick-capture:quit-choice')!(own(), 'discard');
    expect(win.destroyed).toBe(false);
    controller.holdQuit();
    ipc.listeners.get('quick-capture:quit-choice')!({ sender: {} }, 'discard');
    ipc.listeners.get('quick-capture:quit-choice')!(own(), 'save');
    expect(win.destroyed).toBe(false);
    expect(controller.isQuitHeld()).toBe(true);
  });

  it('a frame close while the quit is held is ignored (the page is already asking)', () => {
    setText(true);
    controller.holdQuit();
    win.webContents.sent.length = 0;
    win.close();
    expect(win.destroyed).toBe(false);
    expect(win.webContents.sent).not.toContain('quick-capture:close-requested');
  });

  it('a save refused before sending (locked) cancels the held quit, and a later save does not quit the app', async () => {
    setText(true);
    expect(controller.holdQuit()).toBe(true);
    allowed = false;
    await expect(submit()).resolves.toEqual({ ok: false, error: 'locked' });
    expect(relaySubmit).not.toHaveBeenCalled();
    expect(onQuitCancelled).toHaveBeenCalledTimes(1);
    expect(controller.isQuitHeld()).toBe(false);
    allowed = true;
    await expect(submit()).resolves.toEqual({ ok: true });
    await flushImmediates();
    expect(onQuitResume).not.toHaveBeenCalled();
  });

  it('an invalid payload while the quit is held cancels the quit', async () => {
    setText(true);
    controller.holdQuit();
    const r = (await ipc.handlers.get('quick-capture:submit')!(own(), { mode: 'bogus', text: 'x', captureId: 'capture-0001' })) as {
      ok: boolean;
    };
    expect(r.ok).toBe(false);
    expect(onQuitCancelled).toHaveBeenCalledTimes(1);
    expect(controller.isQuitHeld()).toBe(false);
  });

  it('a relay that throws is reported as unavailable and cancels the held quit', async () => {
    relaySubmit.mockRejectedValueOnce(new Error('boom'));
    setText(true);
    controller.holdQuit();
    await expect(submit()).resolves.toEqual({ ok: false, error: 'unavailable' });
    expect(onQuitCancelled).toHaveBeenCalledTimes(1);
    expect(controller.hasUnsavedText()).toBe(true);
  });

  it('an unresponsive page releases a held quit and never holds the next one', () => {
    setText(true);
    expect(controller.holdQuit()).toBe(true);
    win.webContents.emit('unresponsive');
    expect(onQuitCancelled).toHaveBeenCalledTimes(1);
    expect(controller.isQuitHeld()).toBe(false);
    expect(controller.holdQuit()).toBe(false);
    win.webContents.emit('responsive');
    expect(controller.holdQuit()).toBe(true);
  });

  it('a page that goes away releases a held quit', () => {
    setText(true);
    controller.holdQuit();
    win.webContents.emit('render-process-gone');
    expect(onQuitCancelled).toHaveBeenCalledTimes(1);
    expect(controller.isQuitHeld()).toBe(false);
  });

  it('a crashed page never holds the quit', () => {
    setText(true);
    win.webContents.crashed = true;
    expect(controller.holdQuit()).toBe(false);
  });

  it('a text-state report from another sender is ignored', () => {
    ipc.listeners.get('quick-capture:text-state')!({ sender: {} }, true);
    expect(controller.hasUnsavedText()).toBe(false);
  });
});

describe('quick capture without a quit (unchanged)', () => {
  it('a successful save closes the window and resumes nothing', async () => {
    setText(true);
    await expect(submit()).resolves.toEqual({ ok: true });
    await flushImmediates();
    expect(win.destroyed).toBe(true);
    expect(onQuitResume).not.toHaveBeenCalled();
    expect(onQuitCancelled).not.toHaveBeenCalled();
  });

  it('a frame close asks the page; while the app quits it closes without asking', () => {
    setText(true);
    win.close();
    expect(win.destroyed).toBe(false);
    expect(win.webContents.sent).toContain('quick-capture:close-requested');
    quitting = true;
    win.close();
    expect(win.destroyed).toBe(true);
  });
});
