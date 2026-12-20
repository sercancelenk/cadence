import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
type Entry = { id: string; accelerator: string; enabled: boolean; status: string };
type State = { platform: string; entries: Entry[]; ok?: boolean; error?: string };
type Controller = {
  start: () => void;
  stop: () => void;
  getState: () => State;
  set: (patch: unknown) => State;
  reset: () => State;
  registeredGlobalAccelerator: (id: string) => string | undefined;
  appAccelerator: (id: string) => string | undefined;
};
const { createShortcutsController } = require('./index.cjs') as {
  createShortcutsController: (deps: Record<string, unknown>) => Controller;
};

class FakeGlobalShortcut {
  held = new Map<string, () => void>();
  /** Accelerators another app holds: register() returns false (Electron docs). */
  takenElsewhere = new Set<string>();
  throwOn = new Set<string>();
  register = vi.fn((accel: string, cb: () => void) => {
    if (this.throwOn.has(accel)) throw new Error('conversion failure');
    if (this.takenElsewhere.has(accel) || this.held.has(accel)) return false;
    this.held.set(accel, cb);
    return true;
  });
  unregister = vi.fn((accel: string) => {
    this.held.delete(accel);
  });
  unregisterAll = vi.fn(() => {
    this.held.clear();
  });
  press(accel: string) {
    this.held.get(accel)?.();
  }
}

let dir: string;
let file: string;
let gs: FakeGlobalShortcut;
let onGlobalAction: ReturnType<typeof vi.fn>;
let onAppBindingsChanged: ReturnType<typeof vi.fn>;
let unlocked: boolean;

function make(platform = 'darwin', fsImpl: typeof fs = fs) {
  return createShortcutsController({
    platform,
    fs: fsImpl,
    filePath: () => file,
    getGlobalShortcut: () => gs,
    onGlobalAction,
    onAppBindingsChanged,
    contentAllowed: () => unlocked,
  });
}
const byId = (s: State, id: string) => s.entries.find((e) => e.id === id)!;
const onDisk = () => JSON.parse(fs.readFileSync(file, 'utf8'));

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-shortcuts-ctl-'));
  file = path.join(dir, 'shortcuts.json');
  gs = new FakeGlobalShortcut();
  onGlobalAction = vi.fn();
  onAppBindingsChanged = vi.fn();
  unlocked = true;
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('registration (macOS)', () => {
  it('registers enabled defaults at start; Today focus stays off; a press runs the action', () => {
    const c = make();
    c.start();
    expect([...gs.held.keys()].sort()).toEqual(
      ['Control+Alt+Command+C', 'Control+Alt+Command+N', 'Control+Alt+Command+T', 'Control+Alt+Command+S'].sort(),
    );
    const s = c.getState();
    expect(s.platform).toBe('darwin');
    expect(byId(s, 'quickNote')).toEqual({ id: 'quickNote', accelerator: 'Control+Alt+Command+N', enabled: true, status: 'registered' });
    expect(byId(s, 'todayFocus')).toMatchObject({ enabled: false, status: 'off' });
    expect(byId(s, 'newNote')).toMatchObject({ accelerator: 'CommandOrControl+N', status: 'registered' });
    gs.press('Control+Alt+Command+T');
    expect(onGlobalAction).toHaveBeenCalledWith('newTask');
  });

  it('register() false (taken by another app) → unavailable; a throw → unavailable; others still register', () => {
    gs.takenElsewhere.add('Control+Alt+Command+N');
    gs.throwOn.add('Control+Alt+Command+T');
    const c = make();
    c.start();
    const s = c.getState();
    expect(byId(s, 'quickNote').status).toBe('unavailable');
    expect(byId(s, 'newTask').status).toBe('unavailable');
    expect(byId(s, 'toggleCadence').status).toBe('registered');
    expect(c.registeredGlobalAccelerator('quickNote')).toBeUndefined();
    expect(c.registeredGlobalAccelerator('toggleCadence')).toBe('Control+Alt+Command+C');
  });

  it('a bad prefs file means defaults, and the file is left as it was', () => {
    fs.writeFileSync(file, '{oops');
    const c = make();
    c.start();
    expect(byId(c.getState(), 'quickNote').status).toBe('registered');
    expect(fs.readFileSync(file, 'utf8')).toBe('{oops');
  });

  it('an invalid override, or one on a built-in shortcut, in the file → invalid, not registered', () => {
    fs.writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        overrides: {
          quickNote: { accelerator: 'Alt+N' },
          goNotes: { accelerator: 'CommandOrControl+K' },
        },
      }),
    );
    const c = make();
    c.start();
    const s = c.getState();
    expect(byId(s, 'quickNote').status).toBe('invalid');
    expect(byId(s, 'toggleCadence').status).toBe('registered');
    expect(byId(s, 'goNotes').status).toBe('invalid');
    expect(c.appAccelerator('goNotes')).toBeUndefined();
    expect(gs.register).not.toHaveBeenCalledWith('Alt+N', expect.anything());
  });

  it("a custom binding in the file wins over another entry's default; that default is left unbound", () => {
    fs.writeFileSync(file, JSON.stringify({ version: 1, overrides: { newTask: { accelerator: 'Control+Alt+Command+C' } } }));
    const c = make();
    c.start();
    const s = c.getState();
    expect(byId(s, 'newTask')).toMatchObject({ accelerator: 'Control+Alt+Command+C', status: 'registered' });
    expect(byId(s, 'toggleCadence').status).toBe('invalid');
    gs.press('Control+Alt+Command+C');
    expect(onGlobalAction).toHaveBeenCalledWith('newTask');
    expect(onGlobalAction).not.toHaveBeenCalledWith('toggleCadence');
  });

  it('two custom bindings on the same accelerator both lose; the default that also has it keeps it', () => {
    fs.writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        overrides: { goTodos: { accelerator: 'CommandOrControl+O' }, goNotes: { accelerator: 'CommandOrControl+O' } },
      }),
    );
    const c = make();
    c.start();
    expect(c.appAccelerator('goTodos')).toBeUndefined();
    expect(c.appAccelerator('goNotes')).toBeUndefined();
    expect(c.appAccelerator('openFile')).toBe('CommandOrControl+O');
  });

  it('stop() unregisters everything (will-quit)', () => {
    const c = make();
    c.start();
    c.stop();
    expect(gs.unregisterAll).toHaveBeenCalled();
    expect(gs.held.size).toBe(0);
  });
});

describe('other platforms', () => {
  it.each(['win32', 'linux'])('%s: no global registration, globals report off, app bindings work', (platform) => {
    const c = make(platform);
    c.start();
    expect(gs.register).not.toHaveBeenCalled();
    const s = c.getState();
    expect(s.entries.filter((e) => ['quickNote', 'newTask', 'toggleCadence', 'todayFocus'].includes(e.id)).every((e) => e.status === 'off')).toBe(true);
    expect(c.appAccelerator('openSettings')).toBe('CommandOrControl+,');
    c.stop();
    expect(gs.unregisterAll).not.toHaveBeenCalled();
  });
});

describe('set', () => {
  it('changes a global accelerator: saves, re-registers, rebuilds the menu', () => {
    const c = make();
    c.start();
    const r = c.set({ id: 'quickNote', accelerator: 'Control+Alt+Command+J' });
    expect(r.ok).toBe(true);
    expect(byId(r, 'quickNote')).toMatchObject({ accelerator: 'Control+Alt+Command+J', status: 'registered' });
    expect(gs.held.has('Control+Alt+Command+N')).toBe(false);
    expect(gs.held.has('Control+Alt+Command+J')).toBe(true);
    expect(onDisk().overrides).toEqual({ quickNote: { accelerator: 'Control+Alt+Command+J' } });
    expect(onAppBindingsChanged).toHaveBeenCalledTimes(1);
  });

  it('turns a global on and off', () => {
    const c = make();
    c.start();
    expect(byId(c.set({ id: 'todayFocus', enabled: true }), 'todayFocus').status).toBe('registered');
    expect(gs.held.has('Control+Alt+Command+F')).toBe(true);
    expect(onDisk().overrides).toEqual({ todayFocus: { enabled: true } });
    expect(byId(c.set({ id: 'todayFocus', enabled: false }), 'todayFocus').status).toBe('off');
    expect(gs.held.has('Control+Alt+Command+F')).toBe(false);
    // Back at its default: no override left.
    expect(onDisk().overrides).toEqual({});
  });

  it('accelerator null resets to the default', () => {
    const c = make();
    c.start();
    c.set({ id: 'goTodos', accelerator: 'CommandOrControl+Shift+1' });
    expect(c.appAccelerator('goTodos')).toBe('CommandOrControl+Shift+1');
    const r = c.set({ id: 'goTodos', accelerator: null });
    expect(byId(r, 'goTodos').accelerator).toBe('CommandOrControl+1');
    expect(onDisk().overrides).toEqual({});
  });

  it.each([
    [null, 'invalid-request'],
    [[], 'invalid-request'],
    [{ id: 'nope', accelerator: 'Command+J' }, 'unknown-shortcut'],
    [{ id: 'commandPalette', accelerator: 'Command+J' }, 'unknown-shortcut'],
    [{ id: 'quickNote' }, 'invalid-request'],
    [{ id: 'quickNote', enabled: 'yes' }, 'invalid-request'],
    [{ id: 'quickNote', accelerator: 5 }, 'invalid-request'],
    [{ id: 'newNote', enabled: false }, 'not-toggleable'],
    [{ id: 'quickNote', accelerator: 'Alt+J' }, 'needs-command-or-control'],
    // A global needs two modifiers, one of them Command or Control.
    [{ id: 'newTask', accelerator: 'Command+T' }, 'needs-two-modifiers'],
    [{ id: 'quickNote', accelerator: 'Control+J' }, 'needs-two-modifiers'],
    [{ id: 'quickNote', accelerator: 'Alt+Command+H' }, 'reserved'],
    [{ id: 'quickNote', accelerator: 'Control+Alt+Command' }, 'missing-key'],
    [{ id: 'quickNote', accelerator: 'Command+Q' }, 'reserved'],
    [{ id: 'newNote', accelerator: 'Command+C' }, 'reserved'],
    [{ id: 'quickNote', accelerator: 'Control+Alt+Command+T' }, 'duplicate'],
    // A turned-off global still owns its keys, so turning it on later cannot collide.
    [{ id: 'quickNote', accelerator: 'Control+Alt+Command+F' }, 'duplicate'],
    [{ id: 'newNote', accelerator: 'CommandOrControl+S' }, 'duplicate'],
    [{ id: 'goNotes', accelerator: 'Command+3' }, 'duplicate'],
  ])('refuses %j with %s and changes nothing', (patch, error) => {
    fs.writeFileSync(file, JSON.stringify({ version: 1, keep: true, overrides: {} }));
    const c = make();
    c.start();
    const before = fs.readFileSync(file, 'utf8');
    const r = c.set(patch);
    expect(r).toMatchObject({ ok: false, error });
    expect(r.entries.length).toBeGreaterThan(0);
    expect(fs.readFileSync(file, 'utf8')).toBe(before);
    expect(onAppBindingsChanged).not.toHaveBeenCalled();
  });

  it('two modifiers are enough for a global; an app shortcut may still use one', () => {
    const c = make();
    c.start();
    expect(c.set({ id: 'newTask', accelerator: 'Shift+Command+J' }).ok).toBe(true);
    expect(gs.held.has('Shift+Command+J')).toBe(true);
    expect(c.set({ id: 'quickNote', accelerator: "Control+Alt+'" }).ok).toBe(true);
    expect(c.set({ id: 'goTodos', accelerator: 'Command+J' }).ok).toBe(true);
  });

  it('an old file with a one-modifier global → invalid, not registered', () => {
    fs.writeFileSync(file, JSON.stringify({ version: 1, overrides: { newTask: { accelerator: 'Command+T' } } }));
    const c = make();
    c.start();
    expect(byId(c.getState(), 'newTask')).toMatchObject({ accelerator: 'Command+T', status: 'invalid' });
    expect(gs.register).not.toHaveBeenCalledWith('Command+T', expect.anything());
  });

  it('locked or signed out: set and reset are refused with locked and change nothing; get still works', () => {
    fs.writeFileSync(file, JSON.stringify({ version: 1, overrides: { quickNote: { accelerator: 'Control+Alt+Command+J' } } }));
    const c = make();
    c.start();
    unlocked = false;
    const before = fs.readFileSync(file, 'utf8');
    const r1 = c.set({ id: 'quickNote', accelerator: 'Control+Alt+Command+K' });
    expect(r1).toMatchObject({ ok: false, error: 'locked' });
    expect(byId(r1, 'quickNote').accelerator).toBe('Control+Alt+Command+J');
    const r2 = c.reset();
    expect(r2).toMatchObject({ ok: false, error: 'locked' });
    expect(byId(r2, 'quickNote').accelerator).toBe('Control+Alt+Command+J');
    expect(fs.readFileSync(file, 'utf8')).toBe(before);
    expect(onAppBindingsChanged).not.toHaveBeenCalled();
    expect(gs.held.has('Control+Alt+Command+J')).toBe(true);
    expect(byId(c.getState(), 'quickNote').status).toBe('registered');
    unlocked = true;
    expect(c.set({ id: 'quickNote', accelerator: 'Control+Alt+Command+K' }).ok).toBe(true);
  });

  it('fails closed without a lock gate, or when it throws', () => {
    const noGate = createShortcutsController({
      platform: 'darwin', fs, filePath: () => file, getGlobalShortcut: () => gs, onGlobalAction, onAppBindingsChanged,
    });
    expect(noGate.set({ id: 'goTodos', accelerator: 'Command+J' })).toMatchObject({ ok: false, error: 'locked' });
    expect(noGate.reset()).toMatchObject({ ok: false, error: 'locked' });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const throwing = createShortcutsController({
      platform: 'darwin', fs, filePath: () => file, getGlobalShortcut: () => gs, onGlobalAction, onAppBindingsChanged,
      contentAllowed: () => {
        throw new Error('gate');
      },
    });
    expect(throwing.set({ id: 'goTodos', accelerator: 'Command+J' })).toMatchObject({ ok: false, error: 'locked' });
    expect(fs.existsSync(file)).toBe(false);
    warn.mockRestore();
  });

  it('a failed save changes nothing in memory or registration', () => {
    const failing = { ...fs, renameSync: () => { throw new Error('read-only'); } } as unknown as typeof fs;
    const c = make('darwin', failing);
    c.start();
    const r = c.set({ id: 'quickNote', accelerator: 'Control+Alt+Command+J' });
    expect(r).toMatchObject({ ok: false, error: 'save-failed' });
    expect(byId(r, 'quickNote').accelerator).toBe('Control+Alt+Command+N');
    expect(gs.held.has('Control+Alt+Command+N')).toBe(true);
    expect(onAppBindingsChanged).not.toHaveBeenCalled();
  });

  it('reset puts every default back and keeps unknown keys', () => {
    fs.writeFileSync(file, JSON.stringify({ version: 1, other: 1, overrides: { futureId: { accelerator: 'Command+9' } } }));
    const c = make();
    c.start();
    c.set({ id: 'quickNote', accelerator: 'Control+Alt+Command+J' });
    c.set({ id: 'todayFocus', enabled: true });
    const r = c.reset();
    expect(r.ok).toBe(true);
    expect(byId(r, 'quickNote')).toMatchObject({ accelerator: 'Control+Alt+Command+N', status: 'registered' });
    expect(byId(r, 'todayFocus').status).toBe('off');
    expect(onDisk()).toEqual({ version: 1, other: 1, overrides: { futureId: { accelerator: 'Command+9' } } });
  });
});

describe('a prefs file from a release before File > Open File (Cmd+O)', () => {
  // Written by an earlier release, where Cmd+O was free and the user gave it to Notes.
  const EARLIER_RELEASE_FILE = JSON.stringify({ version: 1, overrides: { goNotes: { accelerator: 'CommandOrControl+O' } } });

  it("keeps the user's Cmd+O; Open File gets no accelerator; loading does not rewrite the file", () => {
    fs.writeFileSync(file, EARLIER_RELEASE_FILE);
    const c = make();
    c.start();
    const s = c.getState();
    expect(byId(s, 'goNotes')).toMatchObject({ accelerator: 'CommandOrControl+O', status: 'registered' });
    expect(c.appAccelerator('goNotes')).toBe('CommandOrControl+O');
    expect(byId(s, 'openFile')).toMatchObject({ accelerator: 'CommandOrControl+O', status: 'invalid' });
    expect(c.appAccelerator('openFile')).toBeUndefined();
    expect(fs.readFileSync(file, 'utf8')).toBe(EARLIER_RELEASE_FILE);
  });

  it('set() still refuses a new binding on Cmd+O, and Open File can take another key', () => {
    fs.writeFileSync(file, EARLIER_RELEASE_FILE);
    const c = make();
    c.start();
    expect(c.set({ id: 'newNote', accelerator: 'CommandOrControl+O' })).toMatchObject({ ok: false, error: 'duplicate' });
    expect(c.set({ id: 'openFile', accelerator: 'CommandOrControl+O' })).toMatchObject({ ok: false, error: 'duplicate' });
    expect(c.set({ id: 'openFile', accelerator: 'CommandOrControl+Shift+O' })).toMatchObject({ ok: true });
    expect(c.appAccelerator('openFile')).toBe('CommandOrControl+Shift+O');
    expect(c.appAccelerator('goNotes')).toBe('CommandOrControl+O');
  });

  it("resetting the user's binding gives Cmd+O back to Open File", () => {
    fs.writeFileSync(file, EARLIER_RELEASE_FILE);
    const c = make();
    c.start();
    expect(c.set({ id: 'goNotes', accelerator: null })).toMatchObject({ ok: true });
    expect(c.appAccelerator('goNotes')).toBe('CommandOrControl+4');
    expect(c.appAccelerator('openFile')).toBe('CommandOrControl+O');
  });
});
