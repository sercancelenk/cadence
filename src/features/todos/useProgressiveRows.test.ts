import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { splitMountedRows, useProgressiveRows } from './useProgressiveRows';

const mk = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `t${i}` }));

describe('splitMountedRows', () => {
  it('mounts the first rows and counts the rest as hidden', () => {
    const { head, extras, hidden } = splitMountedRows(mk(100), 10, new Set());
    expect(head).toHaveLength(10);
    expect(extras).toEqual([]);
    expect(hidden).toBe(90);
  });

  it('keeps a previously mounted row that moved beyond the slice, in list order', () => {
    const { head, extras, hidden } = splitMountedRows(mk(100), 10, new Set(['t3', 't50', 't70']));
    expect(head.map((r) => r.id)).toEqual(mk(10).map((r) => r.id));
    expect(extras.map((r) => r.id)).toEqual(['t50', 't70']);
    expect(hidden).toBe(100 - 10 - 2);
  });
});

describe('useProgressiveRows', () => {
  it('extends by step and never shrinks', () => {
    const rows = mk(100);
    const { result } = renderHook(() => useProgressiveRows(rows, null, { initial: 10, step: 10 }));
    expect(result.current.head).toHaveLength(10);
    act(() => result.current.loadMore());
    expect(result.current.head).toHaveLength(20);
    expect(result.current.hidden).toBe(80);
  });

  it('never drops a mounted row when the order changes', () => {
    const rows = mk(100);
    const { result, rerender } = renderHook(
      ({ list }) => useProgressiveRows(list, null, { initial: 10, step: 10 }),
      { initialProps: { list: rows } },
    );
    expect(result.current.head.map((r) => r.id)).toContain('t3');
    // t3 moves to the very end (e.g. it was completed).
    rerender({ list: [...rows.filter((r) => r.id !== 't3'), { id: 't3' }] });
    const mountedIds = [...result.current.head, ...result.current.extras].map((r) => r.id);
    expect(mountedIds).toContain('t3');
  });

  it('extends the slice to a focused row and keeps it after the focus clears', () => {
    const rows = mk(100);
    const { result, rerender } = renderHook(
      ({ focus }: { focus: string | null }) => useProgressiveRows(rows, focus, { initial: 10, step: 10 }),
      { initialProps: { focus: 't85' as string | null } },
    );
    expect(result.current.head.map((r) => r.id)).toContain('t85');
    rerender({ focus: null });
    expect(result.current.head.map((r) => r.id)).toContain('t85');
    expect(result.current.extras).toEqual([]);
  });
});
