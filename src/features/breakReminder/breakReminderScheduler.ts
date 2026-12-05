/**
 * Pure break-reminder rules. Time is always passed in, so the rules run against a scripted clock.
 * Nothing here touches the DOM, storage or timers.
 */
/** How often the app ticks the scheduler. */
export const TICK_MS = 30_000;
/** A tick is active only if the last keydown or pointerdown was this recent. */
export const ACTIVE_INPUT_WINDOW_MS = 2 * 60_000;
/** No active tick for this long means the user already had a break: the counter restarts. */
export const BREAK_GAP_MS = 5 * 60_000;
/** The reminder never appears until the user has been quiet for this long. */
export const QUIET_MS = 10_000;
export const DAILY_CAP = 3;

export type TickInput = {
  now: number;
  /** The document is visible and the window is focused. */
  focused: boolean;
  /** Time of the last keydown or pointerdown, or null when there has been none. */
  lastInputAt: number | null;
};

export type ActiveTimeTracker = {
  tick: (input: TickInput) => void;
  /** Continuous active work so far, in milliseconds. */
  workedMs: () => number;
  reset: () => void;
};

/** Tracks continuous active work. Pass the time it starts so the first tick has a baseline. */
export function createActiveTimeTracker(startAt: number): ActiveTimeTracker {
  let worked = 0;
  let lastTickAt = startAt;
  let lastActiveAt: number | null = null;

  return {
    tick({ now, focused, lastInputAt }) {
      // An input stamped after `now` means the clock was set back: it is not evidence of current activity.
      const sinceInput = lastInputAt === null ? null : now - lastInputAt;
      const active = focused && sinceInput !== null && sinceInput >= 0 && sinceInput <= ACTIVE_INPUT_WINDOW_MS;
      // A clock set back makes every stored time unreliable, so it counts as a break: start again.
      const clockWentBack = now < lastTickAt;
      const elapsed = Math.max(0, now - lastTickAt);
      lastTickAt = now;
      const gapped = clockWentBack || (lastActiveAt !== null && now - lastActiveAt >= BREAK_GAP_MS);
      if (gapped) {
        worked = 0;
        lastActiveAt = null;
      }
      if (active) {
        // After a gap the elapsed time is the break itself, so it adds nothing.
        if (!gapped) worked += elapsed;
        lastActiveAt = now;
      }
    },
    workedMs: () => worked,
    reset() {
      worked = 0;
      lastActiveAt = null;
    },
  };
}

export type ShowConditions = {
  enabled: boolean;
  /** Continuous active work that earns a reminder, in milliseconds. */
  intervalMs: number;
  workedMs: number;
  /** Reminders already shown today (already rolled over to 0 on a new day). */
  shownToday: number;
  focused: boolean;
  /** Milliseconds since the last input, or null when there has been none. */
  msSinceInput: number | null;
  /** How long the user must be quiet before the card may appear. */
  quietMs: number;
  modalOpen: boolean;
  onGamesRoute: boolean;
};

/** Every condition of the design's "When the reminder shows" list that the scheduler can judge. */
export function canShowReminder(c: ShowConditions): boolean {
  return (
    c.enabled &&
    c.focused &&
    c.workedMs >= c.intervalMs &&
    c.shownToday < DAILY_CAP &&
    (c.msSinceInput === null || c.msSinceInput >= c.quietMs) &&
    !c.modalOpen &&
    !c.onGamesRoute
  );
}
