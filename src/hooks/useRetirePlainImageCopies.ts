import { useEffect, useRef } from 'react';
import { retirePlainImageCopies } from '../lib/retirePlainImageCopies';
import { useAccount } from '../providers/AccountContext';
import { useAppData } from '../providers/AppDataContext';

/** Late enough not to compete with start-up; again every few hours because the app can stay open for weeks. */
const FIRST_PASS_MS = 30_000;
const NEXT_PASS_MS = 6 * 60 * 60 * 1000;

/** Runs while the workspace is open and readable; see lib/retirePlainImageCopies.ts. */
export function useRetirePlainImageCopies(): void {
  const { user } = useAccount();
  const appData = useAppData();
  // The context value changes with every edit; the timers must not start over with it.
  const appDataRef = useRef(appData);
  appDataRef.current = appData;
  const userId = user?.id;
  useEffect(() => {
    if (!userId || !window.cadence?.plainImageCopiesSort) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const pass = async () => {
      if (!appDataRef.current.isPersistBlocked() && !appDataRef.current.isWorkspaceUnreadable()) {
        await retirePlainImageCopies(userId, { stopped: () => stopped }).catch(() => undefined);
      }
      if (!stopped) timer = setTimeout(() => void pass(), NEXT_PASS_MS);
    };
    timer = setTimeout(() => void pass(), FIRST_PASS_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [userId]);
}
