import { describe, expect, it } from 'vitest';
import type { TodoItem } from '../../model';
import { draftFromItem, isoToLocalInput, localInputToIso, planningTodoPatchFromDraft } from './PlanningTodoPreviewDialog';

const base = {
  id: 'a',
  groupId: 'g1',
  title: 'Write report',
  status: 'todo',
  done: false,
  dueAt: '2026-03-01T09:00:27.123Z',
  priority: 'high',
  body: 'keep me',
  bodyFormat: 'markdown',
  createdAt: '2026-01-01',
  updatedAt: '2026-01-01',
} as TodoItem;

describe('planningTodoPatchFromDraft', () => {
  it('writes nothing when nothing changed (due seconds and body kept)', () => {
    expect(planningTodoPatchFromDraft(base, draftFromItem(base))).toEqual({});
  });

  it('writes only the fields the user changed', () => {
    const d = { ...draftFromItem(base), title: '  New title ', priority: '' as const, groupId: 'g2' };
    expect(planningTodoPatchFromDraft(base, d)).toEqual({ title: 'New title', priority: undefined, groupId: 'g2' });
  });

  it('never saves an empty title', () => {
    expect(planningTodoPatchFromDraft(base, { ...draftFromItem(base), title: '   ' })).toEqual({});
  });

  it('clears and sets the due date', () => {
    expect(planningTodoPatchFromDraft(base, { ...draftFromItem(base), due: '' })).toEqual({ dueAt: undefined });
    const p = planningTodoPatchFromDraft(base, { ...draftFromItem(base), due: '2026-04-02T10:30' });
    expect(isoToLocalInput(p.dueAt)).toBe('2026-04-02T10:30');
  });

  it('round-trips local input values', () => {
    expect(isoToLocalInput(localInputToIso('2026-12-18T22:05'))).toBe('2026-12-18T22:05');
    expect(localInputToIso('')).toBeUndefined();
    expect(isoToLocalInput('not a date')).toBe('');
  });
});
