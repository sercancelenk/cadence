import { useCallback, useEffect, useRef } from 'react';
import { registerBeforeFlushHook } from '../lib/pendingSaveFlush';

/**
 * Debounced callback emitter with echo tracking — used by structured text editors
 * to avoid spamming parent onChange while typing.
 */
export function useDebouncedEmit(debounceMs: number, onEmit?: (value: string) => void) {
  const onEmitRef = useRef(onEmit);
  onEmitRef.current = onEmit;
  const debounceRef = useRef(debounceMs);
  debounceRef.current = debounceMs;
  const lastEmitted = useRef<string | null>(null);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingValue = useRef<string | null>(null);

  /** The caller hands `value` to the parent itself: nothing scheduled earlier may follow it. */
  const markEmitted = useCallback((value: string) => {
    if (pending.current) {
      clearTimeout(pending.current);
      pending.current = null;
    }
    pendingValue.current = null;
    lastEmitted.current = value;
  }, []);

  const flush = useCallback(
    (value: string) => {
      const known = value === lastEmitted.current;
      markEmitted(value);
      if (!known) onEmitRef.current?.(value);
    },
    [markEmitted],
  );

  const schedule = useCallback(
    (value: string) => {
      pendingValue.current = value;
      const ms = debounceRef.current;
      if (ms <= 0) {
        flush(value);
        return;
      }
      if (pending.current) clearTimeout(pending.current);
      pending.current = setTimeout(() => {
        pending.current = null;
        flush(value);
      }, ms);
    },
    [flush],
  );

  /** Emit what is still buffered now instead of when the timer would have fired. */
  const flushPending = useCallback(() => {
    if (pending.current) {
      clearTimeout(pending.current);
      pending.current = null;
    }
    if (pendingValue.current != null) flush(pendingValue.current);
  }, [flush]);

  // ⌘S, window blur, lock and quit all drain editors through the before-flush
  // hooks. Without this the last debounce window of keystrokes would miss them.
  useEffect(() => registerBeforeFlushHook(() => flushPending(), 'editor'), [flushPending]);

  useEffect(
    () => () => {
      if (pending.current) clearTimeout(pending.current);
      if (pendingValue.current != null) {
        flush(pendingValue.current);
      }
    },
    [flush],
  );

  return { lastEmitted, flush, markEmitted, schedule };
}
