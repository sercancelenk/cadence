import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  KEYMAP,
  acceleratorFromKeyEvent,
  acceleratorToDisplay,
  canonicalAccelerator,
  checkCustomAccelerator,
  findDuplicate,
  globalKeymapDefaults,
  heldModifiersDisplay,
  parseAccelerator,
  reservedAcceleratorsFor,
  validateCustomAccelerator,
  type EffectiveBinding,
  type KeyLike,
} from './keymap';

const defaults: EffectiveBinding[] = KEYMAP.map((e) => ({
  id: e.id,
  accelerator: e.defaultAccelerator,
  enabled: e.defaultEnabled,
}));

function key(code: string, mods: Partial<KeyLike> = {}, keyValue = 'x'): KeyLike {
  return { key: keyValue, code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods };
}

describe('KEYMAP table', () => {
  it('has unique ids', () => {
    const ids = KEYMAP.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('has the approved global defaults, with Today focus off', () => {
    expect(globalKeymapDefaults()).toEqual([
      { id: 'quickNote', accelerator: 'Control+Alt+Command+N', enabled: true },
      { id: 'newTask', accelerator: 'Control+Alt+Command+T', enabled: true },
      { id: 'toggleCadence', accelerator: 'Control+Alt+Command+C', enabled: true },
      { id: 'todayFocus', accelerator: 'Control+Alt+Command+F', enabled: false },
      { id: 'toggleStickies', accelerator: 'Control+Alt+Command+S', enabled: true },
    ]);
  });

  it('shows each default with the symbols its display field names (macOS)', () => {
    for (const e of KEYMAP) {
      if (!e.defaultAccelerator) continue;
      expect(acceleratorToDisplay(e.defaultAccelerator, 'darwin'), e.id).toBe(e.display);
    }
  });

  it('every customizable default passes its own validation, on macOS and elsewhere', () => {
    for (const e of KEYMAP.filter((x) => x.customizable)) {
      for (const platform of ['darwin', 'win32', 'linux']) {
        expect(validateCustomAccelerator(e.defaultAccelerator ?? '', platform, e.scope), `${e.id} ${platform}`).toEqual({ ok: true });
      }
    }
  });

  it('no two defaults share a key combination on any platform', () => {
    for (const platform of ['darwin', 'win32', 'linux']) {
      for (const e of KEYMAP) {
        if (!e.defaultAccelerator) continue;
        expect(findDuplicate(e.id, e.defaultAccelerator, defaults, platform), `${e.id} ${platform}`).toBeUndefined();
      }
    }
  });

  it('global shortcuts are customizable; built-in ones are not', () => {
    for (const e of KEYMAP.filter((x) => x.scope === 'global')) expect(e.customizable).toBe(true);
    for (const id of ['commandPalette', 'saveNow', 'saveToFile', 'find', 'bold', 'italic', 'strike', 'planningMoveToQuadrant', 'planningUnsorted']) {
      expect(KEYMAP.find((e) => e.id === id)?.customizable, id).toBe(false);
    }
  });

  it('has no ⌘L insert-link entry (the rich editor has no link command to call from a key)', () => {
    expect(KEYMAP.some((e) => e.defaultAccelerator?.endsWith('+L'))).toBe(false);
  });
});

describe('parseAccelerator / canonicalAccelerator', () => {
  it('resolves CommandOrControl per platform and accepts aliases in any order', () => {
    expect(parseAccelerator('CommandOrControl+Shift+n', 'darwin')).toEqual({ modifiers: ['Shift', 'Command'], key: 'N' });
    expect(parseAccelerator('CmdOrCtrl+n', 'win32')).toEqual({ modifiers: ['Control'], key: 'N' });
    expect(canonicalAccelerator('Cmd+Option+Ctrl+n', 'darwin')).toBe(canonicalAccelerator('Control+Alt+Command+N', 'darwin'));
    expect(canonicalAccelerator('CommandOrControl+1', 'darwin')).toBe('Command+1');
    expect(canonicalAccelerator('CommandOrControl+1', 'linux')).toBe('Control+1');
    expect(parseAccelerator('Command+Shift', 'darwin').key).toBeNull();
    expect(parseAccelerator('Command+enter', 'darwin').key).toBe('Return');
  });
});

describe('acceleratorToDisplay', () => {
  it('uses ⌃⌥⇧⌘ order on macOS and Ctrl+… elsewhere', () => {
    expect(acceleratorToDisplay('Command+Alt+Control+N', 'darwin')).toBe('⌃⌥⌘N');
    expect(acceleratorToDisplay('CommandOrControl+Shift+N', 'darwin')).toBe('⇧⌘N');
    expect(acceleratorToDisplay('CommandOrControl+Shift+N', 'win32')).toBe('Ctrl+Shift+N');
    expect(acceleratorToDisplay('CommandOrControl+,', 'linux')).toBe('Ctrl+,');
    expect(acceleratorToDisplay('Command+Up', 'darwin')).toBe('⌘↑');
  });
});

describe('validateCustomAccelerator', () => {
  it('needs a non-modifier key and ⌘ or ⌃', () => {
    expect(validateCustomAccelerator('', 'darwin')).toMatchObject({ ok: false, problem: 'empty' });
    expect(validateCustomAccelerator('Command+Shift', 'darwin')).toMatchObject({ ok: false, problem: 'no-key' });
    expect(validateCustomAccelerator('Alt+N', 'darwin')).toMatchObject({ ok: false, problem: 'needs-command-or-control' });
    expect(validateCustomAccelerator('Alt+Shift+N', 'darwin')).toMatchObject({ ok: false, problem: 'needs-command-or-control' });
    expect(validateCustomAccelerator('N', 'darwin')).toMatchObject({ ok: false, problem: 'needs-command-or-control' });
    expect(validateCustomAccelerator('Control+Alt+N', 'darwin')).toEqual({ ok: true });
    expect(validateCustomAccelerator('Command+Shift+J', 'darwin')).toEqual({ ok: true });
  });

  it('refuses reserved system keys, however they are spelled', () => {
    for (const r of [
      'Command+Q',
      'CmdOrCtrl+W',
      'Command+H',
      'Command+M',
      'Command+Tab',
      'Command+Space',
      'Control+Space',
      'Alt+Control+Space',
      'Shift+Command+3',
      'Command+Shift+4',
      'CommandOrControl+Shift+5',
    ]) {
      expect(validateCustomAccelerator(r, 'darwin'), r).toMatchObject({ ok: false, problem: 'reserved' });
    }
    expect(validateCustomAccelerator('Command+Shift+6', 'darwin')).toEqual({ ok: true });
    // The macOS list applies on macOS only (Windows and Linux have their own lists).
    expect(validateCustomAccelerator('Control+Space', 'win32', 'app')).toEqual({ ok: true });
  });

  it('lets an app shortcut (not a background one) be a bare function key', () => {
    expect(validateCustomAccelerator('F5', 'darwin', 'app')).toEqual({ ok: true });
    expect(validateCustomAccelerator('F5', 'darwin', 'global')).toMatchObject({ problem: 'needs-command-or-control' });
    expect(validateCustomAccelerator('F5', 'darwin')).toMatchObject({ problem: 'needs-command-or-control' });
    expect(validateCustomAccelerator('Shift+N', 'darwin', 'app')).toMatchObject({ problem: 'needs-command-or-control' });
    expect(checkCustomAccelerator('goTodos', 'F6', defaults, 'darwin')).toEqual({ ok: true });
    expect(checkCustomAccelerator('quickNote', 'F6', defaults, 'darwin')).toMatchObject({ ok: false });
  });
});

describe('duplicates', () => {
  it('finds another enabled binding with the same keys, built-in ones included', () => {
    expect(findDuplicate('quickNote', 'Command+K', defaults, 'darwin')).toBe('commandPalette');
    expect(findDuplicate('quickNote', 'Command+N', defaults, 'darwin')).toBe('newNote');
    expect(findDuplicate('newNote', 'CmdOrCtrl+N', defaults, 'darwin')).toBeUndefined();
    expect(findDuplicate('quickNote', 'Control+Alt+Command+T', defaults, 'darwin')).toBe('newTask');
  });

  it('counts a background shortcut that is switched off (Today focus by default), as main does', () => {
    expect(findDuplicate('quickNote', 'Control+Alt+Command+F', defaults, 'darwin')).toBe('todayFocus');
  });

  it('checkCustomAccelerator names the entry that already uses the keys', () => {
    const r = checkCustomAccelerator('goTodos', 'Command+S', defaults, 'darwin');
    expect(r).toMatchObject({ ok: false, problem: 'duplicate', conflictId: 'saveNow' });
    if (!r.ok) expect(r.message).toContain('Save now');
    expect(checkCustomAccelerator('goTodos', 'Command+Q', defaults, 'darwin')).toMatchObject({ problem: 'reserved' });
    expect(checkCustomAccelerator('goTodos', 'Command+Shift+1', defaults, 'darwin')).toEqual({ ok: true });
  });
});

describe('acceleratorFromKeyEvent', () => {
  it('waits while only modifiers are held', () => {
    expect(acceleratorFromKeyEvent(key('MetaLeft', { metaKey: true }, 'Meta'), 'darwin')).toBeNull();
    expect(acceleratorFromKeyEvent(key('ShiftLeft', { shiftKey: true }, 'Shift'), 'darwin')).toBeNull();
    expect(heldModifiersDisplay({ metaKey: true, ctrlKey: true, altKey: false, shiftKey: false }, 'darwin')).toBe('⌃⌘');
  });

  it('reads the physical key, so ⌥ letters and non-Latin layouts record the letter', () => {
    // ⌃⌥⌘N on macOS: `key` is "˜" (or a Turkish layout letter); `code` is KeyN.
    expect(acceleratorFromKeyEvent(key('KeyN', { ctrlKey: true, altKey: true, metaKey: true }, '˜'), 'darwin')).toBe(
      'Control+Alt+Command+N',
    );
    expect(acceleratorFromKeyEvent(key('KeyI', { metaKey: true }, 'ı'), 'darwin')).toBe('Command+I');
    expect(acceleratorFromKeyEvent(key('Digit3', { metaKey: true, shiftKey: true }, '#'), 'darwin')).toBe('Shift+Command+3');
    expect(acceleratorFromKeyEvent(key('Comma', { metaKey: true }, ','), 'darwin')).toBe('Command+,');
    expect(acceleratorFromKeyEvent(key('Slash', { ctrlKey: true }, '/'), 'win32')).toBe('Control+/');
    expect(acceleratorFromKeyEvent(key('F5', { ctrlKey: true }, 'F5'), 'linux')).toBe('Control+F5');
    expect(acceleratorFromKeyEvent(key('ArrowUp', { metaKey: true }, 'ArrowUp'), 'darwin')).toBe('Command+Up');
  });

  it('round-trips: a recorded binding is the same binding as the default it matches', () => {
    const recorded = acceleratorFromKeyEvent(key('KeyN', { ctrlKey: true, altKey: true, metaKey: true }), 'darwin')!;
    expect(canonicalAccelerator(recorded, 'darwin')).toBe(canonicalAccelerator('Control+Alt+Command+N', 'darwin'));
    expect(validateCustomAccelerator(recorded, 'darwin')).toEqual({ ok: true });
  });

  it('ignores keys it cannot name', () => {
    expect(acceleratorFromKeyEvent(key('IntlRo', { metaKey: true }, 'ro'), 'darwin')).toBeNull();
  });
});

describe('user guide', () => {
  const guide = readFileSync('docs/USER-GUIDE.md', 'utf8');
  const section = guide.slice(guide.indexOf('## Keyboard shortcuts'), guide.indexOf('## Privacy in one paragraph'));

  it('lists every keymap entry with its default keys', () => {
    expect(section.length).toBeGreaterThan(0);
    for (const e of KEYMAP) {
      if (e.id.startsWith('go')) continue; // one row: ⌘1 / ⌘2 / ⌘3 / ⌘4
      expect(section, e.id).toContain(`| ${e.display} |`);
    }
    expect(section).toContain('| ⌘1 / ⌘2 / ⌘3 / ⌘4 |');
  });

  it('no longer claims ⌘K inserts a link in the editor', () => {
    expect(section).not.toMatch(/⌘K \(in editor\)/);
    expect(section).not.toMatch(/Insert link/);
  });
});

describe('background shortcuts need two modifiers (same rule as main)', () => {
  it('refuses one modifier for a global, accepts two with ⌘ or ⌃, keeps one for app shortcuts', () => {
    expect(validateCustomAccelerator('Command+T', 'darwin', 'global')).toMatchObject({ ok: false, problem: 'needs-two-modifiers' });
    expect(validateCustomAccelerator('Control+T', 'darwin')).toMatchObject({ ok: false, problem: 'needs-two-modifiers' });
    expect(validateCustomAccelerator('Alt+Shift+T', 'darwin', 'global')).toMatchObject({ problem: 'needs-command-or-control' });
    expect(validateCustomAccelerator('Shift+Command+T', 'darwin', 'global')).toEqual({ ok: true });
    expect(validateCustomAccelerator('Control+Alt+Command+N', 'darwin', 'global')).toEqual({ ok: true });
    expect(validateCustomAccelerator('Command+T', 'darwin', 'app')).toEqual({ ok: true });
    const r = checkCustomAccelerator('newTask', 'Command+T', defaults, 'darwin');
    expect(r).toMatchObject({ ok: false, problem: 'needs-two-modifiers' });
    if (!r.ok) expect(r.message).toMatch(/two modifier keys/);
  });
});

describe('reserved keys per platform (same lists as main)', () => {
  it('refuses ⌥⌘H on macOS', () => {
    expect(validateCustomAccelerator('Alt+Command+H', 'darwin', 'app')).toMatchObject({ problem: 'reserved' });
    expect(validateCustomAccelerator('Option+Cmd+H', 'darwin')).toMatchObject({ problem: 'reserved' });
  });

  it.each([
    ['win32', ['Control+W', 'CmdOrCtrl+W', 'Control+M', 'F11', 'Control+Y']],
    ['linux', ['Control+W', 'Control+M', 'Control+Q', 'F11']],
  ])('refuses the reserved keys on %s', (platform, accels) => {
    for (const a of accels) {
      expect(validateCustomAccelerator(a, platform, 'app'), a).toMatchObject({ ok: false, problem: 'reserved' });
    }
  });

  it('each platform refuses only its own', () => {
    expect(validateCustomAccelerator('Control+Y', 'linux', 'app')).toEqual({ ok: true });
    expect(validateCustomAccelerator('Control+Q', 'win32', 'app')).toEqual({ ok: true });
    expect(validateCustomAccelerator('F11', 'darwin', 'app')).toEqual({ ok: true });
    expect(reservedAcceleratorsFor('freebsd')).toEqual(reservedAcceleratorsFor('linux'));
  });
});

describe("the ' key (Quote)", () => {
  it('records and validates like main', () => {
    const accel = acceleratorFromKeyEvent(
      { key: "'", code: 'Quote', metaKey: true, ctrlKey: true, altKey: false, shiftKey: false },
      'darwin',
    );
    expect(accel).toBe("Control+Command+'");
    expect(validateCustomAccelerator(accel!, 'darwin', 'global')).toEqual({ ok: true });
  });
});
