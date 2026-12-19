import type { TodoItem } from '../../model';

/** The planning fields a board change can touch. Nothing else is ever restored. */
export type PlanningFields = Pick<TodoItem, 'planInHub' | 'planImportant' | 'planUrgent' | 'planOrder' | 'planFocusToday'>;

const KEYS = ['planInHub', 'planImportant', 'planUrgent', 'planOrder', 'planFocusToday'] as const;

export function pickPlanningFields(item: TodoItem): PlanningFields {
  return {
    planInHub: item.planInHub,
    planImportant: item.planImportant,
    planUrgent: item.planUrgent,
    planOrder: item.planOrder,
    planFocusToday: item.planFocusToday,
  };
}

function sameFields(a: PlanningFields, b: PlanningFields): boolean {
  return KEYS.every((k) => (a[k] ?? undefined) === (b[k] ?? undefined));
}

export function capturePlanningFields(items: readonly TodoItem[], ids: readonly string[]): Record<string, PlanningFields> {
  const out: Record<string, PlanningFields> = {};
  for (const id of ids) {
    const item = items.find((x) => x.id === id);
    if (item) out[id] = pickPlanningFields(item);
  }
  return out;
}

/**
 * Undo for a planning board change. A task goes back to its earlier planning
 * fields only if it still holds exactly what the change wrote; one moved or
 * edited on the board since, or gone, is left alone and counted in `skipped`.
 * Titles, notes, status and every other field are never touched.
 */
export function planningRestorePatches(
  current: readonly TodoItem[],
  before: Readonly<Record<string, PlanningFields>>,
  after: Readonly<Record<string, PlanningFields>>,
): { restore: Array<{ id: string; patch: PlanningFields }>; skipped: number } {
  const restore: Array<{ id: string; patch: PlanningFields }> = [];
  let skipped = 0;
  for (const id of Object.keys(after)) {
    const now = current.find((x) => x.id === id);
    const prev = before[id];
    const wrote = after[id];
    if (!now || !prev || !wrote || !sameFields(pickPlanningFields(now), wrote)) {
      skipped += 1;
      continue;
    }
    if (sameFields(prev, wrote)) continue;
    restore.push({ id, patch: { ...prev, planFocusToday: prev.planFocusToday ?? undefined } });
  }
  return { restore, skipped };
}
