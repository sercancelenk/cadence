import { useEffect, useRef, type RefObject } from 'react';

/** When `value` changes and the control that had focus went away with it, focus goes to `to` instead of nowhere. */
export function useFocusWhenLost(value: unknown, to: RefObject<HTMLElement>) {
  const before = useRef(value);
  useEffect(() => {
    if (before.current === value) return;
    before.current = value;
    if (!document.activeElement || document.activeElement === document.body) to.current?.focus({ preventScroll: true });
  }, [value, to]);
}
