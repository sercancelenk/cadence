import { describe, expect, it } from 'vitest';
import {
  QUICK_ACCESS_WINDOW_DAYS,
  dayKey,
  parseVisitLog,
  rankDestinations,
  recordVisit,
  scoreDestination,
  serialiseVisitLog,
  type VisitLog,
} from './quickAccess';

const TODAY = new Date(2026, 11, 3, 12, 0, 0);
const daysAgo = (n: number) => new Date(2026, 11, 3 - n, 12, 0, 0);
const key = (n: number) => dayKey(daysAgo(n));
const ORDER = ['home', 'agenda', 'planning', 'todos', 'notes', 'analytics', 'document', 'sketch'];

/** A log with `count` visits per listed destination, all `age` days ago. */
const logOf = (entries: Record<string, [age: number, count: number][]>): VisitLog =>
  Object.fromEntries(
    Object.entries(entries).map(([id, days]) => [id, Object.fromEntries(days.map(([age, count]) => [key(age), count]))]),
  );

describe('recordVisit', () => {
  it('adds one visit to today and keeps counting on the same day', () => {
    let log: VisitLog = {};
    log = recordVisit(log, 'todos', TODAY);
    log = recordVisit(log, 'todos', TODAY);
    expect(log).toEqual({ todos: { [key(0)]: 2 } });
  });

  it('never counts Home', () => {
    expect(recordVisit({}, 'home', TODAY)).toEqual({});
  });

  it('keeps one count per local calendar day', () => {
    let log = recordVisit({}, 'notes', daysAgo(1));
    log = recordVisit(log, 'notes', TODAY);
    expect(log).toEqual({ notes: { [key(1)]: 1, [key(0)]: 1 } });
  });

  it('prunes days outside the 14-day window on write, and a destination left with no days', () => {
    const old = logOf({
      todos: [
        [QUICK_ACCESS_WINDOW_DAYS - 1, 4],
        [QUICK_ACCESS_WINDOW_DAYS, 9],
        [40, 9],
      ],
      sketch: [[30, 5]],
    });
    const next = recordVisit(old, 'notes', TODAY);
    expect(Object.keys(next.todos ?? {})).toEqual([key(QUICK_ACCESS_WINDOW_DAYS - 1)]);
    expect(next.sketch).toBeUndefined();
    expect(next.notes).toEqual({ [key(0)]: 1 });
  });

  it('does not mutate the log it was given', () => {
    const log = logOf({ todos: [[0, 1]] });
    const copy = JSON.stringify(log);
    recordVisit(log, 'todos', TODAY);
    expect(JSON.stringify(log)).toBe(copy);
  });
});

describe('scoreDestination', () => {
  it('weighs a visit by 0.5^(age / 3): today 1, three days ago 0.5, six days ago 0.25', () => {
    expect(scoreDestination({ [key(0)]: 1 }, TODAY)).toBeCloseTo(1);
    expect(scoreDestination({ [key(3)]: 1 }, TODAY)).toBeCloseTo(0.5);
    expect(scoreDestination({ [key(6)]: 1 }, TODAY)).toBeCloseTo(0.25);
    expect(scoreDestination({ [key(0)]: 2, [key(3)]: 4 }, TODAY)).toBeCloseTo(4);
  });

  it('ignores days outside the window and missing data', () => {
    expect(scoreDestination({ [key(14)]: 50 }, TODAY)).toBe(0);
    expect(scoreDestination(undefined, TODAY)).toBe(0);
  });

  it('counts tomorrow (a time-zone change) as today instead of inflating it', () => {
    expect(scoreDestination({ [dayKey(new Date(2026, 11, 4))]: 1 }, TODAY)).toBeCloseTo(1);
  });

  it('ignores, and prunes on write, a day further in the future (written under a wrong clock)', () => {
    const farFuture = dayKey(new Date(2026, 11, 20));
    expect(scoreDestination({ [farFuture]: 1 }, TODAY)).toBe(0);
    const next = recordVisit({ todos: { [farFuture]: 50 } }, 'notes', TODAY);
    expect(next.todos).toBeUndefined();
    expect(rankDestinations({ todos: { [farFuture]: 50 }, notes: { [key(0)]: 1 }, agenda: { [key(0)]: 1 } }, ORDER, TODAY)).toEqual(['agenda', 'notes']);
  });

  it('measures ages in calendar days across a DST change', () => {
    // 2026-03-29 is the EU spring-forward day; the age must still be a whole number of days.
    const today = new Date(2026, 2, 30, 12);
    expect(scoreDestination({ '2026-03-27': 1 }, today)).toBeCloseTo(0.5 ** (3 / 3));
  });
});

describe('rankDestinations', () => {
  it('lets recent days dominate: two visits today outweigh five visits ten days ago', () => {
    const log = logOf({
      agenda: [[0, 2]],
      planning: [[10, 5]],
      todos: [[1, 1]],
      notes: [[2, 1]],
    });
    const shown = rankDestinations(log, ORDER, TODAY);
    expect(shown).toEqual(['agenda', 'planning', 'todos', 'notes']);
    expect(scoreDestination(log.agenda, TODAY)).toBeGreaterThan(scoreDestination(log.planning, TODAY));
  });

  it('still counts a habit from last week', () => {
    const log = logOf({ agenda: [[7, 6]], todos: [[0, 1]], notes: [[1, 1]] });
    expect(rankDestinations(log, ORDER, TODAY)).toEqual(['agenda', 'todos', 'notes']);
  });

  it('takes the top five and drops the rest', () => {
    const log = logOf({
      agenda: [[0, 1]],
      planning: [[0, 2]],
      todos: [[0, 3]],
      notes: [[0, 4]],
      analytics: [[0, 5]],
      document: [[0, 6]],
    });
    expect(rankDestinations(log, ORDER, TODAY)).toEqual(['planning', 'todos', 'notes', 'analytics', 'document']);
  });

  it('returns them in the sidebar order, not in score order', () => {
    const log = logOf({ notes: [[0, 9]], agenda: [[0, 1]], todos: [[0, 5]] });
    expect(rankDestinations(log, ORDER, TODAY)).toEqual(['agenda', 'todos', 'notes']);
  });

  it('breaks a tie on score by the most recent visit', () => {
    // Same score (1.0): one visit today vs two visits three days ago (2 x 0.5), and so on.
    const log = logOf({
      agenda: [[3, 2]],
      planning: [[3, 2]],
      todos: [[3, 2]],
      notes: [[3, 2]],
      analytics: [[3, 2]],
      document: [[0, 1]],
    });
    const shown = rankDestinations(log, ORDER, TODAY);
    expect(shown).toHaveLength(5);
    expect(shown).toContain('document');
    // The one dropped is the last in sidebar order among the equally old ones.
    expect(shown).not.toContain('analytics');
  });

  it('shows nothing before the first visit, then every visited destination up to five', () => {
    expect(rankDestinations({}, ORDER, TODAY)).toEqual([]);
    expect(rankDestinations(logOf({ todos: [[0, 1]] }), ORDER, TODAY)).toEqual(['todos']);
    expect(rankDestinations(logOf({ agenda: [[0, 9]], todos: [[0, 9]] }), ORDER, TODAY)).toEqual(['agenda', 'todos']);
    expect(rankDestinations(logOf({ agenda: [[0, 1]], todos: [[0, 1]], notes: [[0, 1]] }), ORDER, TODAY)).toHaveLength(3);
  });

  it('does not count a destination whose only visits are outside the window', () => {
    const log = logOf({ agenda: [[0, 1]], todos: [[0, 1]], notes: [[0, 1]], planning: [[20, 99]] });
    expect(rankDestinations(log, ORDER, TODAY)).toEqual(['agenda', 'todos', 'notes']);
  });

  it('never returns Home, even when it has visits in the log', () => {
    const log = logOf({ home: [[0, 99]], agenda: [[0, 1]], todos: [[0, 1]], notes: [[0, 1]] });
    expect(rankDestinations(log, ORDER, TODAY)).not.toContain('home');
    expect(rankDestinations(logOf({ home: [[0, 99]] }), ORDER, TODAY)).toEqual([]);
  });

  it('only offers ids it is given', () => {
    const log = logOf({ removed: [[0, 9]], agenda: [[0, 1]], todos: [[0, 1]], notes: [[0, 1]] });
    expect(rankDestinations(log, ORDER, TODAY)).toEqual(['agenda', 'todos', 'notes']);
  });
});

describe('parseVisitLog / serialiseVisitLog', () => {
  it('round-trips a log', () => {
    const log = logOf({ todos: [[0, 3], [2, 1]], notes: [[1, 2]] });
    expect(parseVisitLog(serialiseVisitLog(log))).toEqual(log);
  });

  it.each([
    ['nothing stored', null],
    ['not JSON', '{oops'],
    ['an array', '[1,2]'],
    ['a string', '"x"'],
    ['null', 'null'],
    ['a number', '7'],
  ])('treats %s as no data', (_name, raw) => {
    expect(parseVisitLog(raw)).toEqual({});
  });

  it('drops entries of the wrong shape and keeps the valid ones', () => {
    const raw = JSON.stringify({
      todos: { [key(0)]: 2, 'not-a-day': 5, [key(1)]: -3, [key(2)]: 'x', [key(3)]: 1.9 },
      notes: [1, 2],
      agenda: 'x',
      planning: { [key(0)]: null },
    });
    expect(parseVisitLog(raw)).toEqual({ todos: { [key(0)]: 2, [key(3)]: 1 } });
  });

  it('bounds the size: counts per day are capped and the number of destinations too', () => {
    const many = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`d${i}`, { [key(0)]: 1 }]));
    expect(Object.keys(parseVisitLog(JSON.stringify(many))).length).toBeLessThanOrEqual(64);
    expect(parseVisitLog(JSON.stringify({ todos: { [key(0)]: 1e12 } })).todos?.[key(0)]).toBe(10_000);
    // Bounded by construction: days within the window, per destination.
    let log: VisitLog = {};
    for (let age = 60; age >= 0; age -= 1) log = recordVisit(log, 'todos', daysAgo(age));
    expect(Object.keys(log.todos ?? {})).toHaveLength(QUICK_ACCESS_WINDOW_DAYS);
  });
});
