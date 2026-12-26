import { describe, expect, it } from 'vitest';
import { priorityShort, sortGroups } from './todoUiUtils';
import type { TodoGroup } from '../../model';

describe('priorityShort', () => {
  it('maps known priorities', () => {
    expect(priorityShort('urgent')).toBe('U');
    expect(priorityShort('high')).toBe('H');
    expect(priorityShort('normal')).toBe('N');
    expect(priorityShort('low')).toBe('L');
  });
});

describe('sortGroups', () => {
  function group(
    id: string,
    opts: Partial<Pick<TodoGroup, 'pinned' | 'archived' | 'sortOrder'>> = {},
  ): TodoGroup {
    return {
      id,
      name: id,
      sortOrder: opts.sortOrder ?? 0,
      pinned: opts.pinned,
      archived: opts.archived,
      createdAt: '2026-01-01',
    };
  }

  it('orders pinned before unpinned, archived last', () => {
    const sorted = sortGroups([
      group('archived', { archived: true, sortOrder: 0 }),
      group('normal', { sortOrder: 2 }),
      group('pinned', { pinned: true, sortOrder: 1 }),
    ]);
    expect(sorted.map((g) => g.id)).toEqual(['pinned', 'normal', 'archived']);
  });

  it('sorts by sortOrder within the same tier', () => {
    const sorted = sortGroups([group('b', { sortOrder: 2 }), group('a', { sortOrder: 1 })]);
    expect(sorted.map((g) => g.id)).toEqual(['a', 'b']);
  });
});
