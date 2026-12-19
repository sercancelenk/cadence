import { describe, expect, it } from 'vitest';
import type { TodoItem } from '../model';
import {
  PLANNING_ORDER_STEP,
  groupPlanningItemsByQuadrant,
  planningOrderAtEnd,
  planningPatchForAddToHub,
  planningPatchForRemoveFromHub,
  planningPlacementPatches,
  sortPlanningQuadrantItems,
} from './planningMatrix';

const AT = '2026-12-18T10:00:00.000Z';
const t = (id: string, over: Partial<TodoItem> = {}): TodoItem =>
  ({ id, groupId: 'g', title: id, status: 'todo', done: false, createdAt: AT, updatedAt: AT, planInHub: true, ...over }) as TodoItem;
const DO = { planImportant: true, planUrgent: true } as const;

function apply(items: TodoItem[], patches: Array<{ id: string; patch: Partial<TodoItem> }>): TodoItem[] {
  return items.map((i) => {
    const p = patches.find((x) => x.id === i.id);
    return p ? { ...i, ...p.patch } : i;
  });
}
const ids = (items: TodoItem[]) => items.map((i) => i.id);

describe('sortPlanningQuadrantItems', () => {
  it('puts ordered rows first by order and keeps the rest in list order', () => {
    const out = sortPlanningQuadrantItems([t('a'), t('b', { planOrder: 2 }), t('c'), t('d', { planOrder: 1 })]);
    expect(ids(out)).toEqual(['d', 'b', 'a', 'c']);
  });
});

describe('planningPlacementPatches', () => {
  it('writes nothing when a card is dropped back where it was', () => {
    const items = [t('a', DO), t('b', DO)];
    expect(planningPlacementPatches(items, 'a', 'do', 0)).toEqual([]);
    expect(planningPlacementPatches(items, 'b', 'do', 1)).toEqual([]);
  });

  it('renumbers a legacy quadrant once so the user order sticks', () => {
    const items = [t('a', DO), t('b', DO), t('c', DO)];
    const patches = planningPlacementPatches(items, 'c', 'do', 0);
    const next = groupPlanningItemsByQuadrant(apply(items, patches)).do;
    expect(ids(next)).toEqual(['c', 'a', 'b']);
  });

  it('writes only the moved row when neighbours already have orders', () => {
    const items = [t('a', { ...DO, planOrder: 1024 }), t('b', { ...DO, planOrder: 2048 }), t('c', { ...DO, planOrder: 3072 })];
    const patches = planningPlacementPatches(items, 'c', 'do', 1);
    expect(patches).toHaveLength(1);
    expect(ids(groupPlanningItemsByQuadrant(apply(items, patches)).do)).toEqual(['a', 'c', 'b']);
  });

  it('moves across quadrants at the drop index and sets the axes', () => {
    const items = [t('u'), t('a', { ...DO, planOrder: 1024 }), t('b', { ...DO, planOrder: 2048 })];
    const patches = planningPlacementPatches(items, 'u', 'do', 1);
    const next = apply(items, patches);
    expect(ids(groupPlanningItemsByQuadrant(next).do)).toEqual(['a', 'u', 'b']);
    expect(groupPlanningItemsByQuadrant(next).unsorted).toEqual([]);
  });

  it('moves to the top and to the end of a quadrant', () => {
    const items = [t('x'), t('a', { ...DO, planOrder: 1024 })];
    expect(ids(groupPlanningItemsByQuadrant(apply(items, planningPlacementPatches(items, 'x', 'do', 0))).do)).toEqual(['x', 'a']);
    expect(ids(groupPlanningItemsByQuadrant(apply(items, planningPlacementPatches(items, 'x', 'do', 9))).do)).toEqual(['a', 'x']);
  });

  it('back to Unsorted clears both axes', () => {
    const items = [t('a', DO)];
    const [p] = planningPlacementPatches(items, 'a', 'unsorted', 0);
    expect(p?.patch.planImportant).toBeUndefined();
    expect(p?.patch.planUrgent).toBeUndefined();
  });

  it('renumbers when there is no room left between two neighbours', () => {
    const items = [t('a', { ...DO, planOrder: 1 }), t('b', { ...DO, planOrder: 1 + 1e-9 }), t('c', { ...DO, planOrder: 5 })];
    const next = apply(items, planningPlacementPatches(items, 'c', 'do', 1));
    expect(ids(groupPlanningItemsByQuadrant(next).do)).toEqual(['a', 'c', 'b']);
  });

  it('ignores an unknown id', () => {
    expect(planningPlacementPatches([t('a')], 'nope', 'do', 0)).toEqual([]);
  });
});

describe('add / remove patches', () => {
  it('can add straight into a quadrant at the end', () => {
    const hub = [t('a', { ...DO, planOrder: 2048 })];
    const order = planningOrderAtEnd(hub, 'do');
    expect(order).toBe(2048 + PLANNING_ORDER_STEP);
    expect(planningPatchForAddToHub('do', order)).toMatchObject({ planInHub: true, planImportant: true, planUrgent: true, planOrder: order });
  });

  it('remove clears the planning order too', () => {
    const p = planningPatchForRemoveFromHub();
    expect('planOrder' in p && p.planOrder === undefined).toBe(true);
  });
});
