import { describe, expect, it } from 'vitest';
import type { TodoItem } from '../../model';
import { buildTrayFocusSummary, TRAY_FOCUS_MAX, trayFocusSummaryKey } from './trayFocusSummary';

function item(partial: Partial<TodoItem> & Pick<TodoItem, 'id'>): TodoItem {
  return {
    groupId: 'g1',
    title: `Task ${partial.id}`,
    status: 'todo',
    done: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...partial,
  };
}

const focused = (id: string, extra: Partial<TodoItem> = {}) =>
  item({ id, planInHub: true, planFocusToday: true, ...extra });

describe('buildTrayFocusSummary', () => {
  it('lists the first five Today focus tasks in workspace order, with only id, title and done', () => {
    const items = [
      focused('a', { body: 'secret body', priority: 'high' }),
      item({ id: 'not-focused', planInHub: true }),
      focused('b'),
      focused('c'),
      focused('d'),
      focused('e'),
      focused('f'),
    ];
    const summary = buildTrayFocusSummary(items);
    expect(TRAY_FOCUS_MAX).toBe(5);
    expect(summary.map((s) => s.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(summary[0]).toEqual({ id: 'a', title: 'Task a', done: false });
  });

  it('leaves out tasks the Planning strip leaves out (done, archived, outside the hub)', () => {
    const items = [
      focused('done', { status: 'done', done: true }),
      focused('cancelled', { status: 'cancelled' }),
      focused('archived', { archived: true }),
      item({ id: 'pinned-not-in-hub', planFocusToday: true }),
      focused('open', { status: 'in_progress' }),
    ];
    expect(buildTrayFocusSummary(items)).toEqual([{ id: 'open', title: 'Task open', done: false }]);
  });

  it('is empty when nothing is pinned', () => {
    expect(buildTrayFocusSummary([item({ id: 'x' })])).toEqual([]);
  });

  it('keys equal summaries the same and different ones differently', () => {
    const a = [{ id: '1', title: 'One', done: false }];
    expect(trayFocusSummaryKey(a)).toBe(trayFocusSummaryKey([{ ...a[0]! }]));
    expect(trayFocusSummaryKey(a)).not.toBe(trayFocusSummaryKey([{ id: '1', title: 'One!', done: false }]));
    expect(trayFocusSummaryKey([])).not.toBe(trayFocusSummaryKey(a));
  });
});
