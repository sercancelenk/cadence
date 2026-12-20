'use strict';

/**
 * Keyboard shortcuts in the main process: global shortcuts (macOS only this phase) through Electron's
 * `globalShortcut`, and the effective app-scope bindings that the application menu shows as accelerators.
 *
 * Electron docs (https://electronjs.org/docs/api/global-shortcut): the module cannot be used before the app's
 * `ready` event; `register()` returns whether the shortcut was registered, and when another application
 * already holds the accelerator the call fails silently (returns false). That false is reported here as
 * status 'unavailable' so Settings can say another app uses it.
 *
 * Settings only (userData/shortcuts.json, electron/shortcuts/prefs.cjs). Nothing here reads or writes notes or
 * todos. A pressed global shortcut only calls `onGlobalAction(id)`; the caller applies the lock gate.
 * Changing shortcuts (`set`, `reset`) also needs the lock gate (`deps.contentAllowed`): while the app is locked
 * or signed out they are refused with 'locked'. Reading them (`getState`) stays allowed.
 */

const {
  GLOBAL_SHORTCUTS,
  CUSTOMIZABLE_SHORTCUTS,
  BUILT_IN_ACCELERATORS,
  validateAccelerator,
  normalizeAccelerator,
  findEntry,
} = require('./keymapDefaults.cjs');
const { loadShortcutPrefs, saveShortcutPrefs } = require('./prefs.cjs');

/**
 * @typedef {'registered' | 'off' | 'unavailable' | 'invalid'} ShortcutStatus
 * @typedef {{ id: string; accelerator: string; enabled: boolean; status: ShortcutStatus }} ShortcutStateEntry
 * @typedef {{ platform: string; entries: ShortcutStateEntry[] }} ShortcutsState
 * @typedef {{
 *   register: (accelerator: string, callback: () => void) => boolean;
 *   unregister: (accelerator: string) => void;
 *   unregisterAll: () => void;
 * }} GlobalShortcutApi
 * @typedef {{
 *   platform: string;
 *   fs: typeof import('fs');
 *   filePath: () => string;
 *   getGlobalShortcut: () => GlobalShortcutApi | null | undefined;
 *   onGlobalAction: (id: string) => void;
 *   onAppBindingsChanged?: () => void;
 *   contentAllowed: () => boolean;
 * }} ShortcutsDeps
 */

const KNOWN_IDS = CUSTOMIZABLE_SHORTCUTS.map((e) => e.id);

/** @param {ShortcutsDeps} deps */
function createShortcutsController(deps) {
  const supportsGlobal = deps.platform === 'darwin';
  /** @type {import('./prefs.cjs').ShortcutOverrides} */
  let overrides = {};
  /** @type {Record<string, unknown>} */
  let raw = {};
  let loaded = false;
  let started = false;
  /** id → accelerator registered with globalShortcut by us */
  /** @type {Map<string, string>} */
  const registered = new Map();
  /** @type {Map<string, ShortcutStatus>} */
  const globalStatus = new Map();

  function ensureLoaded() {
    if (loaded) return;
    loaded = true;
    try {
      const result = loadShortcutPrefs(deps.fs, deps.filePath());
      overrides = result.overrides;
      raw = result.raw;
    } catch (err) {
      // loadShortcutPrefs never throws; filePath() could (userData not ready). Defaults then.
      console.warn('[cadence] shortcuts prefs load failed', err);
      overrides = {};
      raw = {};
    }
  }

  /**
   * Accelerator and on/off of every customizable entry, with whether it may be used.
   * An entry is invalid when its accelerator breaks the rules, when a custom accelerator equals a built-in
   * shortcut or another custom one (both lose), or when it is a default that a valid custom binding of another
   * entry already uses: the user's own binding wins and the default is left unbound. That last case comes from
   * files saved before the default existed (Cmd+O for openFile); `set()` still refuses a new binding that
   * collides with any entry. Defaults never collide with each other, see keymapDefaults.test.ts.
   * @param {import('./prefs.cjs').ShortcutOverrides} from
   */
  function computeBindings(from) {
    const rows = CUSTOMIZABLE_SHORTCUTS.map((entry) => {
      const o = from[entry.id];
      const accelerator = o?.accelerator ?? entry.defaultAccelerator;
      const enabled = entry.scope === 'global' ? (o?.enabled ?? entry.defaultEnabled) : true;
      const check = validateAccelerator(accelerator, entry.scope, deps.platform);
      return {
        entry,
        accelerator,
        enabled,
        custom: accelerator !== entry.defaultAccelerator,
        normalized: check.ok ? check.normalized : null,
        valid: check.ok,
      };
    });
    const builtIns = Object.values(BUILT_IN_ACCELERATORS).map((a) => normalizeAccelerator(a, deps.platform));
    for (const row of rows) {
      if (!row.valid || !row.custom) continue;
      if (builtIns.includes(row.normalized)) {
        row.valid = false;
        continue;
      }
      if (rows.some((other) => other !== row && other.custom && other.normalized === row.normalized)) row.valid = false;
    }
    for (const row of rows) {
      if (!row.valid || row.custom) continue;
      if (rows.some((other) => other.custom && other.valid && other.normalized === row.normalized)) row.valid = false;
    }
    return rows;
  }

  /** @returns {ShortcutsState} */
  function getState() {
    ensureLoaded();
    const entries = computeBindings(overrides).map((row) => {
      /** @type {ShortcutStatus} */
      let status;
      if (row.entry.scope === 'global') {
        if (!supportsGlobal || !row.enabled) status = 'off';
        else if (!row.valid) status = 'invalid';
        else if (!started) status = 'unavailable';
        else status = globalStatus.get(row.entry.id) ?? 'unavailable';
      } else {
        status = row.valid ? 'registered' : 'invalid';
      }
      return { id: row.entry.id, accelerator: row.accelerator, enabled: row.enabled, status };
    });
    return { platform: deps.platform, entries };
  }

  function unregisterOurs() {
    const api = deps.getGlobalShortcut();
    for (const accelerator of registered.values()) {
      try {
        api?.unregister(accelerator);
      } catch (err) {
        console.warn('[cadence] globalShortcut.unregister failed', err);
      }
    }
    registered.clear();
  }

  function registerGlobals() {
    if (!supportsGlobal || !started) return;
    unregisterOurs();
    globalStatus.clear();
    const api = deps.getGlobalShortcut();
    for (const row of computeBindings(overrides)) {
      if (row.entry.scope !== 'global') continue;
      const id = row.entry.id;
      if (!row.enabled) {
        globalStatus.set(id, 'off');
        continue;
      }
      if (!row.valid) {
        globalStatus.set(id, 'invalid');
        continue;
      }
      let ok = false;
      try {
        ok = !!api && api.register(row.accelerator, () => deps.onGlobalAction(id)) === true;
      } catch (err) {
        console.warn('[cadence] globalShortcut.register threw', id, err);
        ok = false;
      }
      if (ok) registered.set(id, row.accelerator);
      globalStatus.set(id, ok ? 'registered' : 'unavailable');
    }
  }

  /** Call after the app's `ready` event. Registers the global shortcuts (macOS only). */
  function start() {
    ensureLoaded();
    started = true;
    registerGlobals();
  }

  /** `will-quit`: Electron's example unregisters every shortcut there. */
  function stop() {
    started = false;
    registered.clear();
    globalStatus.clear();
    if (!supportsGlobal) return;
    try {
      deps.getGlobalShortcut()?.unregisterAll();
    } catch (err) {
      console.warn('[cadence] globalShortcut.unregisterAll failed', err);
    }
  }

  /** Fails closed: without a gate function, or when it throws, changes are refused. */
  function changesAllowed() {
    try {
      return typeof deps.contentAllowed === 'function' && deps.contentAllowed() === true;
    } catch (err) {
      console.warn('[cadence] shortcuts lock check failed', err);
      return false;
    }
  }

  /**
   * @param {import('./prefs.cjs').ShortcutOverrides} next
   * @returns {{ ok: true } | { ok: false; error: string }}
   */
  function commit(next) {
    const saved = saveShortcutPrefs(deps.fs, deps.filePath(), raw, next, KNOWN_IDS);
    if (!saved.ok) {
      console.warn('[cadence] shortcuts prefs save failed', saved.error);
      return { ok: false, error: 'save-failed' };
    }
    raw = saved.raw;
    overrides = next;
    registerGlobals();
    try {
      deps.onAppBindingsChanged?.();
    } catch (err) {
      console.warn('[cadence] app menu rebuild failed', err);
    }
    return { ok: true };
  }

  /**
   * `shortcuts:set` { id, accelerator?: string | null (null = default), enabled?: boolean (global only) }.
   * @param {unknown} patch
   * @returns {({ ok: true } | { ok: false; error: string }) & ShortcutsState}
   */
  function set(patch) {
    ensureLoaded();
    const fail = (error) => ({ ok: /** @type {false} */ (false), error, ...getState() });
    if (!changesAllowed()) return fail('locked');
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return fail('invalid-request');
    const p = /** @type {Record<string, unknown>} */ (patch);
    const entry = typeof p.id === 'string' ? findEntry(p.id) : undefined;
    if (!entry) return fail('unknown-shortcut');
    const hasAccel = Object.prototype.hasOwnProperty.call(p, 'accelerator') && p.accelerator !== undefined;
    const hasEnabled = Object.prototype.hasOwnProperty.call(p, 'enabled') && p.enabled !== undefined;
    if (!hasAccel && !hasEnabled) return fail('invalid-request');
    if (hasEnabled && typeof p.enabled !== 'boolean') return fail('invalid-request');
    if (hasEnabled && entry.scope !== 'global') return fail('not-toggleable');
    if (hasAccel && p.accelerator !== null && typeof p.accelerator !== 'string') return fail('invalid-request');

    const current = { ...(overrides[entry.id] ?? {}) };
    if (hasAccel) {
      if (p.accelerator === null) {
        delete current.accelerator;
      } else {
        const accelerator = /** @type {string} */ (p.accelerator);
        const check = validateAccelerator(accelerator, entry.scope, deps.platform);
        if (!check.ok) return fail(check.error);
        const others = computeBindings(overrides).filter((row) => row.entry.id !== entry.id);
        const builtIns = Object.values(BUILT_IN_ACCELERATORS).map((a) => normalizeAccelerator(a, deps.platform));
        if (builtIns.includes(check.normalized) || others.some((row) => row.normalized === check.normalized)) {
          return fail('duplicate');
        }
        if (accelerator === entry.defaultAccelerator) delete current.accelerator;
        else current.accelerator = accelerator;
      }
    }
    if (hasEnabled) {
      if (p.enabled === entry.defaultEnabled) delete current.enabled;
      else current.enabled = /** @type {boolean} */ (p.enabled);
    }
    const next = { ...overrides };
    if (Object.keys(current).length > 0) next[entry.id] = current;
    else delete next[entry.id];
    const result = commit(next);
    return { ...result, ...getState() };
  }

  /** `shortcuts:reset`: every entry back to its default. Refused with 'locked' while the lock gate is closed. */
  function reset() {
    ensureLoaded();
    if (!changesAllowed()) return { ok: /** @type {false} */ (false), error: 'locked', ...getState() };
    const result = commit({});
    return { ...result, ...getState() };
  }

  /**
   * The accelerator to show in a menu for a global entry: only while it is registered.
   * @param {string} id
   */
  function registeredGlobalAccelerator(id) {
    return registered.get(id);
  }

  /**
   * The accelerator for an app entry's menu item, or undefined when its binding is invalid.
   * @param {string} id
   */
  function appAccelerator(id) {
    ensureLoaded();
    const row = computeBindings(overrides).find((r) => r.entry.id === id && r.entry.scope === 'app');
    return row && row.valid ? row.accelerator : undefined;
  }

  return { start, stop, getState, set, reset, registeredGlobalAccelerator, appAccelerator };
}

module.exports = { createShortcutsController, GLOBAL_SHORTCUT_IDS: GLOBAL_SHORTCUTS.map((e) => e.id) };
