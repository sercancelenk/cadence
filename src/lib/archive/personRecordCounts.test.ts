import { describe, expect, it } from 'vitest';
import type { Item } from '../../core/model';
import { countPersonRecords, describeRecordCounts } from './personRecordCounts';

const item = (id: string, personId: string, archived?: boolean) => ({ id, personId, archived }) as Item;

describe('countPersonRecords', () => {
  const items = [item('a', 'p1'), item('b', 'p1', true), item('c', 'p2', true), item('d', 'p3'), item('e', 'p1', false)];

  it('counts visible and archived records of one person', () => {
    expect(countPersonRecords(items, new Set(['p1']))).toEqual({ total: 3, archived: 1 });
  });

  it('counts across several people and ignores everyone else', () => {
    expect(countPersonRecords(items, new Set(['p1', 'p2']))).toEqual({ total: 4, archived: 2 });
  });

  it('returns zeros for a person with no records', () => {
    expect(countPersonRecords(items, new Set(['nobody']))).toEqual({ total: 0, archived: 0 });
  });
});

describe('describeRecordCounts', () => {
  it('mentions the Archive only when something is archived', () => {
    expect(describeRecordCounts({ total: 4, archived: 2 })).toBe('4 records, including 2 in the Archive');
    expect(describeRecordCounts({ total: 3, archived: 0 })).toBe('3 records');
  });

  it('uses the singular for one record', () => {
    expect(describeRecordCounts({ total: 1, archived: 1 })).toBe('1 record, including 1 in the Archive');
  });
});
