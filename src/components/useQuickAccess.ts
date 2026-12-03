import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import {
  QUICK_ACCESS_EXCLUDED,
  parseVisitLog,
  rankDestinations,
  recordVisit,
  serialiseVisitLog,
  type VisitLog,
} from '../lib/quickAccess';
import { SIDEBAR_DESTINATIONS, destinationForPath, type SidebarDestination } from './sidebarDestinations';

const LS_QUICK_ACCESS = 'cadence.sidebar.quickAccess.v1';

export function quickAccessKey(userId: string) {
  return `${LS_QUICK_ACCESS}:${userId}`;
}

/** Unreadable, malformed or unavailable storage means "no data". */
function readLog(userId: string): VisitLog {
  if (!userId) return {};
  try {
    return parseVisitLog(localStorage.getItem(quickAccessKey(userId)));
  } catch {
    return {};
  }
}

function writeLog(userId: string, log: VisitLog) {
  try {
    localStorage.setItem(quickAccessKey(userId), serialiseVisitLog(log));
  } catch {
    /* ignore: a convenience only */
  }
}

/**
 * Counts a visit when the user moves INTO a sidebar destination from somewhere else (not on
 * re-render, not while moving inside the same destination) and returns the destinations to show.
 * A device-only convenience: nothing here touches workspace data.
 *
 * `now` is injectable for tests.
 */
export function useQuickAccess(
  userId: string,
  candidates: readonly SidebarDestination[] = SIDEBAR_DESTINATIONS,
  now: () => Date = () => new Date(),
): SidebarDestination[] {
  const { pathname } = useLocation();
  const [log, setLog] = useState<VisitLog>(() => readLog(userId));
  // undefined = nothing seen yet: the page the app opened on is not a navigation.
  const previous = useRef<string | null | undefined>(undefined);
  const nowRef = useRef(now);
  nowRef.current = now;

  useEffect(() => {
    setLog(readLog(userId));
  }, [userId]);

  const record = useCallback(
    (id: string) => {
      if (!userId || QUICK_ACCESS_EXCLUDED.has(id)) return;
      // Merge into what is stored, so another window's visits are not overwritten by stale state.
      const next = recordVisit(readLog(userId), id, nowRef.current());
      writeLog(userId, next);
      setLog(next);
    },
    [userId],
  );

  useEffect(() => {
    const id = destinationForPath(pathname)?.id ?? null;
    const before = previous.current;
    previous.current = id;
    if (before === undefined || id === null || id === before) return;
    record(id);
  }, [pathname, record]);

  return useMemo(() => {
    const ids = rankDestinations(log, candidates.map((d) => d.id), nowRef.current());
    return candidates.filter((d) => ids.includes(d.id));
  }, [log, candidates]);
}
