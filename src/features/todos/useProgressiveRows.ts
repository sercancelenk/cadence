import { useCallback, useEffect, useRef, useState } from 'react';

export const PROGRESSIVE_INITIAL_ROWS = 40;
export const PROGRESSIVE_STEP_ROWS = 40;

export type ProgressiveConfig = { initial: number; step: number };

export const DEFAULT_PROGRESSIVE: ProgressiveConfig = {
  initial: PROGRESSIVE_INITIAL_ROWS,
  step: PROGRESSIVE_STEP_ROWS,
};

/**
 * Splits the full, already filtered and sorted row list into what is mounted:
 * the first `limit` rows, plus any later row that has been mounted before. A
 * mounted row is never dropped by this split, because it can hold unsaved
 * local drafts; it keeps its place in list order, after the "show more" control.
 */
export function splitMountedRows<T extends { id: string }>(
  rows: readonly T[],
  limit: number,
  mountedIds: ReadonlySet<string>,
): { head: T[]; extras: T[]; hidden: number } {
  const head = rows.slice(0, Math.max(0, limit));
  const extras = rows.slice(head.length).filter((r) => mountedIds.has(r.id));
  return { head, extras, hidden: rows.length - head.length - extras.length };
}

/**
 * Progressive mounting for one list. `rows` is always the FULL list: counts,
 * search, filters and reorder are computed by the caller against it; this hook
 * only decides how many of those rows are in the DOM. The slice grows (button
 * or scrolling) and never shrinks, and a focused task extends it to include
 * the target.
 */
export function useProgressiveRows<T extends { id: string }>(
  rows: readonly T[],
  focusedId: string | null,
  config: ProgressiveConfig = DEFAULT_PROGRESSIVE,
) {
  const { initial, step } = config;
  const [limit, setLimit] = useState(initial);
  // Additive and idempotent, so a discarded concurrent render can only leave a
  // row pinned that never mounted, which is harmless.
  const mountedIdsRef = useRef<Set<string>>(new Set());

  const focusIndex = focusedId ? rows.findIndex((r) => r.id === focusedId) : -1;
  const effectiveLimit = Math.max(limit, focusIndex + 1);
  useEffect(() => {
    // Keep the extension once the focus highlight is gone, so the target does
    // not end up detached from the rows above it.
    if (focusIndex >= 0) setLimit((l) => Math.max(l, focusIndex + 1));
  }, [focusIndex]);

  const split = splitMountedRows(rows, effectiveLimit, mountedIdsRef.current);
  for (const r of split.head) mountedIdsRef.current.add(r.id);
  for (const r of split.extras) mountedIdsRef.current.add(r.id);

  const loadMore = useCallback(() => setLimit((l) => l + step), [step]);
  return { ...split, loadMore, step };
}
