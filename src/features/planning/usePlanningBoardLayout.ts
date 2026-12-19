import { useCallback, useEffect, useRef, useState } from 'react';
import {
  isDefaultPlanningBoardLayout,
  parsePlanningBoardLayout,
  planningBoardLayoutKey,
  samePlanningBoxes,
  serialisePlanningBoardLayout,
  type PlanningBoardLayout,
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
  /** Replaces the layout and stores it. Returns false when nothing changed (nothing stored). */
  commit: (next: PlanningBoardLayout) => boolean;
};

/**
 * The Planning board layout, remembered per user on this device (localStorage).
 * Device-only: nothing here touches workspace data. Without a user id it works in memory only.
 * Drags and keyboard moves preview elsewhere and commit once, on drop.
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

  const commit = useCallback(
    (next: PlanningBoardLayout) => {
      if (samePlanningBoxes(next.boxes, layoutRef.current.boxes)) return false;
      layoutRef.current = next;
      setLayout(next);
      writeLayout(userId, next);
      return true;
    },
    [userId],
  );

  return { layout, commit };
}
