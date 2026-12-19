import { afterEach, describe, expect, it } from 'vitest';
import { KEYMAP } from '../../lib/keymap';
import {
  groupShortcuts,
  parseShortcutsState,
  resolveShortcuts,
  shortcutsEnvironment,
  shortcutStatusText,
} from './shortcutsState';

afterEach(() => {
  delete (window as unknown as { cadence?: unknown }).cadence;
});

function setBridge(bridge: Record<string, unknown>) {
  (window as unknown as { cadence: unknown }).cadence = bridge;
}

describe('parseShortcutsState', () => {
  it('keeps well-formed entries and drops the rest', () => {
    expect(
      parseShortcutsState({
        platform: 'darwin',
        entries: [
          { id: 'quickNote', accelerator: 'Control+Alt+Command+J', enabled: true, status: 'registered' },
          { id: 'newTask', accelerator: 'Control+Alt+Command+T', enabled: true, status: 'weird' },
          { id: 'x', accelerator: 3, enabled: true },
          null,
        ],
      }),
    ).toEqual({
      platform: 'darwin',
      entries: [
        { id: 'quickNote', accelerator: 'Control+Alt+Command+J', enabled: true, status: 'registered' },
        { id: 'newTask', accelerator: 'Control+Alt+Command+T', enabled: true },
      ],
    });
  });

  it('reads a refusal or garbage as null', () => {
    expect(parseShortcutsState({ ok: false, error: 'nope' })).toBeNull();
    expect(parseShortcutsState(null)).toBeNull();
    expect(parseShortcutsState({ platform: 'darwin' })).toBeNull();
    expect(parseShortcutsState('x')).toBeNull();
  });
});

describe('resolveShortcuts', () => {
  it('uses defaults without a state', () => {
    const rows = resolveShortcuts(null);
    expect(rows).toHaveLength(KEYMAP.length);
    expect(rows.every((r) => !r.customized)).toBe(true);
    expect(rows.find((r) => r.entry.id === 'todayFocus')?.enabled).toBe(false);
  });

  it('takes main bindings for customizable entries only', () => {
    const rows = resolveShortcuts({
      platform: 'darwin',
      entries: [
        { id: 'quickNote', accelerator: 'Control+Alt+Command+J', enabled: true, status: 'unavailable' },
        { id: 'todayFocus', accelerator: 'Control+Alt+Command+F', enabled: true, status: 'registered' },
        { id: 'commandPalette', accelerator: 'Command+J', enabled: false },
        { id: 'goNotes', accelerator: '', enabled: true },
      ],
    });
    const by = (id: string) => rows.find((r) => r.entry.id === id)!;
    expect(by('quickNote')).toMatchObject({ accelerator: 'Control+Alt+Command+J', status: 'unavailable', customized: true });
    expect(by('todayFocus')).toMatchObject({ enabled: true, customized: true });
    expect(by('commandPalette')).toMatchObject({ accelerator: 'CommandOrControl+K', enabled: true, customized: false });
    // An empty accelerator from main never blanks a row: the default shows.
    expect(by('goNotes')).toMatchObject({ accelerator: 'CommandOrControl+4', customized: false });
    expect(by('newTask')).toMatchObject({ accelerator: 'Control+Alt+Command+T', customized: false });
  });
});

describe('shortcutsEnvironment / groupShortcuts', () => {
  it('web build: built-in shortcuts only, read-only', () => {
    const env = shortcutsEnvironment();
    expect(env).toMatchObject({ globals: false, appMenu: false, editable: false });
    const groups = groupShortcuts(resolveShortcuts(null), env);
    expect(groups.map((g) => g.scope)).toEqual(['app', 'editor', 'planning']);
    expect(groups[0]!.rows.map((r) => r.entry.id)).toEqual(['commandPalette', 'saveNow', 'saveToFile']);
  });

  it('macOS desktop with the bridge: every group, editable', () => {
    setBridge({
      windowChrome: { platform: 'darwin' },
      getShortcuts: async () => ({}),
      setShortcut: async () => ({}),
      onAppCommand: () => () => {},
    });
    const env = shortcutsEnvironment();
    expect(env).toEqual({ platform: 'darwin', globals: true, appMenu: true, editable: true });
    expect(groupShortcuts(resolveShortcuts(null), env).map((g) => g.scope)).toEqual(['global', 'app', 'editor', 'planning']);
  });

  it('Windows/Linux desktop: no background group this phase', () => {
    setBridge({
      windowChrome: { platform: 'win32' },
      getShortcuts: async () => ({}),
      setShortcut: async () => ({}),
      onAppCommand: () => () => {},
    });
    const env = shortcutsEnvironment();
    expect(env.globals).toBe(false);
    expect(groupShortcuts(resolveShortcuts(null), env).map((g) => g.scope)).toEqual(['app', 'editor', 'planning']);
  });
});

describe('shortcutStatusText', () => {
  it('speaks only for global rows', () => {
    const rows = resolveShortcuts({
      platform: 'darwin',
      entries: [
        { id: 'quickNote', accelerator: 'Control+Alt+Command+N', enabled: true, status: 'unavailable' },
        { id: 'newTask', accelerator: 'Control+Alt+Command+T', enabled: true, status: 'registered' },
        { id: 'toggleCadence', accelerator: 'Control+Alt+Command+C', enabled: true, status: 'invalid' },
        { id: 'goTodos', accelerator: 'CommandOrControl+1', enabled: true, status: 'unavailable' },
      ],
    });
    const text = (id: string) => shortcutStatusText(rows.find((r) => r.entry.id === id)!);
    expect(text('quickNote')).toBe('In use by another app');
    expect(text('newTask')).toBeNull();
    expect(text('toggleCadence')).toBe('Not a valid shortcut');
    expect(text('todayFocus')).toBe('Off');
    expect(text('goTodos')).toBeNull();
  });
});
