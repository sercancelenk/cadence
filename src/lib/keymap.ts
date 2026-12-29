/**
 * Cadence keymap: the one table of keyboard shortcuts. Settings → Keyboard shortcuts, the ⌘/ cheat
 * sheet and the user guide are built from it. Main keeps its own copy of the global defaults
 * (electron/shortcuts/keymapDefaults.cjs) and registers them; a test keeps both in step.
 *
 * Accelerators use Electron's accelerator syntax ("Control+Alt+Command+N", "CommandOrControl+,").
 * Built-in entries are listed read-only: their keys are handled where they always were (command
 * palette, save, find, editor marks, Planning cards) and are not changed from here.
 */

import { t, tc } from './i18n';

export type KeymapScope = 'global' | 'app' | 'editor' | 'planning';

export type KeymapId =
  // global (macOS, registered by main while Cadence runs in the background)
  | 'quickNote'
  | 'newTask'
  | 'toggleCadence'
  | 'todayFocus'
  | 'toggleStickies'
  // app (app menu items; main sends them to this window as `app:command`)
  | 'newNote'
  | 'newTaskInApp'
  | 'openFile'
  | 'goTodos'
  | 'goAgenda'
  | 'goPlanning'
  | 'goNotes'
  | 'openSettings'
  | 'showShortcuts'
  // built-in, read-only
  | 'commandPalette'
  | 'saveNow'
  | 'saveToFile'
  | 'find'
  | 'bold'
  | 'italic'
  | 'strike'
  | 'planningMoveToQuadrant'
  | 'planningUnsorted';

export type KeymapEntry = {
  id: KeymapId;
  scope: KeymapScope;
  label: string;
  /** Electron accelerator; null for keys that are not one (Planning's bare 1–4 / 0 on a focused card). */
  defaultAccelerator: string | null;
  /** macOS symbols for the default (⌃⌥⌘N). */
  display: string;
  customizable: boolean;
  defaultEnabled: boolean;
};

export const KEYMAP: readonly KeymapEntry[] = [
  { id: 'quickNote', scope: 'global', label: t('Quick note'), defaultAccelerator: 'Control+Alt+Command+N', display: '⌃⌥⌘N', customizable: true, defaultEnabled: true },
  { id: 'newTask', scope: 'global', label: t('New task'), defaultAccelerator: 'Control+Alt+Command+T', display: '⌃⌥⌘T', customizable: true, defaultEnabled: true },
  { id: 'toggleCadence', scope: 'global', label: t('Show or hide Cadence'), defaultAccelerator: 'Control+Alt+Command+C', display: '⌃⌥⌘C', customizable: true, defaultEnabled: true },
  { id: 'todayFocus', scope: 'global', label: t('Open Today focus (Planning)'), defaultAccelerator: 'Control+Alt+Command+F', display: '⌃⌥⌘F', customizable: true, defaultEnabled: false },
  { id: 'toggleStickies', scope: 'global', label: t('Show or hide sticky notes'), defaultAccelerator: 'Control+Alt+Command+S', display: '⌃⌥⌘S', customizable: true, defaultEnabled: true },

  { id: 'newNote', scope: 'app', label: t('New note'), defaultAccelerator: 'CommandOrControl+N', display: '⌘N', customizable: true, defaultEnabled: true },
  { id: 'newTaskInApp', scope: 'app', label: t('New task'), defaultAccelerator: 'CommandOrControl+Shift+N', display: '⇧⌘N', customizable: true, defaultEnabled: true },
  { id: 'openFile', scope: 'app', label: t('Open a file (edit it in File mode)'), defaultAccelerator: 'CommandOrControl+O', display: '⌘O', customizable: true, defaultEnabled: true },
  { id: 'goTodos', scope: 'app', label: t('Go to To-dos'), defaultAccelerator: 'CommandOrControl+1', display: '⌘1', customizable: true, defaultEnabled: true },
  { id: 'goAgenda', scope: 'app', label: t('Go to Agenda'), defaultAccelerator: 'CommandOrControl+2', display: '⌘2', customizable: true, defaultEnabled: true },
  { id: 'goPlanning', scope: 'app', label: t('Go to Planning'), defaultAccelerator: 'CommandOrControl+3', display: '⌘3', customizable: true, defaultEnabled: true },
  { id: 'goNotes', scope: 'app', label: t('Go to Notes'), defaultAccelerator: 'CommandOrControl+4', display: '⌘4', customizable: true, defaultEnabled: true },
  { id: 'openSettings', scope: 'app', label: t('Settings'), defaultAccelerator: 'CommandOrControl+,', display: '⌘,', customizable: true, defaultEnabled: true },
  { id: 'showShortcuts', scope: 'app', label: t('Keyboard shortcuts'), defaultAccelerator: 'CommandOrControl+/', display: '⌘/', customizable: true, defaultEnabled: true },
  { id: 'commandPalette', scope: 'app', label: t('Command palette'), defaultAccelerator: 'CommandOrControl+K', display: '⌘K', customizable: false, defaultEnabled: true },
  { id: 'saveNow', scope: 'app', label: t('Save now'), defaultAccelerator: 'CommandOrControl+S', display: '⌘S', customizable: false, defaultEnabled: true },
  { id: 'saveToFile', scope: 'app', label: t('Save the open note or Tools tab as a file'), defaultAccelerator: 'CommandOrControl+Shift+S', display: '⇧⌘S', customizable: false, defaultEnabled: true },

  { id: 'find', scope: 'editor', label: t('Find and replace'), defaultAccelerator: 'CommandOrControl+F', display: '⌘F', customizable: false, defaultEnabled: true },
  { id: 'bold', scope: 'editor', label: t('Bold'), defaultAccelerator: 'CommandOrControl+B', display: '⌘B', customizable: false, defaultEnabled: true },
  { id: 'italic', scope: 'editor', label: t('Italic'), defaultAccelerator: 'CommandOrControl+I', display: '⌘I', customizable: false, defaultEnabled: true },
  { id: 'strike', scope: 'editor', label: t('Strikethrough'), defaultAccelerator: 'CommandOrControl+Shift+X', display: '⇧⌘X', customizable: false, defaultEnabled: true },

  { id: 'planningMoveToQuadrant', scope: 'planning', label: t('Move the focused card to box 1–4'), defaultAccelerator: null, display: '1–4', customizable: false, defaultEnabled: true },
  { id: 'planningUnsorted', scope: 'planning', label: t('Move the focused card to Unsorted'), defaultAccelerator: null, display: '0', customizable: false, defaultEnabled: true },
];

export const KEYMAP_SCOPE_ORDER: readonly KeymapScope[] = ['global', 'app', 'editor', 'planning'];

export const KEYMAP_SCOPE_LABEL: Record<KeymapScope, string> = {
  global: t('Anywhere (background)'),
  app: tc('shortcuts', 'App'),
  editor: tc('shortcuts', 'Editor'),
  planning: t('Planning'),
};

export function keymapEntry(id: string): KeymapEntry | undefined {
  return KEYMAP.find((e) => e.id === id);
}

/** Global ids and their defaults, in table order (main keeps the same list). */
export function globalKeymapDefaults(): Array<{ id: KeymapId; accelerator: string; enabled: boolean }> {
  return KEYMAP.filter((e) => e.scope === 'global').map((e) => ({
    id: e.id,
    accelerator: e.defaultAccelerator ?? '',
    enabled: e.defaultEnabled,
  }));
}

// ─── Accelerator parsing ────────────────────────────────────────────────────

export type ModifierName = 'Control' | 'Alt' | 'Shift' | 'Command' | 'Super';

/** Modifier aliases Electron accepts, mapped to one name. `CommandOrControl` depends on the platform. */
const MODIFIER_ALIASES: Record<string, ModifierName | 'CommandOrControl'> = {
  command: 'Command',
  cmd: 'Command',
  control: 'Control',
  ctrl: 'Control',
  commandorcontrol: 'CommandOrControl',
  cmdorctrl: 'CommandOrControl',
  alt: 'Alt',
  option: 'Alt',
  altgr: 'Alt',
  shift: 'Shift',
  super: 'Super',
  meta: 'Super',
};

/** macOS order of modifier symbols (Apple HIG): ⌃ ⌥ ⇧ ⌘. */
const MODIFIER_ORDER: readonly ModifierName[] = ['Control', 'Alt', 'Shift', 'Command', 'Super'];

const MAC_SYMBOL: Record<ModifierName, string> = {
  Control: '⌃',
  Alt: '⌥',
  Shift: '⇧',
  Command: '⌘',
  Super: '⌘',
};

const OTHER_LABEL: Record<ModifierName, string> = {
  Control: 'Ctrl',
  Alt: 'Alt',
  Shift: 'Shift',
  Command: 'Super',
  Super: 'Super',
};

export type ParsedAccelerator = { modifiers: ModifierName[]; key: string | null };

function isMac(platform: string): boolean {
  return platform === 'darwin';
}

/**
 * Splits an accelerator into a sorted, de-duplicated modifier list and its one key (upper-cased
 * letters). `CommandOrControl` resolves to Command on macOS and Control elsewhere. "Plus" is the
 * accelerator name of the + key, so "Command+Plus" splits cleanly on "+".
 */
export function parseAccelerator(accel: string, platform: string): ParsedAccelerator {
  const parts = accel.split('+').map((p) => p.trim()).filter((p) => p.length > 0);
  const mods = new Set<ModifierName>();
  let key: string | null = null;
  for (const part of parts) {
    const alias = MODIFIER_ALIASES[part.toLowerCase()];
    if (alias === 'CommandOrControl') mods.add(isMac(platform) ? 'Command' : 'Control');
    else if (alias) mods.add(alias);
    else key = part.length === 1 ? part.toUpperCase() : normalizeKeyName(part);
  }
  return { modifiers: MODIFIER_ORDER.filter((m) => mods.has(m)), key };
}

const KEY_NAME_ALIASES: Record<string, string> = {
  enter: 'Return',
  return: 'Return',
  esc: 'Escape',
  escape: 'Escape',
  space: 'Space',
  tab: 'Tab',
  backspace: 'Backspace',
  delete: 'Delete',
  up: 'Up',
  down: 'Down',
  left: 'Left',
  right: 'Right',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  plus: 'Plus',
};

function normalizeKeyName(name: string): string {
  const alias = KEY_NAME_ALIASES[name.toLowerCase()];
  if (alias) return alias;
  if (/^f\d{1,2}$/i.test(name)) return name.toUpperCase();
  return name;
}

/** One spelling per binding on this platform, for equality checks ("CmdOrCtrl+n" = "Command+N" on macOS). */
export function canonicalAccelerator(accel: string, platform: string): string {
  const { modifiers, key } = parseAccelerator(accel, platform);
  return [...modifiers, key ?? ''].join('+');
}

const KEY_SYMBOL: Record<string, string> = {
  Return: '↩',
  Escape: '⎋',
  Space: 'Space',
  Tab: '⇥',
  Backspace: '⌫',
  Delete: '⌦',
  Up: '↑',
  Down: '↓',
  Left: '←',
  Right: '→',
  Plus: '+',
};

/** "Control+Alt+Command+N" → "⌃⌥⌘N" on macOS, "Ctrl+Alt+Super+N" elsewhere. */
export function acceleratorToDisplay(accel: string, platform: string): string {
  const { modifiers, key } = parseAccelerator(accel, platform);
  const keyLabel = key ? (isMac(platform) ? KEY_SYMBOL[key] ?? key : key === 'Plus' ? '+' : key) : '';
  if (isMac(platform)) return modifiers.map((m) => MAC_SYMBOL[m]).join('') + keyLabel;
  return [...modifiers.map((m) => OTHER_LABEL[m]), keyLabel].filter(Boolean).join('+');
}

/** What a row shows: its accelerator on this platform, or the fixed label of a non-accelerator key. */
export function entryDisplay(entry: KeymapEntry, accelerator: string | null, platform: string): string {
  if (!accelerator) return entry.display;
  return acceleratorToDisplay(accelerator, platform);
}

// ─── Validation ─────────────────────────────────────────────────────────────

/** Keys macOS or Cadence itself needs; a custom shortcut may not take them. */
export const RESERVED_ACCELERATORS: readonly string[] = [
  'Command+Q',
  'Command+W',
  'Command+H',
  'Alt+Command+H',
  'Command+M',
  'Command+Tab',
  'Command+Space',
  'Control+Space',
  'Control+Alt+Space',
  'Command+Shift+3',
  'Command+Shift+4',
  'Command+Shift+5',
];

/**
 * Reserved keys per platform, the same lists main uses (electron/shortcuts/keymapDefaults.cjs
 * RESERVED_ACCELERATORS_BY_PLATFORM): macOS system keys; on Windows and Linux close, minimize, quit, full
 * screen and redo.
 */
export const RESERVED_ACCELERATORS_BY_PLATFORM: Readonly<Record<'darwin' | 'win32' | 'linux', readonly string[]>> = {
  darwin: RESERVED_ACCELERATORS,
  win32: ['Control+W', 'Control+M', 'F11', 'Control+Y'],
  linux: ['Control+W', 'Control+M', 'Control+Q', 'F11'],
};

/** The reserved list for a platform; any platform other than macOS and Windows uses Linux's, as main does. */
export function reservedAcceleratorsFor(platform: string): readonly string[] {
  if (platform === 'darwin') return RESERVED_ACCELERATORS_BY_PLATFORM.darwin;
  if (platform === 'win32') return RESERVED_ACCELERATORS_BY_PLATFORM.win32;
  return RESERVED_ACCELERATORS_BY_PLATFORM.linux;
}

export type AcceleratorProblem =
  | 'empty'
  | 'no-key'
  | 'needs-command-or-control'
  | 'needs-two-modifiers'
  | 'reserved'
  | 'duplicate';

export type AcceleratorCheck =
  | { ok: true }
  | { ok: false; problem: AcceleratorProblem; message: string; conflictId?: KeymapId };

/**
 * Checks a custom binding, by the same rules main applies (electron/shortcuts/keymapDefaults.cjs):
 * a key that is not a modifier, and ⌘ or ⌃ (Ctrl), except that an app shortcut may be a bare function
 * key (F1–F24). An app menu accelerator without ⌘/⌃ would otherwise swallow ordinary typing. The
 * platform's reserved keys are refused. A background (global) shortcut needs at least two modifiers,
 * one of them ⌘ or ⌃, so it does not take a plain ⌘T from every other app.
 */
export function validateCustomAccelerator(
  accel: string,
  platform: string,
  scope: KeymapScope = 'global',
): AcceleratorCheck {
  if (!accel.trim()) return { ok: false, problem: 'empty', message: t('Press a key combination.') };
  const { modifiers, key } = parseAccelerator(accel, platform);
  if (!key) return { ok: false, problem: 'no-key', message: t('Add a key besides ⌘, ⌃, ⌥ and ⇧.') };
  const functionKey = /^F([1-9]|1[0-9]|2[0-4])$/.test(key);
  if (!modifiers.includes('Command') && !modifiers.includes('Control') && !(scope === 'app' && functionKey)) {
    return {
      ok: false,
      problem: 'needs-command-or-control',
      message: isMac(platform) ? t('Use ⌘ or ⌃ in the shortcut.') : t('Use Ctrl in the shortcut.'),
    };
  }
  const canonical = canonicalAccelerator(accel, platform);
  if (reservedAcceleratorsFor(platform).some((r) => canonicalAccelerator(r, platform) === canonical)) {
    return { ok: false, problem: 'reserved', message: t('This shortcut is reserved by the system.') };
  }
  if (scope === 'global' && modifiers.length < 2) {
    return {
      ok: false,
      problem: 'needs-two-modifiers',
      message: isMac(platform)
        ? t('Use at least two modifier keys, one of them ⌘ or ⌃ (for example ⌃⌥⌘N).')
        : t('Use at least two modifier keys, one of them Ctrl (for example Ctrl+Alt+N).'),
    };
  }
  return { ok: true };
}

export type EffectiveBinding = { id: KeymapId; accelerator: string | null; enabled: boolean };

/**
 * The entry (other than `id`) whose effective binding is the same key combination, or undefined.
 * Built-in entries count, so ⌘K or ⌘S cannot be taken, and so does a background shortcut that is
 * switched off (main refuses those too: switching it on later would clash).
 */
export function findDuplicate(
  id: KeymapId,
  accel: string,
  bindings: readonly EffectiveBinding[],
  platform: string,
): KeymapId | undefined {
  const target = canonicalAccelerator(accel, platform);
  for (const b of bindings) {
    if (b.id === id || !b.accelerator) continue;
    if (canonicalAccelerator(b.accelerator, platform) === target) return b.id;
  }
  return undefined;
}

/** {@link validateCustomAccelerator} plus a duplicate check against every other effective binding. */
export function checkCustomAccelerator(
  id: KeymapId,
  accel: string,
  bindings: readonly EffectiveBinding[],
  platform: string,
): AcceleratorCheck {
  const base = validateCustomAccelerator(accel, platform, keymapEntry(id)?.scope);
  if (!base.ok) return base;
  const conflictId = findDuplicate(id, accel, bindings, platform);
  if (conflictId) {
    const other = keymapEntry(conflictId);
    return {
      ok: false,
      problem: 'duplicate',
      message: t('Already used by “{name}”.', { name: other?.label ?? conflictId }),
      conflictId,
    };
  }
  return { ok: true };
}

// ─── Recording ──────────────────────────────────────────────────────────────

/** The parts of a KeyboardEvent the recorder reads (keeps the helper testable without a DOM). */
export type KeyLike = {
  key: string;
  code: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
};

const CODE_KEYS: Record<string, string> = {
  Comma: ',',
  Period: '.',
  Slash: '/',
  Semicolon: ';',
  Quote: "'",
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Minus: '-',
  Equal: '=',
  Backquote: '`',
  Space: 'Space',
  Enter: 'Return',
  NumpadEnter: 'Return',
  Tab: 'Tab',
  Backspace: 'Backspace',
  Delete: 'Delete',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
};

const MODIFIER_KEY_VALUES = new Set(['Meta', 'Control', 'Alt', 'Shift', 'OS', 'AltGraph', 'CapsLock', 'Fn']);

/**
 * The accelerator for a key press, or null while only modifiers are held. Reads the physical key
 * (`code`) so a Turkish or other non-Latin layout records the same "N" as a US one, and ⌥ does not
 * turn a letter into a special character.
 */
export function acceleratorFromKeyEvent(e: KeyLike, platform: string): string | null {
  if (MODIFIER_KEY_VALUES.has(e.key)) return null;
  let key: string | null = null;
  const letter = /^Key([A-Z])$/.exec(e.code);
  const digit = /^(?:Digit|Numpad)(\d)$/.exec(e.code);
  const fn = /^F(\d{1,2})$/.exec(e.code);
  if (letter) key = letter[1]!;
  else if (digit) key = digit[1]!;
  else if (fn) key = `F${fn[1]}`;
  else if (CODE_KEYS[e.code]) key = CODE_KEYS[e.code]!;
  if (!key) return null;
  const mods: string[] = [];
  if (e.ctrlKey) mods.push('Control');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  if (e.metaKey) mods.push(isMac(platform) ? 'Command' : 'Super');
  return [...mods, key].join('+');
}

/** Symbols for the modifiers held so far, shown while recording ("⌃⌥…"). */
export function heldModifiersDisplay(e: Pick<KeyLike, 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>, platform: string): string {
  const mods: ModifierName[] = [];
  if (e.ctrlKey) mods.push('Control');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  if (e.metaKey) mods.push(isMac(platform) ? 'Command' : 'Super');
  if (isMac(platform)) return mods.map((m) => MAC_SYMBOL[m]).join('');
  return mods.map((m) => OTHER_LABEL[m]).join('+');
}
