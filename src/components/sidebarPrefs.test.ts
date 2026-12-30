import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SIDEBAR_DESTINATIONS, destinationForPath, quickAccessCandidates, type SidebarDestinationId } from './sidebarDestinations';
import {
  FIXED_SIDEBAR_IDS,
  parseSidebarItemOverrides,
  readSidebarItemsRaw,
  resetSidebarItems,
  setSidebarItemShown,
  shownInSidebar,
  sidebarDestinationsFor,
  sidebarItemChoices,
  sidebarItemsKey,
  subscribeSidebarItems,
} from './sidebarPrefs';

const ids = (list: readonly { id: string }[]) => list.map((d) => d.id);
const DEFAULT_ROWS = ['home', 'agenda', 'planning', 'todos', 'notes', 'labels', 'sketch', 'document', 'structured', 'teams'];
const rows = (overrides: Record<string, boolean>, opts: { mobileWeb?: boolean; gamesEnabled?: boolean } = {}) =>
  ids(sidebarDestinationsFor({ mobileWeb: opts.mobileWeb ?? false, gamesEnabled: opts.gamesEnabled ?? true, overrides }));

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('sidebarDestinationsFor', () => {
  it('shows today’s ten rows when the user has chosen nothing', () => {
    expect(rows({})).toEqual(DEFAULT_ROWS);
  });

  it('keeps the four fixed rows even when a stored value says to hide them', () => {
    expect(rows({ home: false, planning: false, todos: false, notes: false })).toEqual(DEFAULT_ROWS);
  });

  it('hides optional rows and adds Time and ER diagram, in the destination list’s order', () => {
    expect(rows({ agenda: false, teams: false, time: true, erd: true })).toEqual([
      'home',
      'planning',
      'todos',
      'notes',
      'labels',
      'sketch',
      'document',
      'structured',
      'time',
      'erd',
    ]);
  });

  it('ignores ids it does not know and never adds a top-bar destination', () => {
    expect(rows({ calendar2027: true, others: true, analytics: true, games: true })).toEqual(DEFAULT_ROWS);
  });

  it('lets the Games flag and the lite mobile-web rules win over a stored choice', () => {
    expect(rows({ games: true }, { gamesEnabled: false })).not.toContain('games');
    // Mobile web lists only its short menu: Home, Sketch and Time are not in it even when chosen.
    expect(rows({ sketch: true, time: true }, { mobileWeb: true })).toEqual(['agenda', 'planning', 'todos', 'notes', 'labels']);
  });

  it('gives a destination added later its default (shown when it is a sidebar place, hidden when a page)', () => {
    // A stored value from before the destination existed has no entry for it.
    const stored = { agenda: false };
    const base = SIDEBAR_DESTINATIONS[1]!;
    const newPlace = { ...base, id: 'newPlace' as SidebarDestinationId, placement: 'sidebar' as const };
    const newPage = { ...base, id: 'newPage' as SidebarDestinationId, placement: 'page' as const };
    expect(shownInSidebar(newPlace, stored)).toBe(true);
    expect(shownInSidebar(newPage, stored)).toBe(false);
  });
});

describe('sidebarItemChoices', () => {
  it('offers the fixed four and eight optional places, never the top-bar ones', () => {
    const { fixed, optional } = sidebarItemChoices();
    expect(ids(fixed)).toEqual(['home', 'planning', 'todos', 'notes']);
    expect(ids(fixed)).toEqual([...FIXED_SIDEBAR_IDS]);
    expect(ids(optional)).toEqual(['agenda', 'labels', 'sketch', 'document', 'structured', 'teams', 'time', 'erd']);
  });
});

describe('parseSidebarItemOverrides', () => {
  it('reads corrupt, empty or wrong-shaped values as no choices', () => {
    for (const raw of [null, '', '{', 'null', '[]', '"x"', '42', 'true']) {
      expect(parseSidebarItemOverrides(raw)).toEqual({});
    }
  });

  it('keeps only boolean entries', () => {
    expect(parseSidebarItemOverrides('{"agenda":false,"time":"yes","erd":true,"x":1}')).toEqual({ agenda: false, erd: true });
  });
});

describe('sidebar choice storage', () => {
  it('is kept per account under its own key and stores only what differs from the default', () => {
    setSidebarItemShown('u1', 'agenda', false);
    setSidebarItemShown('u1', 'time', true);
    expect(JSON.parse(localStorage.getItem(sidebarItemsKey('u1'))!)).toEqual({ agenda: false, time: true });
    expect(localStorage.getItem(sidebarItemsKey('u2'))).toBeNull();
    expect(rows(parseSidebarItemOverrides(readSidebarItemsRaw('u2')))).toEqual(DEFAULT_ROWS);

    // Going back to the default removes the entry, and the key once nothing is left.
    setSidebarItemShown('u1', 'agenda', true);
    expect(JSON.parse(localStorage.getItem(sidebarItemsKey('u1'))!)).toEqual({ time: true });
    setSidebarItemShown('u1', 'time', false);
    expect(localStorage.getItem(sidebarItemsKey('u1'))).toBeNull();
  });

  it('survives a restart: a fresh read gives the same rows', () => {
    setSidebarItemShown('u1', 'teams', false);
    expect(rows(parseSidebarItemOverrides(readSidebarItemsRaw('u1')))).toEqual(DEFAULT_ROWS.filter((id) => id !== 'teams'));
  });

  it('refuses fixed, top-bar and unknown ids, and writes nothing without a user', () => {
    setSidebarItemShown('u1', 'home', false);
    setSidebarItemShown('u1', 'analytics', true);
    setSidebarItemShown('u1', 'nope' as never, true);
    setSidebarItemShown('', 'agenda', false);
    expect(localStorage.length).toBe(0);
  });

  it('keeps an id a newer build wrote, and drops entries for fixed rows', () => {
    localStorage.setItem(sidebarItemsKey('u1'), JSON.stringify({ calendar2027: true, home: false }));
    setSidebarItemShown('u1', 'erd', true);
    expect(JSON.parse(localStorage.getItem(sidebarItemsKey('u1'))!)).toEqual({ calendar2027: true, erd: true });
  });

  it('replaces a corrupt value only when the user makes a choice', () => {
    localStorage.setItem(sidebarItemsKey('u1'), '{not json');
    expect(rows(parseSidebarItemOverrides(readSidebarItemsRaw('u1')))).toEqual(DEFAULT_ROWS);
    expect(localStorage.getItem(sidebarItemsKey('u1'))).toBe('{not json');
    setSidebarItemShown('u1', 'sketch', false);
    expect(JSON.parse(localStorage.getItem(sidebarItemsKey('u1'))!)).toEqual({ sketch: false });
  });

  it('reset forgets every choice of that user only', () => {
    setSidebarItemShown('u1', 'agenda', false);
    setSidebarItemShown('u2', 'agenda', false);
    resetSidebarItems('u1');
    expect(localStorage.getItem(sidebarItemsKey('u1'))).toBeNull();
    expect(localStorage.getItem(sidebarItemsKey('u2'))).not.toBeNull();
  });

  it('reads defaults and keeps working when storage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(readSidebarItemsRaw('u1')).toBeNull();
    expect(() => setSidebarItemShown('u1', 'agenda', false)).not.toThrow();
  });

  it('notifies subscribers on a change here and on a change from another window', () => {
    const listener = vi.fn();
    const stop = subscribeSidebarItems(listener);
    setSidebarItemShown('u1', 'agenda', false);
    expect(listener).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new StorageEvent('storage', { key: sidebarItemsKey('u1') }));
    expect(listener).toHaveBeenCalledTimes(2);
    window.dispatchEvent(new StorageEvent('storage', { key: 'something.else' }));
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
    resetSidebarItems('u1');
    expect(listener).toHaveBeenCalledTimes(2);
  });
});

describe('a hidden sidebar row keeps the rest of the navigation', () => {
  it('still resolves the page for the breadcrumb and stays a quick-access candidate', () => {
    setSidebarItemShown('u1', 'agenda', false);
    setSidebarItemShown('u1', 'sketch', false);
    expect(rows(parseSidebarItemOverrides(readSidebarItemsRaw('u1')))).not.toContain('agenda');
    expect(destinationForPath('/agenda')?.id).toBe('agenda');
    expect(destinationForPath('/utilities/tools/sketch')?.id).toBe('sketch');
    expect(ids(quickAccessCandidates({ mobileWeb: false, gamesEnabled: true }))).toEqual(
      expect.arrayContaining(['agenda', 'sketch']),
    );
  });
});
