import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_BREAK_PREFS,
  breakReminderKey,
  effectiveShownToday,
  localDay,
  readBreakReminderPrefs,
  recordReminderShown,
  setBreakReminderEnabled,
  setBreakReminderInterval,
} from './breakReminderPrefs';

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('breakReminderPrefs', () => {
  it('defaults to off, 60 minutes, no count', () => {
    expect(readBreakReminderPrefs('u1')).toEqual({ enabled: false, intervalMin: 60, day: '', shownToday: 0 });
    expect(readBreakReminderPrefs('u1')).toEqual(DEFAULT_BREAK_PREFS);
  });

  it('uses a per-user key', () => {
    expect(breakReminderKey('u1')).toBe('cadence.breakReminder.v1:u1');
  });

  it('round-trips a stored preference', () => {
    localStorage.setItem(breakReminderKey('u1'), JSON.stringify({ enabled: true, intervalMin: 90, day: '2026-12-05', shownToday: 2 }));
    expect(readBreakReminderPrefs('u1')).toEqual({ enabled: true, intervalMin: 90, day: '2026-12-05', shownToday: 2 });
  });

  it.each([
    ['not json', '{oops'],
    ['an array', '[1]'],
    ['null', 'null'],
    ['a string', '"on"'],
  ])('reads defaults for %s', (_n, raw) => {
    localStorage.setItem(breakReminderKey('u1'), raw);
    expect(readBreakReminderPrefs('u1')).toEqual(DEFAULT_BREAK_PREFS);
  });

  it('falls back field by field on malformed values', () => {
    localStorage.setItem(
      breakReminderKey('u1'),
      JSON.stringify({ enabled: 'yes', intervalMin: 30, day: 5, shownToday: -1 }),
    );
    expect(readBreakReminderPrefs('u1')).toEqual(DEFAULT_BREAK_PREFS);
    localStorage.setItem(breakReminderKey('u1'), JSON.stringify({ enabled: true, shownToday: 1.5, day: 'tomorrow' }));
    expect(readBreakReminderPrefs('u1')).toEqual({ enabled: true, intervalMin: 60, day: '', shownToday: 0 });
  });

  it('keeps accounts apart', () => {
    setBreakReminderEnabled('u1', true);
    setBreakReminderInterval('u1', 45);
    recordReminderShown('u1', '2026-12-05');
    expect(readBreakReminderPrefs('u2')).toEqual(DEFAULT_BREAK_PREFS);
    expect(readBreakReminderPrefs('u1')).toEqual({ enabled: true, intervalMin: 45, day: '2026-12-05', shownToday: 1 });
  });

  it('an empty user id reads defaults and writes nothing', () => {
    setBreakReminderEnabled('', true);
    setBreakReminderInterval('', 90);
    recordReminderShown('', '2026-12-05');
    expect(readBreakReminderPrefs('')).toEqual(DEFAULT_BREAK_PREFS);
    expect(localStorage.length).toBe(0);
  });

  it('never throws when storage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    expect(readBreakReminderPrefs('u1')).toEqual(DEFAULT_BREAK_PREFS);
    expect(() => setBreakReminderEnabled('u1', true)).not.toThrow();
    expect(() => recordReminderShown('u1', '2026-12-05')).not.toThrow();
  });

  it('changing one field keeps the others', () => {
    recordReminderShown('u1', '2026-12-05');
    recordReminderShown('u1', '2026-12-05');
    setBreakReminderEnabled('u1', true);
    setBreakReminderInterval('u1', 90);
    expect(readBreakReminderPrefs('u1')).toEqual({ enabled: true, intervalMin: 90, day: '2026-12-05', shownToday: 2 });
  });

  it('rolls shownToday over when the day changes', () => {
    recordReminderShown('u1', '2026-12-05');
    recordReminderShown('u1', '2026-12-05');
    expect(effectiveShownToday(readBreakReminderPrefs('u1'), '2026-12-05')).toBe(2);
    expect(effectiveShownToday(readBreakReminderPrefs('u1'), '2026-12-06')).toBe(0);
    recordReminderShown('u1', '2026-12-06');
    expect(readBreakReminderPrefs('u1')).toMatchObject({ day: '2026-12-06', shownToday: 1 });
  });

  it('formats the local calendar day', () => {
    expect(localDay(new Date(2026, 0, 9, 23, 59))).toBe('2026-01-09');
    expect(localDay(new Date(2026, 11, 31, 0, 0))).toBe('2026-12-31');
  });

  it('notifies subscribers on a write', async () => {
    const { subscribeBreakReminderPrefs } = await import('./breakReminderPrefs');
    const fn = vi.fn();
    const off = subscribeBreakReminderPrefs(fn);
    setBreakReminderEnabled('u1', true);
    expect(fn).toHaveBeenCalledTimes(1);
    off();
    setBreakReminderEnabled('u1', false);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
