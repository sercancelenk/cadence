import { useEffect, useRef } from 'react';

/** How often an unsolved game writes its elapsed time while it is open. */
export const SAVE_INTERVAL_MS = 10_000;

/**
 * Calls `save` when the page is hidden or closed, when the component unmounts, and every
 * `SAVE_INTERVAL_MS` while `active` — so a running timer survives a reload without writing on every tick.
 * Always calls the latest `save`.
 */
export function useSaveOnLeave(save: () => void, active: boolean): void {
  const saveRef = useRef(save);
  saveRef.current = save;

  useEffect(() => {
    const run = () => saveRef.current();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') run();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', run);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', run);
      run();
    };
  }, []);

  useEffect(() => {
    if (!active) return undefined;
    const timer = window.setInterval(() => saveRef.current(), SAVE_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [active]);
}
