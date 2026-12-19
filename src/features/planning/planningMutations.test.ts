import { describe, expect, it } from 'vitest';
import { emptyData, type AppData, type TodoItem } from '../../model';
import { filterPlanningHubItems, groupPlanningItemsByQuadrant } from '../../lib/planningMatrix';
import { addToPlanningHub } from './planningMutations';

const AT = '2026-10-24T10:00:00.000Z';
const todo = (id: string, over: Partial<TodoItem> = {}): TodoItem =>
  ({ id, groupId: 'g1', title: `Task ${id}`, status: 'todo', done: false, sortOrder: 1, createdAt: AT, updatedAt: AT, ...over }) as TodoItem;
const DO = { planInHub: true, planImportant: true, planUrgent: true };

function data(todoItems: TodoItem[]): AppData {
  return { ...emptyData(), todoGroups: [{ id: 'g1', name: 'Work', sortOrder: 1, createdAt: AT }], todoItems };
}
const doOrder = (d: AppData) => groupPlanningItemsByQuadrant(filterPlanningHubItems(d.todoItems)).do.map((t) => t.id);

describe('addToPlanningHub', () => {
  it('puts tasks added to a quadrant after its legacy rows that have no order', () => {
    const before = data([todo('legacy1', DO), todo('legacy2', DO), todo('x'), todo('y')]);
    const { data: after, added } = addToPlanningHub(before, ['x', 'y'], 'do');
    expect(added).toBe(2);
    expect(doOrder(after)).toEqual(['legacy1', 'legacy2', 'x', 'y']);
    // Nothing but planning fields changed, and every task is still there.
    expect(after.todoItems.map((t) => [t.id, t.title])).toEqual(before.todoItems.map((t) => [t.id, t.title]));
  });

  it('puts them after ordered rows too', () => {
    const before = data([todo('a', { ...DO, planOrder: 1024 }), todo('b', { ...DO, planOrder: 2048 }), todo('x')]);
    expect(doOrder(addToPlanningHub(before, ['x'], 'do').data)).toEqual(['a', 'b', 'x']);
  });

  it('adds to Unsorted without an order, and skips tasks already in Planning', () => {
    const before = data([todo('a', DO), todo('x')]);
    const { data: after, added } = addToPlanningHub(before, ['a', 'x']);
    expect(added).toBe(1);
    const x = after.todoItems.find((t) => t.id === 'x')!;
    expect(x.planInHub).toBe(true);
    expect(x.planOrder).toBeUndefined();
    expect(groupPlanningItemsByQuadrant(filterPlanningHubItems(after.todoItems)).unsorted.map((t) => t.id)).toEqual(['x']);
  });
});
