/**
 * Maths behind the sidebar quick-access strip: which destinations the user opens most.
 * Pure on purpose (the clock is injected) so it is easy to test; storage lives in the hook.
 * A viewer convenience only: nothing here touches workspace data.
 */

/** Visits per destination id, per local calendar day (`YYYY-MM-DD`). */
export type VisitLog = Readonly<Record<string, Readonly<Record<string, number>>>>;

/** Days that still count; older days are dropped on every write. Age 0 is today. */
export const QUICK_ACCESS_WINDOW_DAYS = 14;
export const QUICK_ACCESS_MAX_ITEMS = 5;
/** A visit loses half its weight every this many days. */
export const QUICK_ACCESS_HALF_LIFE_DAYS = 3;
/** Destinations that are never counted nor shown (Home sits right below the strip). */
export const QUICK_ACCESS_EXCLUDED: ReadonlySet<string> = new Set(['home']);

const MAX_DESTINATIONS = 64;
const MAX_COUNT_PER_DAY = 10_000;
const DAY_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

/** Local calendar day of a date. */
export function dayKey(date: Date): string {
  const y = String(date.getFullYear()).padStart(4, '0');
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function dayNumber(key: string): number | null {
  const m = DAY_KEY.exec(key);
  if (!m) return null;
  // UTC arithmetic on the calendar date, so a DST change never makes a day 23 or 25 hours long.
  return Math.round(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / DAY_MS);
}

/** Days a stored day may lie ahead of today and still count (a time-zone change); further is a wrong clock. */
const MAX_FUTURE_DAYS = 1;

/**
 * Whole days from `key` to `today`. A day slightly in the future counts as today; one further
 * ahead (written while the clock was wrong) is invalid, so it is dropped instead of keeping full
 * weight until the calendar catches up.
 */
function ageInDays(key: string, todayNumber: number): number | null {
  const n = dayNumber(key);
  if (n === null || n - todayNumber > MAX_FUTURE_DAYS) return null;
  return Math.max(0, todayNumber - n);
}

function prune(log: VisitLog, today: Date): VisitLog {
  const todayNumber = dayNumber(dayKey(today));
  if (todayNumber === null) return {};
  const next: Record<string, Record<string, number>> = {};
  for (const [id, days] of Object.entries(log)) {
    const kept: Record<string, number> = {};
    for (const [key, count] of Object.entries(days)) {
      const age = ageInDays(key, todayNumber);
      if (age !== null && age < QUICK_ACCESS_WINDOW_DAYS && count > 0) kept[key] = count;
    }
    if (Object.keys(kept).length > 0) next[id] = kept;
  }
  return next;
}

/** Adds one visit to `id` for today and drops days outside the window. Excluded ids are ignored. */
export function recordVisit(log: VisitLog, id: string, today: Date): VisitLog {
  if (QUICK_ACCESS_EXCLUDED.has(id)) return log;
  const key = dayKey(today);
  const current = log[id]?.[key] ?? 0;
  const next = prune(log, today);
  return {
    ...next,
    [id]: { ...next[id], [key]: Math.min(current + 1, MAX_COUNT_PER_DAY) },
  };
}

/** score = sum of count x 0.5^(age / half-life) over the window. */
export function scoreDestination(days: Readonly<Record<string, number>> | undefined, today: Date): number {
  if (!days) return 0;
  const todayNumber = dayNumber(dayKey(today));
  if (todayNumber === null) return 0;
  let score = 0;
  for (const [key, count] of Object.entries(days)) {
    const age = ageInDays(key, todayNumber);
    if (age === null || age >= QUICK_ACCESS_WINDOW_DAYS) continue;
    score += count * 0.5 ** (age / QUICK_ACCESS_HALF_LIFE_DAYS);
  }
  return score;
}

/** Age of the most recent day with a visit (smaller is more recent); Infinity when there is none. */
function lastVisitAge(days: Readonly<Record<string, number>> | undefined, today: Date): number {
  const todayNumber = dayNumber(dayKey(today));
  if (!days || todayNumber === null) return Infinity;
  let best = Infinity;
  for (const [key, count] of Object.entries(days)) {
    const age = ageInDays(key, todayNumber);
    if (age !== null && age < QUICK_ACCESS_WINDOW_DAYS && count > 0 && age < best) best = age;
  }
  return best;
}

/**
 * The destinations to show: the top five by score (ties go to the most recent visit), returned in
 * `orderedIds` order (the sidebar's own order) so icons do not jump around as counts change.
 * Nothing visited yet means nothing is shown.
 */
export function rankDestinations(log: VisitLog, orderedIds: readonly string[], today: Date): string[] {
  const scored = orderedIds
    .filter((id) => !QUICK_ACCESS_EXCLUDED.has(id))
    .map((id, index) => ({ id, index, score: scoreDestination(log[id], today), age: lastVisitAge(log[id], today) }))
    .filter((c) => c.score > 0);
  const top = [...scored]
    .sort((a, b) => b.score - a.score || a.age - b.age || a.index - b.index)
    .slice(0, QUICK_ACCESS_MAX_ITEMS);
  return top.sort((a, b) => a.index - b.index).map((c) => c.id);
}

/** Reads a stored log. Anything missing, unparseable or of the wrong shape is "no data", never an error. */
export function parseVisitLog(raw: string | null): VisitLog {
  if (raw === null) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
  const out: Record<string, Record<string, number>> = {};
  for (const [id, days] of Object.entries(parsed as Record<string, unknown>).slice(0, MAX_DESTINATIONS)) {
    if (typeof days !== 'object' || days === null || Array.isArray(days)) continue;
    const kept: Record<string, number> = {};
    for (const [key, count] of Object.entries(days as Record<string, unknown>)) {
      if (dayNumber(key) === null) continue;
      if (typeof count !== 'number' || !Number.isFinite(count) || count <= 0) continue;
      kept[key] = Math.min(Math.floor(count), MAX_COUNT_PER_DAY);
    }
    if (Object.keys(kept).length > 0) out[id] = kept;
  }
  return out;
}

export function serialiseVisitLog(log: VisitLog): string {
  return JSON.stringify(log);
}
