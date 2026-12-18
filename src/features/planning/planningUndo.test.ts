import { describe, expect, it } from 'vitest';
import type { TodoItem } from '../../model';
import { capturePlanningFields, planningRestorePatches } from './planningUndo';

const AT = '2026-12-18T10:00:00.000Z';
const t = (id: string, over: Partial<TodoItem> = {}): TodoItem =>
  ({ id, groupId: 'g', title: id, status: 'todo', done: false, createdAt: AT, updatedAt: AT, planInHub: true, ...over }) as TodoItem;

describe('planningRestorePatches', () => {
  it('restores the earlier quadrant and order', () => {
    const before = capturePlanningFields([t('a', { planOrder: 5 })], ['a']);
    const moved = [t('a', { planImportant: true, planUrgent: true, planOrder: 9 })];
    const after = capturePlanningFields(moved, ['a']);
    const { restore, skipped } = planningRestorePatches(moved, before, after);
    expect(skipped).toBe(0);
    expect(restore).toEqual([{ id: 'a', patch: expect.objectContaining({ planImportant: undefined, planUrgent: undefined, planOrder: 5, planInHub: true }) }]);
  });

  it('brings a removed card back into the hub', () => {
    const before = capturePlanningFields([t('a', { planImportant: false, planUrgent: false, planOrder: 1 })], ['a']);
    const removed = [t('a', { planInHub: false, planImportant: false, planUrgent: false })];
    const { restore } = planningRestorePatches(removed, before, capturePlanningFields(removed, ['a']));
    expect(restore[0]?.patch).toMatchObject({ planInHub: true, planOrder: 1 });
  });

  it('skips a card that was moved again or deleted since', () => {
    const before = capturePlanningFields([t('a'), t('b')], ['a', 'b']);
    const after = capturePlanningFields([t('a', { planImportant: true, planUrgent: true }), t('b', { planImportant: true, planUrgent: true })], ['a', 'b']);
    const current = [t('a', { planImportant: false, planUrgent: true })];
    const { restore, skipped } = planningRestorePatches(current, before, after);
    expect(restore).toEqual([]);
    expect(skipped).toBe(2);
  });
});
