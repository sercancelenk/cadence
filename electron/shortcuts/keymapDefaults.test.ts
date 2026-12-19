import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
type Entry = { id: string; scope: 'global' | 'app'; defaultAccelerator: string; defaultEnabled: boolean };
type Check = { ok: true; normalized: string } | { ok: false; error: string };
const km = require('./keymapDefaults.cjs') as {
  GLOBAL_SHORTCUTS: Entry[];
  APP_SHORTCUTS: Entry[];
  CUSTOMIZABLE_SHORTCUTS: Entry[];
  BUILT_IN_ACCELERATORS: Record<string, string>;
  MENU_ROLE_ACCELERATORS: string[];
  RESERVED_ACCELERATORS: string[];
  RESERVED_ACCELERATORS_BY_PLATFORM: Record<string, string[]>;
  reservedAcceleratorsFor: (p: string) => string[];
  parseAccelerator: (a: unknown, p: string) => { ok: boolean; normalized?: string; error?: string };
  normalizeAccelerator: (a: string, p: string) => string | null;
  validateAccelerator: (a: unknown, scope: 'global' | 'app', p: string) => Check;
};

const PLATFORMS = ['darwin', 'win32', 'linux'];

describe('keymap defaults', () => {
  it('ids are unique', () => {
    const ids = km.CUSTOMIZABLE_SHORTCUTS.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('global defaults are the approved ones (Today focus off, sticky notes ⌃⌥⌘S)', () => {
    expect(km.GLOBAL_SHORTCUTS.map((e) => [e.id, e.defaultAccelerator, e.defaultEnabled])).toEqual([
      ['quickNote', 'Control+Alt+Command+N', true],
      ['newTask', 'Control+Alt+Command+T', true],
      ['toggleCadence', 'Control+Alt+Command+C', true],
      ['todayFocus', 'Control+Alt+Command+F', false],
      ['toggleStickies', 'Control+Alt+Command+S', true],
    ]);
  });

  it.each(PLATFORMS)('every default is valid and no two defaults collide (%s)', (platform) => {
    const seen = new Map<string, string>();
    for (const e of km.CUSTOMIZABLE_SHORTCUTS) {
      const check = km.validateAccelerator(e.defaultAccelerator, e.scope, platform);
      // Global shortcuts are macOS only this phase; Command does nothing on Windows and Linux.
      if (e.scope === 'global' && platform !== 'darwin') continue;
      expect(check, `${e.id} on ${platform}`).toMatchObject({ ok: true });
      if (!check.ok) continue;
      expect(seen.get(check.normalized), `${e.id} collides`).toBeUndefined();
      seen.set(check.normalized, e.id);
    }
    for (const accel of [...Object.values(km.BUILT_IN_ACCELERATORS), ...km.MENU_ROLE_ACCELERATORS]) {
      const n = km.normalizeAccelerator(accel, platform);
      expect(n).not.toBeNull();
      expect(seen.get(n as string), `${accel} collides with a default`).toBeUndefined();
    }
  });
});

describe('parseAccelerator', () => {
  it('resolves CommandOrControl per platform and sorts modifiers', () => {
    expect(km.normalizeAccelerator('CommandOrControl+Shift+n', 'darwin')).toBe('Shift+Command+N');
    expect(km.normalizeAccelerator('CmdOrCtrl+Shift+n', 'win32')).toBe('Control+Shift+N');
    expect(km.normalizeAccelerator('Command+Alt+Control+N', 'darwin')).toBe(
      km.normalizeAccelerator('Control+Alt+Command+N', 'darwin'),
    );
    expect(km.normalizeAccelerator('Option+Cmd+Esc', 'darwin')).toBe('Alt+Command+Escape');
    expect(km.normalizeAccelerator('Super+K', 'darwin')).toBe('Command+K');
  });

  it.each([
    ['', 'invalid-accelerator'],
    ['Command+', 'invalid-accelerator'],
    ['Command++', 'invalid-accelerator'],
    ['Command+Shift', 'missing-key'],
    ['Command+N+M', 'invalid-accelerator'],
    ['N+Command', 'invalid-accelerator'],
    ['Command+Command+N', 'invalid-accelerator'],
    ['Command+Ö', 'invalid-accelerator'],
    ['Command+F25', 'invalid-accelerator'],
    [' Command+N', 'invalid-accelerator'],
    [`Command+${'A'.repeat(70)}`, 'invalid-accelerator'],
  ])('rejects %j', (accel, error) => {
    expect(km.parseAccelerator(accel, 'darwin')).toEqual({ ok: false, error });
  });

  it('rejects non-strings', () => {
    expect(km.parseAccelerator(42, 'darwin').ok).toBe(false);
    expect(km.parseAccelerator(null, 'darwin').ok).toBe(false);
  });

  it('accepts listed punctuation and named keys', () => {
    for (const a of ['Command+,', 'Command+/', 'Command+Plus', 'Command+Space', 'Command+F12', 'Command+Up', "Command+'"]) {
      expect(km.parseAccelerator(a, 'darwin').ok, a).toBe(true);
    }
  });
});

describe('validateAccelerator', () => {
  it('requires Command or Control for global and app bindings', () => {
    expect(km.validateAccelerator('Alt+N', 'global', 'darwin')).toEqual({ ok: false, error: 'needs-command-or-control' });
    expect(km.validateAccelerator('Alt+Shift+N', 'app', 'darwin')).toEqual({ ok: false, error: 'needs-command-or-control' });
    expect(km.validateAccelerator('N', 'app', 'darwin')).toEqual({ ok: false, error: 'needs-command-or-control' });
    expect(km.validateAccelerator('F5', 'global', 'darwin')).toEqual({ ok: false, error: 'needs-command-or-control' });
    expect(km.validateAccelerator('F5', 'app', 'darwin').ok).toBe(true);
    expect(km.validateAccelerator('Control+Alt+J', 'global', 'darwin').ok).toBe(true);
  });

  it('a global binding needs at least two modifiers, one of them Command or Control', () => {
    expect(km.validateAccelerator('Command+T', 'global', 'darwin')).toEqual({ ok: false, error: 'needs-two-modifiers' });
    expect(km.validateAccelerator('Control+T', 'global', 'darwin')).toEqual({ ok: false, error: 'needs-two-modifiers' });
    expect(km.validateAccelerator('Super+T', 'global', 'darwin')).toEqual({ ok: false, error: 'needs-two-modifiers' });
    expect(km.validateAccelerator('Alt+Shift+T', 'global', 'darwin')).toEqual({ ok: false, error: 'needs-command-or-control' });
    expect(km.validateAccelerator('Shift+Command+T', 'global', 'darwin').ok).toBe(true);
    expect(km.validateAccelerator('Control+Alt+Command+N', 'global', 'darwin').ok).toBe(true);
    // App bindings keep the one-modifier rule.
    expect(km.validateAccelerator('Command+T', 'app', 'darwin').ok).toBe(true);
  });

  it('requires a non-modifier key', () => {
    expect(km.validateAccelerator('Control+Alt+Command', 'global', 'darwin')).toEqual({ ok: false, error: 'missing-key' });
  });

  it.each([
    'Command+Q', 'Command+W', 'Command+H', 'Command+M', 'Command+Tab', 'Command+Space', 'Control+Space',
    'Control+Alt+Space', 'Command+Shift+3', 'Command+Shift+4', 'Command+Shift+5', 'CommandOrControl+q',
    'Alt+Command+H', 'Option+Cmd+h',
  ])('refuses reserved %s on macOS', (accel) => {
    expect(km.validateAccelerator(accel, 'global', 'darwin')).toEqual({ ok: false, error: 'reserved' });
  });

  it.each([
    ['win32', ['Control+W', 'CmdOrCtrl+w', 'Control+M', 'F11', 'Control+Y']],
    ['linux', ['Control+W', 'Control+M', 'Control+Q', 'CommandOrControl+q', 'F11']],
  ])('refuses the reserved keys on %s', (platform, accels) => {
    for (const accel of accels) {
      expect(km.validateAccelerator(accel, 'app', platform), accel).toEqual({ ok: false, error: 'reserved' });
    }
  });

  it('each platform refuses only its own reserved keys', () => {
    expect(km.validateAccelerator('Control+Y', 'app', 'linux').ok).toBe(true);
    expect(km.validateAccelerator('Control+Q', 'app', 'win32').ok).toBe(true);
    expect(km.validateAccelerator('F11', 'app', 'darwin').ok).toBe(true);
    expect(km.validateAccelerator('Control+W', 'app', 'darwin').ok).toBe(true);
    expect(km.validateAccelerator('Control+Space', 'app', 'win32').ok).toBe(true);
    expect(km.reservedAcceleratorsFor('freebsd')).toEqual(km.RESERVED_ACCELERATORS_BY_PLATFORM.linux);
  });

  it('refuses accelerators of app menu roles (copy, paste, undo…)', () => {
    expect(km.validateAccelerator('Command+C', 'app', 'darwin')).toEqual({ ok: false, error: 'reserved' });
    expect(km.validateAccelerator('Control+V', 'app', 'win32')).toEqual({ ok: false, error: 'reserved' });
  });
});
