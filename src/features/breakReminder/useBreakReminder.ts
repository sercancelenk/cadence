/**
 * Wires the pure break-reminder rules to the app: one interval timer, two passive input listeners that
 * only store a timestamp, and the current route. Everything runs only while the user has switched the
 * reminder on and the games feature is available; otherwise no timer and no listener exist.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router-dom';
import { PATH_GAMES } from '../../lib/routes';
import {
  effectiveShownToday,
  localDay,
  parseBreakReminderPrefs,
  readBreakReminderPrefs,
  readBreakReminderRaw,
  recordReminderShown,
  subscribeBreakReminderPrefs,
  type BreakReminderPrefs,
} from './breakReminderPrefs';
import { QUIET_MS, TICK_MS, canShowReminder, createActiveTimeTracker, type ActiveTimeTracker } from './breakReminderScheduler';

export type ReminderTiming = {
  tickMs: number;
  /** Replaces the chosen interval; null means "use the preference". */
  intervalMs: number | null;
  quietMs: number;
};

export const PRODUCTION_TIMING: ReminderTiming = { tickMs: TICK_MS, intervalMs: null, quietMs: QUIET_MS };

/**
 * Test-only shortening of the timing. It is read from a build-time variable
 * (`VITE_BREAK_REMINDER_TEST_MS`) that no shipped build sets, so a user cannot reach it: the value is
 * baked into the bundle when it is built, and when it is absent this returns the production timing.
 */
export function timingFromTestBuild(raw: string | undefined): ReminderTiming {
  const ms = raw === undefined ? NaN : Number(raw);
  if (!Number.isInteger(ms) || ms <= 0) return PRODUCTION_TIMING;
  return { tickMs: 250, intervalMs: ms, quietMs: 1_000 };
}

/** True while a modal dialog (an `aria-modal` dialog or an open `<dialog>`) is on screen. */
export function isModalDialogOpen(): boolean {
  return document.querySelector('[role="dialog"][aria-modal="true"], dialog[open]') !== null;
}

function isGamesRoute(pathname: string): boolean {
  return pathname === PATH_GAMES || pathname.startsWith(`${PATH_GAMES}/`);
}

/** The user's stored preference, kept current across the hub row, Settings and the reminder. */
export function useBreakReminderPrefs(userId: string): BreakReminderPrefs {
  const raw = useSyncExternalStore(
    subscribeBreakReminderPrefs,
    () => readBreakReminderRaw(userId),
    () => null,
  );
  return useMemo(() => parseBreakReminderPrefs(raw), [raw]);
}

type Options = { userId: string; gamesOn: boolean; timing: ReminderTiming };

export function useBreakReminder({ userId, gamesOn, timing }: Options): { visible: boolean; dismiss: () => void } {
  const { enabled } = useBreakReminderPrefs(userId);
  const armed = userId !== '' && gamesOn && enabled;
  const { pathname } = useLocation();
  const [shown, setShown] = useState(false);

  // Refs, not state: the timer reads the latest values without restarting and without re-rendering.
  const onGamesRouteRef = useRef(isGamesRoute(pathname));
  const shownRef = useRef(false);
  const trackerRef = useRef<ActiveTimeTracker | null>(null);
  useEffect(() => {
    onGamesRouteRef.current = isGamesRoute(pathname);
  }, [pathname]);

  useEffect(() => {
    if (!armed) return undefined;
    const tracker = createActiveTimeTracker(Date.now());
    trackerRef.current = tracker;
    let lastInputAt: number | null = null;
    const onInput = (): void => {
      lastInputAt = Date.now();
    };
    const listenerOptions = { capture: true, passive: true } as const;
    document.addEventListener('keydown', onInput, listenerOptions);
    document.addEventListener('pointerdown', onInput, listenerOptions);

    const id = window.setInterval(() => {
      const now = Date.now();
      const focused = document.visibilityState === 'visible' && document.hasFocus();
      tracker.tick({ now, focused, lastInputAt });
      if (shownRef.current) return;
      // The freshest stored value: another window may have turned it off or used up today's count.
      const fresh = readBreakReminderPrefs(userId);
      const today = localDay(new Date(now));
      const show = canShowReminder({
        enabled: fresh.enabled,
        intervalMs: timing.intervalMs ?? fresh.intervalMin * 60_000,
        workedMs: tracker.workedMs(),
        shownToday: effectiveShownToday(fresh, today),
        focused,
        msSinceInput: lastInputAt === null ? null : now - lastInputAt,
        quietMs: timing.quietMs,
        modalOpen: isModalDialogOpen(),
        onGamesRoute: onGamesRouteRef.current,
      });
      if (!show) return;
      tracker.reset();
      recordReminderShown(userId, today);
      shownRef.current = true;
      setShown(true);
    }, timing.tickMs);

    return () => {
      window.clearInterval(id);
      document.removeEventListener('keydown', onInput, listenerOptions);
      document.removeEventListener('pointerdown', onInput, listenerOptions);
      trackerRef.current = null;
      shownRef.current = false;
      setShown(false);
    };
  }, [armed, userId, timing]);

  const dismiss = useCallback(() => {
    shownRef.current = false;
    // The clock restarts from the dismissal, so a dismissed card never comes straight back.
    trackerRef.current?.reset();
    setShown(false);
  }, []);

  return { visible: armed && shown, dismiss };
}
