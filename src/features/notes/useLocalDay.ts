import { useEffect, useState } from 'react';
import { localCalendarDayKey } from '../../lib/planningMatrix';

/** Today as `YYYY-MM-DD`, local time; changes at midnight, so "today" and "yesterday" labels stay true overnight. */
export function useLocalDay(): string {
  const [day, setDay] = useState(() => localCalendarDayKey());
  useEffect(() => {
    const timer = setInterval(() => setDay(localCalendarDayKey()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return day;
}
