import { useCallback, useEffect, useRef, useState } from 'react';
import {
  isDefaultPlanningBoardLayout,
  parsePlanningBoardLayout,
  planningBoardLayoutKey,
  planningBoardLayoutReducer,
  serialisePlanningBoardLayout,
  type PlanningBoardLayout,
  type PlanningBoardLayoutAction,
} from '../../lib/planningBoardLayout';

/** Unreadable or unavailable storage means "default layout". */
function readLayout(userId: string): PlanningBoardLayout {
  if (!userId) return parsePlanningBoardLayout(null);
  try {
    return parsePlanningBoardLayout(window.localStorage.getItem(planningBoardLayoutKey(userId)));
  } catch {
    return parsePlanningBoardLayout(null);
  }
}

function writeLayout(userId: string, layout: PlanningBoardLayout) {
  if (!userId) return;
  try {
    const key = planningBoardLayoutKey(userId);
    if (isDefaultPlanningBoardLayout(layout)) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, serialisePlanningBoardLayout(layout));
  } catch {
    /* a UI preference only */
  }
}

export type PlanningBoardLayoutApi = {
  layout: PlanningBoardLayout;
  /** Applies a change. `transient` (pointer drag in progress) skips the storage write. */
  apply: (action: PlanningBoardLayoutAction, opts?: { transient?: boolean }) => void;
  /** Writes the current layout (end of a pointer drag). */
  persist: () => void;
};

/**
 * The Planning board layout, remembered per user on this device (localStorage).
 * Device-only: nothing here touches workspace data. Without a user id it works in memory only.
 */
export function usePlanningBoardLayout(userId: string): PlanningBoardLayoutApi {
  const [layout, setLayout] = useState<PlanningBoardLayout>(() => readLayout(userId));
  const layoutRef = useRef(layout);
  const readFor = useRef(userId);

  useEffect(() => {
    if (readFor.current === userId) return;
    readFor.current = userId;
    const next = readLayout(userId);
    layoutRef.current = next;
    setLayout(next);
  }, [userId]);

  const apply = useCallback(
    (action: PlanningBoardLayoutAction, opts?: { transient?: boolean }) => {
      const next = planningBoardLayoutReducer(layoutRef.current, action);
      if (next === layoutRef.current) return;
      layoutRef.current = next;
      setLayout(next);
      if (!opts?.transient) writeLayout(userId, next);
    },
    [userId],
  );

  const persist = useCallback(() => writeLayout(userId, layoutRef.current), [userId]);

  return { layout, apply, persist };
}
