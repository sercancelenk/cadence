/**
 * Per-user storage for the break reminder. One localStorage object per user. This is a per-viewer
 * convenience only: it never touches workspace data, backups or sync, a failed read means defaults,
 * and a failed write is ignored. An empty user id reads defaults and writes nothing.
 */

export const INTERVAL_CHOICES = [45, 60, 90] as const;
export type IntervalMin = (typeof INTERVAL_CHOICES)[number];

export type BreakReminderPrefs = {
  enabled: boolean;
  intervalMin: IntervalMin;
  /** Local `YYYY-MM-DD` that `shownToday` belongs to; empty when nothing has been shown yet. */
  day: string;
  shownToday: number;
};

export const DEFAULT_BREAK_PREFS: BreakReminderPrefs = { enabled: false, intervalMin: 60, day: '', shownToday: 0 };

const KEY_PREFIX = 'cadence.breakReminder.v1';
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function breakReminderKey(userId: string): string {
  return `${KEY_PREFIX}:${userId}`;
}

/** The local calendar day of `date` as `YYYY-MM-DD`. */
export function localDay(date: Date): string {
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${mm}-${dd}`;
}

function isIntervalChoice(v: unknown): v is IntervalMin {
  return INTERVAL_CHOICES.some((c) => c === v);
}

/** Field-by-field forgiving parse of a stored string. Never throws. */
export function parseBreakReminderPrefs(raw: string | null): BreakReminderPrefs {
  if (raw === null) return DEFAULT_BREAK_PREFS;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return DEFAULT_BREAK_PREFS;
    const o = parsed as Record<string, unknown>;
    return {
      enabled: o.enabled === true,
      intervalMin: isIntervalChoice(o.intervalMin) ? o.intervalMin : DEFAULT_BREAK_PREFS.intervalMin,
      day: typeof o.day === 'string' && DAY_PATTERN.test(o.day) ? o.day : '',
      shownToday: typeof o.shownToday === 'number' && Number.isInteger(o.shownToday) && o.shownToday >= 0 ? o.shownToday : 0,
    };
  } catch {
    return DEFAULT_BREAK_PREFS;
  }
}

/** The stored string for `userId`, or null when missing, unreadable or the user id is empty. */
export function readBreakReminderRaw(userId: string): string | null {
  if (!userId) return null;
  try {
    return localStorage.getItem(breakReminderKey(userId));
  } catch {
    return null;
  }
}

export function readBreakReminderPrefs(userId: string): BreakReminderPrefs {
  return parseBreakReminderPrefs(readBreakReminderRaw(userId));
}

/** Count of reminders that count against today's cap: the stored count only while `day` is today. */
export function effectiveShownToday(prefs: BreakReminderPrefs, today: string): number {
  return prefs.day === today ? prefs.shownToday : 0;
}

const listeners = new Set<() => void>();

/** In-window change notification so the hub row, Settings and the reminder layer stay in step. */
export function subscribeBreakReminderPrefs(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Read-modify-write on the freshest stored value, so another window's count is never clobbered. */
function update(userId: string, patch: (current: BreakReminderPrefs) => BreakReminderPrefs): void {
  if (!userId) return;
  try {
    localStorage.setItem(breakReminderKey(userId), JSON.stringify(patch(readBreakReminderPrefs(userId))));
  } catch {
    /* ignore: the preference simply is not remembered */
  }
  listeners.forEach((l) => l());
}

export function setBreakReminderEnabled(userId: string, enabled: boolean): void {
  update(userId, (p) => ({ ...p, enabled }));
}

export function setBreakReminderInterval(userId: string, intervalMin: IntervalMin): void {
  update(userId, (p) => ({ ...p, intervalMin }));
}

/** Counts one shown reminder against `today`, starting a fresh count when the stored day is older. */
export function recordReminderShown(userId: string, today: string): void {
  update(userId, (p) => ({ ...p, day: today, shownToday: effectiveShownToday(p, today) + 1 }));
}
