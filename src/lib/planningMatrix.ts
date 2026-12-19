import { isPast } from './datetime';
import { isTodoOpen, isTodoItemArchived, priorityRank, type TodoItem } from '../model';

/** Eisenhower quadrant — derived from manual axes, not stored. */
export type PlanningQuadrant = 'do' | 'schedule' | 'delegate' | 'eliminate' | 'unsorted';

export const PLANNING_HUB_MAX_ITEMS = 20;
export const PLANNING_FOCUS_MAX = 10;

/** localStorage key for the calendar day that currently owns “today focus” pins. */
export const PLANNING_FOCUS_DAY_STORAGE_KEY = 'cadence.planning.focusDay';

export type PlanningQuadrantMeta = {
  id: PlanningQuadrant;
  title: string;
  hint: string;
};

export const PLANNING_QUADRANT_META: PlanningQuadrantMeta[] = [
  { id: 'do', title: 'Do first', hint: 'Important and urgent' },
  { id: 'schedule', title: 'Schedule', hint: 'Important, not urgent' },
  { id: 'delegate', title: 'Delegate', hint: 'Urgent, not important' },
  { id: 'eliminate', title: 'Eliminate', hint: 'Neither important nor urgent' },
];

export const PLANNING_UNSORTED_META: PlanningQuadrantMeta = {
  id: 'unsorted',
  title: 'Unsorted',
  hint: 'Drag into a quadrant to classify',
};

export function isPlanningHubItem(item: Pick<TodoItem, 'planInHub'>): boolean {
  return item.planInHub === true;
}

/** Open todos opted into the personal planning hub. */
export function filterPlanningHubItems(items: TodoItem[]): TodoItem[] {
  return items.filter(
    (item) => isPlanningHubItem(item) && isTodoOpen(item.status) && !isTodoItemArchived(item),
  );
}

export function filterFocusTodayItems(items: TodoItem[]): TodoItem[] {
  return filterPlanningHubItems(items).filter((item) => item.planFocusToday === true);
}

/** Open todos not yet in the hub — candidates for “Add from to-dos”. */
export function filterPlanningCandidates(items: TodoItem[]): TodoItem[] {
  return items.filter(
    (item) => isTodoOpen(item.status) && !isPlanningHubItem(item) && !isTodoItemArchived(item),
  );
}

export function planningQuadrantFromItem(
  item: Pick<TodoItem, 'planImportant' | 'planUrgent'>,
): PlanningQuadrant {
  const { planImportant, planUrgent } = item;
  if (planImportant === undefined || planUrgent === undefined) return 'unsorted';
  if (planImportant && planUrgent) return 'do';
  if (planImportant && !planUrgent) return 'schedule';
  if (!planImportant && planUrgent) return 'delegate';
  return 'eliminate';
}

export function planningAxesForQuadrant(quadrant: PlanningQuadrant): {
  planImportant: boolean | undefined;
  planUrgent: boolean | undefined;
} {
  switch (quadrant) {
    case 'do':
      return { planImportant: true, planUrgent: true };
    case 'schedule':
      return { planImportant: true, planUrgent: false };
    case 'delegate':
      return { planImportant: false, planUrgent: true };
    case 'eliminate':
      return { planImportant: false, planUrgent: false };
    case 'unsorted':
      return { planImportant: undefined, planUrgent: undefined };
  }
}

/**
 * Order inside a quadrant: rows with `planOrder` first (ascending), then the
 * rest in the order they came in (their list order). Stable.
 */
export function sortPlanningQuadrantItems<T extends Pick<TodoItem, 'planOrder'>>(items: T[]): T[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const ao = a.item.planOrder;
      const bo = b.item.planOrder;
      const aHas = typeof ao === 'number';
      const bHas = typeof bo === 'number';
      if (aHas && bHas && ao !== bo) return ao - bo;
      if (aHas !== bHas) return aHas ? -1 : 1;
      return a.index - b.index;
    })
    .map((x) => x.item);
}

export function groupPlanningItemsByQuadrant(
  items: TodoItem[],
): Record<PlanningQuadrant, TodoItem[]> {
  const buckets: Record<PlanningQuadrant, TodoItem[]> = {
    do: [],
    schedule: [],
    delegate: [],
    eliminate: [],
    unsorted: [],
  };
  for (const item of items) {
    buckets[planningQuadrantFromItem(item)].push(item);
  }
  for (const key of Object.keys(buckets) as PlanningQuadrant[]) {
    buckets[key] = sortPlanningQuadrantItems(buckets[key]);
  }
  return buckets;
}

export type PlanningPlacementPatch = Pick<TodoItem, 'planImportant' | 'planUrgent' | 'planOrder'>;

/** Gap used when (re)numbering a quadrant, so later moves can usually take a midpoint. */
export const PLANNING_ORDER_STEP = 1024;

/**
 * Patches that put `itemId` at `targetIndex` (0-based, among the other cards)
 * of `target`. Returns only rows whose quadrant or order actually changes, so
 * a drop back into the same place writes nothing. When the neighbours already
 * carry distinct orders only the moved row is written; otherwise the target
 * quadrant is renumbered once.
 */
export function planningPlacementPatches(
  hubItems: TodoItem[],
  itemId: string,
  target: PlanningQuadrant,
  targetIndex: number,
): Array<{ id: string; patch: PlanningPlacementPatch }> {
  const moving = hubItems.find((i) => i.id === itemId);
  if (!moving) return [];
  const axes = planningAxesForQuadrant(target);
  const byQuadrant = groupPlanningItemsByQuadrant(hubItems);
  const before = byQuadrant[target];
  const others = before.filter((i) => i.id !== itemId);
  const index = Math.max(0, Math.min(targetIndex, others.length));
  const nextList = [...others.slice(0, index), moving, ...others.slice(index)];

  const sameQuadrant = planningQuadrantFromItem(moving) === target;
  if (sameQuadrant && nextList.every((item, i) => before[i]?.id === item.id)) return [];

  const prev = nextList[index - 1];
  const next = nextList[index + 1];
  const prevOrder = prev?.planOrder;
  const nextOrder = next?.planOrder;
  const othersOrdered = others.every((i) => typeof i.planOrder === 'number');
  if (othersOrdered) {
    let order: number | undefined;
    if (prev === undefined && next === undefined) order = PLANNING_ORDER_STEP;
    else if (prev === undefined && typeof nextOrder === 'number') order = nextOrder - PLANNING_ORDER_STEP;
    else if (next === undefined && typeof prevOrder === 'number') order = prevOrder + PLANNING_ORDER_STEP;
    else if (typeof prevOrder === 'number' && typeof nextOrder === 'number' && nextOrder - prevOrder > 1e-6) {
      order = (prevOrder + nextOrder) / 2;
    }
    if (order !== undefined && Number.isFinite(order)) {
      return [{ id: itemId, patch: { ...axes, planOrder: order } }];
    }
  }

  const patches: Array<{ id: string; patch: PlanningPlacementPatch }> = [];
  nextList.forEach((item, i) => {
    const order = (i + 1) * PLANNING_ORDER_STEP;
    if (item.id === itemId) {
      patches.push({ id: item.id, patch: { ...axes, planOrder: order } });
    } else if (item.planOrder !== order) {
      patches.push({
        id: item.id,
        patch: { planImportant: item.planImportant, planUrgent: item.planUrgent, planOrder: order },
      });
    }
  });
  return patches;
}

/** Order that puts a row at the end of `quadrant` (used by "add to quadrant"). */
export function planningOrderAtEnd(hubItems: TodoItem[], quadrant: PlanningQuadrant): number {
  let max = 0;
  for (const item of hubItems) {
    if (planningQuadrantFromItem(item) !== quadrant) continue;
    if (typeof item.planOrder === 'number' && item.planOrder > max) max = item.planOrder;
  }
  return max + PLANNING_ORDER_STEP;
}

export function canAddToPlanningHub(currentHubCount: number): boolean {
  return currentHubCount < PLANNING_HUB_MAX_ITEMS;
}

export function canToggleFocusToday(currentFocusCount: number, alreadyFocused: boolean): boolean {
  if (alreadyFocused) return true;
  return currentFocusCount < PLANNING_FOCUS_MAX;
}

export function planningPatchForAddToHub(
  quadrant: PlanningQuadrant = 'unsorted',
  planOrder?: number,
): Pick<TodoItem, 'planInHub' | 'planImportant' | 'planUrgent' | 'planFocusToday' | 'planOrder'> {
  return {
    planInHub: true,
    ...planningAxesForQuadrant(quadrant),
    planFocusToday: undefined,
    planOrder,
  };
}

export function planningPatchForRemoveFromHub(): Pick<
  TodoItem,
  'planInHub' | 'planFocusToday' | 'planOrder'
> {
  return {
    planInHub: false,
    planFocusToday: undefined,
    planOrder: undefined,
  };
}

export function planningHubSlotsRemaining(currentHubCount: number): number {
  return Math.max(0, PLANNING_HUB_MAX_ITEMS - currentHubCount);
}

/**
 * Pick candidate ids to add without exceeding the hub cap.
 * Evaluates against live `items` (open + not already in hub).
 */
export function pickIdsToAddToPlanningHub(items: TodoItem[], requestedIds: string[]): string[] {
  let hubCount = filterPlanningHubItems(items).length;
  const picked: string[] = [];
  for (const id of requestedIds) {
    if (hubCount >= PLANNING_HUB_MAX_ITEMS) break;
    const item = items.find((x) => x.id === id);
    if (!item || item.planInHub || !isTodoOpen(item.status) || isTodoItemArchived(item)) {
      continue;
    }
    picked.push(id);
    hubCount += 1;
  }
  return picked;
}

/** Local calendar day as `YYYY-MM-DD` (for focus-day rollover). */
export function localCalendarDayKey(ref = new Date()): string {
  const y = ref.getFullYear();
  const m = String(ref.getMonth() + 1).padStart(2, '0');
  const d = String(ref.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * True when a previously recorded focus day exists and is not today —
 * first launch (null/empty) must not wipe pins.
 */
export function shouldClearFocusForNewDay(
  storedDayKey: string | null | undefined,
  todayKey: string,
): boolean {
  if (!storedDayKey?.trim()) return false;
  return storedDayKey !== todayKey;
}

/**
 * Due date is overdue, or falls on/before the local end of `now + days`
 * (e.g. days=7 from Mon → through next Mon 23:59:59).
 */
export function isTodoDueWithinLocalDays(
  dueAt: string | undefined,
  days: number,
  now = new Date(),
): boolean {
  if (!dueAt || days < 0) return false;
  const t = Date.parse(dueAt);
  if (Number.isNaN(t)) return false;
  if (t < now.getTime()) return true;
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 23, 59, 59, 999);
  return t <= end.getTime();
}

/** Sort candidates: earliest due first, then priority, then title. */
export function comparePlanningCandidates(a: TodoItem, b: TodoItem): number {
  const aDue = a.dueAt ? Date.parse(a.dueAt) : Number.NaN;
  const bDue = b.dueAt ? Date.parse(b.dueAt) : Number.NaN;
  const aHas = !Number.isNaN(aDue);
  const bHas = !Number.isNaN(bDue);
  if (aHas !== bHas) return aHas ? -1 : 1;
  if (aHas && bHas && aDue !== bDue) return aDue - bDue;
  const pr = priorityRank(a.priority) - priorityRank(b.priority);
  if (pr !== 0) return pr;
  return a.title.localeCompare(b.title, 'en', { sensitivity: 'base' });
}

export function sortPlanningCandidates(items: TodoItem[]): TodoItem[] {
  return [...items].sort(comparePlanningCandidates);
}

export function filterCandidatesDueSoon(
  items: TodoItem[],
  withinDays = 7,
  now = new Date(),
): TodoItem[] {
  return items.filter((item) => isTodoDueWithinLocalDays(item.dueAt, withinDays, now));
}

export function isPlanningTodoOverdue(item: Pick<TodoItem, 'dueAt' | 'status'>): boolean {
  return !!item.dueAt && isPast(item.dueAt) && isTodoOpen(item.status);
}
