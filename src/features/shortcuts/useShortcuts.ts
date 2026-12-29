import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ShortcutPatch, ShortcutsState } from '../../vite-env';
import {
  parseShortcutsState,
  resolveShortcuts,
  shortcutsEnvironment,
  type ResolvedShortcut,
  type ShortcutsEnvironment,
} from './shortcutsState';
import { t } from '../../lib/i18n';

export type ShortcutsApplyResult = { ok: true } | { ok: false; error: string };

export type UseShortcuts = {
  env: ShortcutsEnvironment;
  rows: ResolvedShortcut[];
  /** Main's state has been read (or there is no bridge to read). */
  loaded: boolean;
  loadFailed: boolean;
  busy: boolean;
  apply: (patch: ShortcutPatch) => Promise<ShortcutsApplyResult>;
  resetAll: () => Promise<ShortcutsApplyResult>;
};

const SAVE_FAILED = t('Could not save this shortcut.');

/** Main's `shortcuts:set` error codes (electron/shortcuts/), in words. */
const MAIN_ERRORS: Record<string, string> = {
  'needs-command-or-control': t('Use ⌘ or ⌃ in the shortcut.'),
  'needs-two-modifiers': t('Use at least two modifier keys, one of them ⌘ or ⌃ (for example ⌃⌥⌘N).'),
  locked: t('Unlock Cadence to change shortcuts.'),
  reserved: t('This shortcut is reserved by the system or a Cadence menu.'),
  duplicate: t('Another Cadence shortcut already uses these keys.'),
  'invalid-accelerator': t('Cadence cannot use this key combination.'),
  'missing-key': t('Add a key besides ⌘, ⌃, ⌥ and ⇧.'),
};

export function shortcutErrorText(code: unknown): string {
  // Own keys only: a code such as "__proto__" or "toString" must not read Object.prototype.
  if (typeof code !== 'string' || !Object.prototype.hasOwnProperty.call(MAIN_ERRORS, code)) return SAVE_FAILED;
  return MAIN_ERRORS[code] || SAVE_FAILED;
}

/**
 * Effective shortcuts for this window: the keymap table merged with main's saved bindings. Without
 * the desktop bridge (web build) it shows the defaults and changes nothing.
 */
export function useShortcuts(): UseShortcuts {
  const [state, setState] = useState<ShortcutsState | null>(null);
  const [loaded, setLoaded] = useState(() => typeof window.cadence?.getShortcuts !== 'function');
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);

  const load = useCallback(() => {
    const get = window.cadence?.getShortcuts;
    if (!get) return;
    get().then(
      (raw) => {
        if (!alive.current) return;
        const parsed = parseShortcutsState(raw);
        setState(parsed);
        setLoadFailed(parsed === null);
        setLoaded(true);
      },
      () => {
        if (!alive.current) return;
        setLoadFailed(true);
        setLoaded(true);
      },
    );
  }, []);

  useEffect(() => {
    alive.current = true;
    load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  const settle = useCallback(
    async (call: () => Promise<unknown>): Promise<ShortcutsApplyResult> => {
      setBusy(true);
      try {
        const raw = await call();
        if (!alive.current) return { ok: false, error: SAVE_FAILED };
        const failed = raw && typeof raw === 'object' && (raw as { ok?: unknown }).ok === false;
        if (failed) {
          load();
          return { ok: false, error: shortcutErrorText((raw as { error?: unknown }).error) };
        }
        const parsed = parseShortcutsState(raw);
        if (!parsed) {
          load();
          return { ok: false, error: SAVE_FAILED };
        }
        setState(parsed);
        return { ok: true };
      } catch {
        if (alive.current) load();
        return { ok: false, error: SAVE_FAILED };
      } finally {
        if (alive.current) setBusy(false);
      }
    },
    [load],
  );

  const apply = useCallback(
    (patch: ShortcutPatch) => {
      const set = window.cadence?.setShortcut;
      if (!set) return Promise.resolve<ShortcutsApplyResult>({ ok: false, error: SAVE_FAILED });
      return settle(() => set(patch));
    },
    [settle],
  );

  const resetAll = useCallback(() => {
    const reset = window.cadence?.resetShortcuts;
    if (!reset) return Promise.resolve<ShortcutsApplyResult>({ ok: false, error: SAVE_FAILED });
    return settle(() => reset());
  }, [settle]);

  const env = useMemo(() => shortcutsEnvironment(state?.platform), [state?.platform]);
  const rows = useMemo(() => resolveShortcuts(state), [state]);

  return { env, rows, loaded, loadFailed, busy, apply, resetAll };
}
