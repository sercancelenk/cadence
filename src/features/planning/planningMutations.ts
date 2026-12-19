import { updateTodoItem } from '../../core/actions';
import type { AppData } from '../../model';
import {
  filterPlanningHubItems,
  pickIdsToAddToPlanningHub,
  planningPatchForAddToHub,
  planningPlacementPatches,
  type PlanningQuadrant,
} from '../../lib/planningMatrix';

/** Places each id at the end (or from `index` on) of `quadrant`, one after another, on `data`. */
export function placeAllInPlanning(data: AppData, ids: string[], quadrant: PlanningQuadrant, index?: number): AppData {
  let next = data;
  ids.forEach((id, i) => {
    const hub = filterPlanningHubItems(next.todoItems);
    const at = index === undefined ? Number.MAX_SAFE_INTEGER : index + i;
    for (const p of planningPlacementPatches(hub, id, quadrant, at)) {
      next = updateTodoItem(next, p.id, p.patch);
    }
  });
  return next;
}

/**
 * Adds the open to-dos in `ids` (up to the hub cap) to Planning. For a quadrant they go
 * to its end through the same placement as a move, so they land after rows that have
 * no order yet (legacy rows) instead of jumping above them.
 */
export function addToPlanningHub(
  data: AppData,
  ids: string[],
  quadrant: PlanningQuadrant = 'unsorted',
): { data: AppData; added: number } {
  const toAdd = pickIdsToAddToPlanningHub(data.todoItems, ids);
  if (toAdd.length === 0) return { data, added: 0 };
  let next = data;
  for (const id of toAdd) next = updateTodoItem(next, id, planningPatchForAddToHub('unsorted'));
  if (quadrant !== 'unsorted') next = placeAllInPlanning(next, toAdd, quadrant);
  return { data: next, added: toAdd.length };
}
