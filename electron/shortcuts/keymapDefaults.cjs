'use strict';

/**
 * Main-process copy of the keymap defaults and the accelerator rules (the renderer's table is
 * src/lib/keymap.ts). Main needs them before the renderer loads: global shortcuts are registered at start,
 * before unlock. electron/shortcuts/keymapParity.test.ts checks that the ids and defaults here equal the
 * renderer table.
 *
 * Pure: no Electron import.
 *
 * Accelerator syntax follows Electron's accelerator docs (modifiers and key codes listed at
 * https://www.electronjs.org/docs/latest/tutorial/keyboard-shortcuts#available-modifiers).
 */

/**
 * @typedef {'global' | 'app'} MainScope
 * @typedef {{ id: string; scope: MainScope; defaultAccelerator: string; defaultEnabled: boolean }} MainKeymapEntry
 */

/** Global shortcuts (macOS only this phase). Customizable and can be turned off. */
/** @type {ReadonlyArray<Readonly<MainKeymapEntry>>} */
const GLOBAL_SHORTCUTS = Object.freeze([
  Object.freeze({ id: 'quickNote', scope: 'global', defaultAccelerator: 'Control+Alt+Command+N', defaultEnabled: true }),
  Object.freeze({ id: 'newTask', scope: 'global', defaultAccelerator: 'Control+Alt+Command+T', defaultEnabled: true }),
  Object.freeze({ id: 'toggleCadence', scope: 'global', defaultAccelerator: 'Control+Alt+Command+C', defaultEnabled: true }),
  Object.freeze({ id: 'todayFocus', scope: 'global', defaultAccelerator: 'Control+Alt+Command+F', defaultEnabled: false }),
  // Show or hide every desktop sticky note (approved decision Y7, ⌃⌥⌘S).
  Object.freeze({ id: 'toggleStickies', scope: 'global', defaultAccelerator: 'Control+Alt+Command+S', defaultEnabled: true }),
]);

/** App shortcuts, served by the application menu (accelerators on its items). Customizable, always on. */
/** @type {ReadonlyArray<Readonly<MainKeymapEntry>>} */
const APP_SHORTCUTS = Object.freeze([
  Object.freeze({ id: 'newNote', scope: 'app', defaultAccelerator: 'CommandOrControl+N', defaultEnabled: true }),
  Object.freeze({ id: 'newTaskInApp', scope: 'app', defaultAccelerator: 'CommandOrControl+Shift+N', defaultEnabled: true }),
  // File > Open File… (phase 3, file mode). Main shows the dialog itself (electron/main.cjs sendAppCommand).
  Object.freeze({ id: 'openFile', scope: 'app', defaultAccelerator: 'CommandOrControl+O', defaultEnabled: true }),
  Object.freeze({ id: 'goTodos', scope: 'app', defaultAccelerator: 'CommandOrControl+1', defaultEnabled: true }),
  Object.freeze({ id: 'goAgenda', scope: 'app', defaultAccelerator: 'CommandOrControl+2', defaultEnabled: true }),
  Object.freeze({ id: 'goPlanning', scope: 'app', defaultAccelerator: 'CommandOrControl+3', defaultEnabled: true }),
  Object.freeze({ id: 'goNotes', scope: 'app', defaultAccelerator: 'CommandOrControl+4', defaultEnabled: true }),
  Object.freeze({ id: 'openSettings', scope: 'app', defaultAccelerator: 'CommandOrControl+,', defaultEnabled: true }),
  Object.freeze({ id: 'showShortcuts', scope: 'app', defaultAccelerator: 'CommandOrControl+/', defaultEnabled: true }),
]);

/** Every entry main can change, global first. */
const CUSTOMIZABLE_SHORTCUTS = Object.freeze([...GLOBAL_SHORTCUTS, ...APP_SHORTCUTS]);

/**
 * Shortcuts the renderer handles itself (not customizable this phase). A custom binding may not take them.
 * Planning's bare 1–4 / 0 need no entry: every custom binding has a modifier.
 */
const BUILT_IN_ACCELERATORS = Object.freeze({
  commandPalette: 'CommandOrControl+K',
  saveNow: 'CommandOrControl+S',
  saveToFile: 'CommandOrControl+Shift+S',
  find: 'CommandOrControl+F',
  strike: 'CommandOrControl+Shift+X',
  bold: 'CommandOrControl+B',
  italic: 'CommandOrControl+I',
});

/**
 * Accelerators of roles in the application menu (electron/main.cjs buildMenu). Two menu items with one
 * accelerator would fight, so a custom binding may not take these either. Main-only rule.
 */
const MENU_ROLE_ACCELERATORS = Object.freeze([
  'CommandOrControl+Z',
  'CommandOrControl+Shift+Z',
  'CommandOrControl+X',
  'CommandOrControl+C',
  'CommandOrControl+V',
  'CommandOrControl+A',
  'CommandOrControl+R',
  'CommandOrControl+Shift+R',
  'CommandOrControl+0',
  'CommandOrControl+Plus',
  'CommandOrControl+=',
  'CommandOrControl+-',
  'Control+Command+F',
]);

/** Taken by macOS or by quitting / closing / hiding the app. From the approved contract. */
const RESERVED_ACCELERATORS = Object.freeze([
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
]);

/**
 * Reserved keys per platform: macOS system keys, and on Windows / Linux the usual close / minimize / quit /
 * full screen / redo keys. src/lib/keymap.ts keeps the same lists (keymapParity.test.ts).
 */
const RESERVED_ACCELERATORS_BY_PLATFORM = Object.freeze({
  darwin: RESERVED_ACCELERATORS,
  win32: Object.freeze(['Control+W', 'Control+M', 'F11', 'Control+Y']),
  linux: Object.freeze(['Control+W', 'Control+M', 'Control+Q', 'F11']),
});

/**
 * @param {string} platform process.platform
 * @returns {ReadonlyArray<string>} the reserved list for it (any other platform uses Linux's)
 */
function reservedAcceleratorsFor(platform) {
  if (platform === 'darwin') return RESERVED_ACCELERATORS_BY_PLATFORM.darwin;
  if (platform === 'win32') return RESERVED_ACCELERATORS_BY_PLATFORM.win32;
  return RESERVED_ACCELERATORS_BY_PLATFORM.linux;
}

const MAX_ACCELERATOR_LENGTH = 64;

const MODIFIER_ALIASES = Object.freeze({
  command: 'Command',
  cmd: 'Command',
  control: 'Control',
  ctrl: 'Control',
  commandorcontrol: 'CommandOrControl',
  cmdorctrl: 'CommandOrControl',
  alt: 'Alt',
  option: 'Alt',
  altgr: 'AltGr',
  shift: 'Shift',
  super: 'Super',
  meta: 'Super',
});

const NAMED_KEYS = Object.freeze([
  'Plus', 'Space', 'Tab', 'Capslock', 'Numlock', 'Scrolllock', 'Backspace', 'Delete', 'Insert', 'Return',
  'Enter', 'Up', 'Down', 'Left', 'Right', 'Home', 'End', 'PageUp', 'PageDown', 'Escape', 'Esc',
  'PrintScreen',
]);
const KEY_ALIASES = Object.freeze({ esc: 'Escape', return: 'Enter' });
// Punctuation key codes as listed in Electron's accelerator docs (the `+` key is written `Plus`).
// `'` is added to match the renderer's recorder (src/lib/keymap.ts CODE_KEYS Quote).
const PUNCTUATION_KEYS = ')!@#$%^&*(:;=<,_->.?/~`{][|\\}"\'';
const MODIFIER_ORDER = ['Control', 'Alt', 'AltGr', 'Shift', 'Command', 'Super'];

/**
 * @param {string} token
 * @returns {string | null} the key's canonical name, or null when Electron lists no such key code
 */
function canonicalKey(token) {
  if (/^[a-z]$/i.test(token)) return token.toUpperCase();
  if (/^[0-9]$/.test(token)) return token;
  if (/^f([1-9]|1[0-9]|2[0-4])$/i.test(token)) return token.toUpperCase();
  if (token.length === 1 && PUNCTUATION_KEYS.includes(token)) return token;
  const lower = token.toLowerCase();
  if (KEY_ALIASES[lower]) return KEY_ALIASES[lower];
  const named = NAMED_KEYS.find((k) => k.toLowerCase() === lower);
  return named ? (KEY_ALIASES[named.toLowerCase()] ?? named) : null;
}

/**
 * Parses an accelerator into modifiers (resolved for the platform) and one key.
 * @param {unknown} accelerator
 * @param {string} platform process.platform
 * @returns {{ ok: true; modifiers: string[]; key: string; normalized: string } | { ok: false; error: string }}
 */
function parseAccelerator(accelerator, platform) {
  if (typeof accelerator !== 'string' || !accelerator || accelerator.length > MAX_ACCELERATOR_LENGTH) {
    return { ok: false, error: 'invalid-accelerator' };
  }
  const isMac = platform === 'darwin';
  const tokens = accelerator.split('+');
  if (tokens.some((t) => t.trim() === '' || t !== t.trim())) return { ok: false, error: 'invalid-accelerator' };
  /** @type {Set<string>} */
  const modifiers = new Set();
  /** @type {string | null} */
  let key = null;
  for (const token of tokens) {
    const mod = MODIFIER_ALIASES[token.toLowerCase()];
    if (mod) {
      if (key !== null) return { ok: false, error: 'invalid-accelerator' };
      let resolved = mod;
      if (mod === 'CommandOrControl') resolved = isMac ? 'Command' : 'Control';
      // Electron docs: Super is Cmd on macOS; Command has no effect on Linux and Windows.
      else if (mod === 'Super' && isMac) resolved = 'Command';
      if (modifiers.has(resolved)) return { ok: false, error: 'invalid-accelerator' };
      modifiers.add(resolved);
      continue;
    }
    if (key !== null) return { ok: false, error: 'invalid-accelerator' };
    key = canonicalKey(token);
    if (key === null) return { ok: false, error: 'invalid-accelerator' };
  }
  if (key === null) return { ok: false, error: 'missing-key' };
  const sorted = MODIFIER_ORDER.filter((m) => modifiers.has(m));
  return { ok: true, modifiers: sorted, key, normalized: [...sorted, key].join('+') };
}

/**
 * @param {string} accelerator
 * @param {string} platform
 * @returns {string | null} a comparable form, or null when it does not parse
 */
function normalizeAccelerator(accelerator, platform) {
  const parsed = parseAccelerator(accelerator, platform);
  return parsed.ok ? parsed.normalized : null;
}

/**
 * Rules for a binding on its own (duplicates are checked by the caller against every other binding).
 * Global and app bindings must use Command or Control: a bare key or an Option-only combination would
 * swallow typing (app) or every app's keys (global). App bindings may also be a bare F1–F24. A global
 * binding needs at least two modifiers (one of them Command or Control): ⌘T alone would take that key from
 * every other app. The platform's reserved keys and the menu roles' keys are refused.
 * @param {unknown} accelerator
 * @param {MainScope} scope
 * @param {string} platform
 * @returns {{ ok: true; normalized: string } | { ok: false; error: string }}
 */
function validateAccelerator(accelerator, scope, platform) {
  const parsed = parseAccelerator(accelerator, platform);
  if (!parsed.ok) return parsed;
  const hasCommandOrControl = parsed.modifiers.includes('Command') || parsed.modifiers.includes('Control');
  const isFunctionKey = /^F([1-9]|1[0-9]|2[0-4])$/.test(parsed.key);
  if (!hasCommandOrControl && !(scope === 'app' && isFunctionKey)) {
    return { ok: false, error: 'needs-command-or-control' };
  }
  const reserved = reservedAcceleratorsFor(platform).map((a) => normalizeAccelerator(a, platform));
  if (reserved.includes(parsed.normalized)) return { ok: false, error: 'reserved' };
  const takenByMenu = MENU_ROLE_ACCELERATORS.map((a) => normalizeAccelerator(a, platform));
  if (takenByMenu.includes(parsed.normalized)) return { ok: false, error: 'reserved' };
  if (scope === 'global' && parsed.modifiers.length < 2) return { ok: false, error: 'needs-two-modifiers' };
  return { ok: true, normalized: parsed.normalized };
}

/** @param {string} id @returns {Readonly<MainKeymapEntry> | undefined} */
function findEntry(id) {
  return CUSTOMIZABLE_SHORTCUTS.find((e) => e.id === id);
}

module.exports = {
  GLOBAL_SHORTCUTS,
  APP_SHORTCUTS,
  CUSTOMIZABLE_SHORTCUTS,
  BUILT_IN_ACCELERATORS,
  MENU_ROLE_ACCELERATORS,
  RESERVED_ACCELERATORS,
  RESERVED_ACCELERATORS_BY_PLATFORM,
  reservedAcceleratorsFor,
  MAX_ACCELERATOR_LENGTH,
  parseAccelerator,
  normalizeAccelerator,
  validateAccelerator,
  findEntry,
};
