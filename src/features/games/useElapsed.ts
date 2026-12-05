import { useCallback, useEffect, useRef, useState } from 'react';

const TICK_MS = 250;

export type ElapsedClock = {
  /** Elapsed milliseconds as of the last tick (what the screen shows). */
  ms: number;
  /** Exact elapsed milliseconds right now, between ticks. */
  read: () => number;
  /** Restarts the clock from `toMs` (a new game on the same mounted board). */
  reset: (toMs: number) => void;
};

/**
 * An elapsed-time clock that advances only while `running` is true and the document is visible.
 * `initialMs` is read once, on mount; use `reset` to start over.
 */
export function useElapsedClock(running: boolean, initialMs: number): ElapsedClock {
  const [ms, setMs] = useState(initialMs);
  // Time accumulated before the current running stretch, and when that stretch began.
  const baseRef = useRef(initialMs);
  const sinceRef = useRef<number | null>(null);

  const read = useCallback(() => baseRef.current + (sinceRef.current === null ? 0 : Date.now() - sinceRef.current), []);

  useEffect(() => {
    let timer: number | undefined;
    const stop = () => {
      if (timer !== undefined) window.clearInterval(timer);
      timer = undefined;
      baseRef.current = read();
      sinceRef.current = null;
    };
    const sync = () => {
      stop();
      setMs(baseRef.current);
      if (running && document.visibilityState === 'visible') {
        sinceRef.current = Date.now();
        timer = window.setInterval(() => setMs(read()), TICK_MS);
      }
    };
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => {
      document.removeEventListener('visibilitychange', sync);
      stop();
    };
  }, [running, read]);

  const reset = useCallback(
    (toMs: number) => {
      baseRef.current = toMs;
      if (sinceRef.current !== null) sinceRef.current = Date.now();
      setMs(toMs);
    },
    [],
  );

  return { ms, read, reset };
}

/** Milliseconds elapsed; advances only while `running` and `document.visibilityState === 'visible'`. */
export function useElapsed(running: boolean, initialMs: number): number {
  return useElapsedClock(running, initialMs).ms;
}

/** `m:ss`, or `h:mm:ss` from one hour up. Invalid input reads as `0:00`. */
export function formatElapsed(ms: number): string {
  const total = Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 1000) : 0;
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
