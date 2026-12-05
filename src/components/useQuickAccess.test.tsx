import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, useNavigate, type NavigateFunction } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dayKey } from '../lib/quickAccess';
import { SIDEBAR_DESTINATIONS, destinationForPath, quickAccessCandidates, visibleDestinations } from './sidebarDestinations';
import { quickAccessKey, useQuickAccess } from './useQuickAccess';

const NOW = new Date(2026, 11, 3, 12);
const now = () => NOW;

let nav: NavigateFunction | null = null;
const wrapperAt = (path: string) =>
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <MemoryRouter initialEntries={[path]}>
        <NavProbe />
        {children}
      </MemoryRouter>
    );
  };
function NavProbe() {
  nav = useNavigate();
  return null;
}
const go = (path: string) => act(() => nav?.(path));
const stored = (userId = 'u1') => JSON.parse(localStorage.getItem(quickAccessKey(userId)) ?? 'null') as Record<string, Record<string, number>> | null;
const today = dayKey(NOW);

beforeEach(() => {
  localStorage.clear();
  nav = null;
});
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

describe('sidebar destinations', () => {
  it('maps a sub-route to its parent link', () => {
    expect(destinationForPath('/todos/anything')?.id).toBe('todos');
    expect(destinationForPath('/analytics/activity')?.id).toBe('analytics');
    expect(destinationForPath('/teams/t1/people/p1')?.id).toBe('teams');
    expect(destinationForPath('/utilities/tools/hash')?.id).toBe('others');
    expect(destinationForPath('/utilities/tools/time')?.id).toBe('time');
    expect(destinationForPath('/')?.id).toBe('home');
  });

  it('knows no destination for pages outside the menu', () => {
    expect(destinationForPath('/settings')).toBeUndefined();
    expect(destinationForPath('/profile')).toBeUndefined();
    expect(destinationForPath('/archive')).toBeUndefined();
  });
});

describe('useQuickAccess', () => {
  it('does not count the page the app opened on', () => {
    renderHook(() => useQuickAccess('u1', SIDEBAR_DESTINATIONS, now), { wrapper: wrapperAt('/todos') });
    expect(stored()).toBeNull();
  });

  it('counts a visit when moving into a destination from a different one', () => {
    renderHook(() => useQuickAccess('u1', SIDEBAR_DESTINATIONS, now), { wrapper: wrapperAt('/todos') });
    go('/notes');
    expect(stored()).toEqual({ notes: { [today]: 1 } });
    go('/todos');
    expect(stored()).toEqual({ notes: { [today]: 1 }, todos: { [today]: 1 } });
  });

  it('does not count moving inside the same destination, nor re-renders', () => {
    const { rerender } = renderHook(() => useQuickAccess('u1', SIDEBAR_DESTINATIONS, now), { wrapper: wrapperAt('/agenda') });
    go('/notes');
    go('/notes/abc');
    go('/notes?x=1');
    rerender();
    expect(stored()).toEqual({ notes: { [today]: 1 } });
  });

  it('counts a sub-route visit for the parent link, and a return from a page outside the menu', () => {
    renderHook(() => useQuickAccess('u1', SIDEBAR_DESTINATIONS, now), { wrapper: wrapperAt('/settings') });
    go('/analytics/activity');
    go('/profile');
    go('/analytics');
    expect(stored()).toEqual({ analytics: { [today]: 2 } });
  });

  it('never counts Home', () => {
    renderHook(() => useQuickAccess('u1', SIDEBAR_DESTINATIONS, now), { wrapper: wrapperAt('/todos') });
    go('/');
    expect(stored()).toBeNull();
  });

  it('shows visited destinations from the first visit, in sidebar order', () => {
    const { result } = renderHook(() => useQuickAccess('u1', SIDEBAR_DESTINATIONS, now), { wrapper: wrapperAt('/') });
    go('/notes');
    go('/');
    expect(result.current.map((d) => d.id)).toEqual(['notes']);
    go('/agenda');
    expect(result.current.map((d) => d.id)).toEqual(['agenda', 'notes']);
    go('/');
    go('/todos');
    expect(result.current.map((d) => d.id)).toEqual(['agenda', 'todos', 'notes']);
  });

  it('keeps each user separate', () => {
    renderHook(() => useQuickAccess('u1', SIDEBAR_DESTINATIONS, now), { wrapper: wrapperAt('/') });
    go('/notes');
    expect(stored('u1')).not.toBeNull();
    expect(stored('u2')).toBeNull();
    const second = renderHook(() => useQuickAccess('u2', SIDEBAR_DESTINATIONS, now), { wrapper: wrapperAt('/') });
    expect(second.result.current).toEqual([]);
  });

  it('records nothing without a user', () => {
    renderHook(() => useQuickAccess('', SIDEBAR_DESTINATIONS, now), { wrapper: wrapperAt('/') });
    go('/notes');
    expect(localStorage.length).toBe(0);
  });

  it('treats malformed stored data as no data and recovers on the next visit', () => {
    localStorage.setItem(quickAccessKey('u1'), '{broken');
    const { result } = renderHook(() => useQuickAccess('u1', SIDEBAR_DESTINATIONS, now), { wrapper: wrapperAt('/') });
    expect(result.current).toEqual([]);
    go('/notes');
    expect(stored()).toEqual({ notes: { [today]: 1 } });
  });

  it('does not throw when storage cannot be read or written', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    const { result } = renderHook(() => useQuickAccess('u1', SIDEBAR_DESTINATIONS, now), { wrapper: wrapperAt('/') });
    expect(() => go('/notes')).not.toThrow();
    // The visit still shows for this session; it just cannot be saved.
    expect(result.current.map((d) => d.id)).toEqual(['notes']);
  });

  it('merges with what another window stored instead of overwriting it', () => {
    renderHook(() => useQuickAccess('u1', SIDEBAR_DESTINATIONS, now), { wrapper: wrapperAt('/') });
    localStorage.setItem(quickAccessKey('u1'), JSON.stringify({ planning: { [today]: 3 } }));
    go('/notes');
    expect(stored()).toEqual({ planning: { [today]: 3 }, notes: { [today]: 1 } });
  });
});

describe('quick access and the Games flag', () => {
  const seed = () =>
    localStorage.setItem(quickAccessKey('u1'), JSON.stringify({ games: { [today]: 9 }, notes: { [today]: 1 } }));
  const ids = (list: readonly { id: string }[]) => list.map((d) => d.id);

  it('omits Games when the flag is off, even with Games in the stored visit log', () => {
    seed();
    const candidates = visibleDestinations({ mobileWeb: false, gamesEnabled: false });
    const { result } = renderHook(() => useQuickAccess('u1', candidates, now), { wrapper: wrapperAt('/') });
    expect(ids(result.current)).toEqual(['notes']);
  });

  it('shows Games from the same log once the flag is on', () => {
    seed();
    const candidates = visibleDestinations({ mobileWeb: false, gamesEnabled: true });
    const { result } = renderHook(() => useQuickAccess('u1', candidates, now), { wrapper: wrapperAt('/') });
    expect(ids(result.current)).toContain('games');
  });
});

describe('visibleDestinations', () => {
  it('never lists Games on mobile web, flag or not', () => {
    expect(visibleDestinations({ mobileWeb: true, gamesEnabled: true }).some((d) => d.id === 'games')).toBe(false);
  });
  it('keeps every other destination whatever the flag says', () => {
    const off = visibleDestinations({ mobileWeb: false, gamesEnabled: false });
    expect(off.length).toBe(SIDEBAR_DESTINATIONS.length - 1);
  });
  it('resolves /games and sub-pages to the games destination', () => {
    expect(destinationForPath('/games')?.id).toBe('games');
    expect(destinationForPath('/games/2048')?.id).toBe('games');
    expect(destinationForPath('/gamesx')).toBeUndefined();
  });
});

describe('useQuickAccess with the top-bar destinations moved out', () => {
  it('shows only valid entries for a stale log that names Utilities, Analytics, Games or an unknown id', () => {
    localStorage.setItem(
      quickAccessKey('u1'),
      JSON.stringify({
        others: { [today]: 9 },
        analytics: { [today]: 8 },
        games: { [today]: 7 },
        gone: { [today]: 6 },
        time: { [today]: 2 },
        notes: { [today]: 1 },
      }),
    );
    const before = localStorage.getItem(quickAccessKey('u1'));
    const candidates = quickAccessCandidates({ mobileWeb: false, gamesEnabled: true });
    const { result } = renderHook(() => useQuickAccess('u1', candidates, now), { wrapper: wrapperAt('/agenda') });
    expect(result.current.map((d) => d.id)).toEqual(['notes', 'time']);
    // Reading never rewrites or drops the stored visits.
    expect(localStorage.getItem(quickAccessKey('u1'))).toBe(before);
  });

  it('still counts a visit to a top-bar destination, without offering it', () => {
    const candidates = quickAccessCandidates({ mobileWeb: false, gamesEnabled: true });
    const { result } = renderHook(() => useQuickAccess('u1', candidates, now), { wrapper: wrapperAt('/agenda') });
    go('/analytics');
    expect(result.current.map((d) => d.id)).not.toContain('analytics');
  });
});
