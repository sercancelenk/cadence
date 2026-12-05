import { describe, expect, it } from 'vitest';
import {
  ACTIVE_INPUT_WINDOW_MS,
  BREAK_GAP_MS,
  DAILY_CAP,
  QUIET_MS,
  TICK_MS,
  canShowReminder,
  createActiveTimeTracker,
  type ShowConditions,
} from './breakReminderScheduler';

const MIN = 60_000;

/** A scripted clock: advances time and ticks the tracker like the real 30 s interval would. */
function script() {
  let now = 1_000_000;
  const tracker = createActiveTimeTracker(now);
  let lastInputAt: number | null = null;
  return {
    tracker,
    get now() {
      return now;
    },
    input() {
      lastInputAt = now;
    },
    tick(focused = true, advance = TICK_MS) {
      now += advance;
      tracker.tick({ now, focused, lastInputAt });
    },
    /** Time passes with no ticks (sleep), then the user types and the next tick fires. */
    wake(advance: number) {
      now += advance;
      lastInputAt = now - 1_000;
      tracker.tick({ now, focused: true, lastInputAt });
    },
    /** Types at every tick for `ms`. */
    work(ms: number) {
      for (let t = 0; t < ms; t += TICK_MS) {
        now += TICK_MS;
        lastInputAt = now - 1_000;
        tracker.tick({ now, focused: true, lastInputAt });
      }
    },
  };
}

describe('createActiveTimeTracker', () => {
  it('accumulates only on active ticks', () => {
    const s = script();
    s.tick(); // no input yet: inactive
    expect(s.tracker.workedMs()).toBe(0);
    s.input();
    s.tick();
    s.tick();
    expect(s.tracker.workedMs()).toBe(2 * TICK_MS);
  });

  it('counts input only for 2 minutes', () => {
    const s = script();
    s.input();
    for (let i = 0; i < 4; i += 1) s.tick(); // t+30..t+120 s, all within the window
    expect(s.tracker.workedMs()).toBe(4 * TICK_MS);
    s.tick(); // 150 s since input: inactive
    expect(s.tracker.workedMs()).toBe(4 * TICK_MS);
    expect(ACTIVE_INPUT_WINDOW_MS).toBe(2 * MIN);
  });

  it('does not count unfocused or hidden ticks', () => {
    const s = script();
    s.input();
    s.tick(false);
    expect(s.tracker.workedMs()).toBe(0);
  });

  it('keeps the counter across a short pause', () => {
    const s = script();
    s.work(10 * MIN);
    const before = s.tracker.workedMs();
    s.tick(true, 3 * MIN); // 3 minute pause, no input: inactive but below the gap
    expect(s.tracker.workedMs()).toBe(before);
    s.work(MIN);
    expect(s.tracker.workedMs()).toBeGreaterThan(before);
  });

  it('resets after a 5 minute gap without an active tick', () => {
    const s = script();
    s.work(20 * MIN);
    expect(s.tracker.workedMs()).toBeGreaterThan(0);
    s.tick(false, BREAK_GAP_MS);
    expect(s.tracker.workedMs()).toBe(0);
  });

  it('a long hidden gap resets instead of counting on wake', () => {
    const s = script();
    s.work(50 * MIN);
    // lid closed for an hour, then the first tick after wake is active again
    s.wake(60 * MIN);
    expect(s.tracker.workedMs()).toBe(0);
    // and the sleep itself never counted
    s.tick();
    expect(s.tracker.workedMs()).toBe(TICK_MS);
  });

  it('a clock set back does not turn the old input into endless activity', () => {
    const start = 10 * 60 * MIN;
    const tracker = createActiveTimeTracker(start);
    let now = start;
    for (let i = 0; i < 20; i += 1) {
      now += TICK_MS;
      tracker.tick({ now, focused: true, lastInputAt: now - 1_000 });
    }
    const lastInputAt = now - 1_000;
    // The clock is set back an hour; the last input now lies in the future. The user then stays idle.
    now -= 60 * MIN;
    tracker.tick({ now, focused: true, lastInputAt });
    expect(tracker.workedMs()).toBe(0);
    for (let i = 0; i < 60; i += 1) {
      now += TICK_MS;
      tracker.tick({ now, focused: true, lastInputAt });
    }
    expect(tracker.workedMs()).toBe(0);
    // Typing again counts from there.
    now += TICK_MS;
    tracker.tick({ now, focused: true, lastInputAt: now - 1_000 });
    now += TICK_MS;
    tracker.tick({ now, focused: true, lastInputAt: now - 1_000 });
    expect(tracker.workedMs()).toBe(2 * TICK_MS);
  });

  it('reset() clears the counter', () => {
    const s = script();
    s.work(5 * MIN);
    s.tracker.reset();
    expect(s.tracker.workedMs()).toBe(0);
  });
});

const ok: ShowConditions = {
  enabled: true,
  intervalMs: 60 * MIN,
  workedMs: 60 * MIN,
  quietMs: QUIET_MS,
  shownToday: 0,
  focused: true,
  msSinceInput: null,
  modalOpen: false,
  onGamesRoute: false,
};

describe('canShowReminder', () => {
  it('shows when every condition holds', () => {
    expect(canShowReminder(ok)).toBe(true);
  });

  it.each([45, 60, 90] as const)('fires at the %d minute interval, not before', (m) => {
    expect(canShowReminder({ ...ok, intervalMs: m * MIN, workedMs: m * MIN })).toBe(true);
    expect(canShowReminder({ ...ok, intervalMs: m * MIN, workedMs: m * MIN - 1 })).toBe(false);
  });

  it('respects the daily cap', () => {
    expect(DAILY_CAP).toBe(3);
    expect(canShowReminder({ ...ok, shownToday: 2 })).toBe(true);
    expect(canShowReminder({ ...ok, shownToday: 3 })).toBe(false);
  });

  it('waits for a 10 second quiet window', () => {
    expect(QUIET_MS).toBe(10_000);
    expect(canShowReminder({ ...ok, msSinceInput: 9_999 })).toBe(false);
    expect(canShowReminder({ ...ok, msSinceInput: 10_000 })).toBe(true);
  });

  it('is blocked by a modal dialog, the games route, a disabled preference and an unfocused window', () => {
    expect(canShowReminder({ ...ok, modalOpen: true })).toBe(false);
    expect(canShowReminder({ ...ok, onGamesRoute: true })).toBe(false);
    expect(canShowReminder({ ...ok, enabled: false })).toBe(false);
    expect(canShowReminder({ ...ok, focused: false })).toBe(false);
  });
});
