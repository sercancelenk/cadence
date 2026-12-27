import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { parseClosedParents, todoSubtasksClosedKey } from './todoPreferences';
import { useTodoPagePreferences } from './useTodoPagePreferences';

afterEach(() => localStorage.clear());

describe('closed sub-task groups', () => {
  it('survive a restart, per user, and only closed ones are kept', () => {
    const first = renderHook(() => useTodoPagePreferences('u1'));
    expect(first.result.current.closedParents.size).toBe(0);
    act(() => first.result.current.setParentOpen('p1', false));
    act(() => first.result.current.setParentOpen('p2', false));
    act(() => first.result.current.setParentOpen('p2', true));
    expect(JSON.parse(localStorage.getItem(todoSubtasksClosedKey('u1'))!)).toEqual(['p1']);
    first.unmount();

    const again = renderHook(() => useTodoPagePreferences('u1'));
    expect([...again.result.current.closedParents]).toEqual(['p1']);
    const other = renderHook(() => useTodoPagePreferences('u2'));
    expect(other.result.current.closedParents.size).toBe(0);
  });

  it('forgets only ids of tasks that no longer exist', () => {
    localStorage.setItem(todoSubtasksClosedKey('u1'), JSON.stringify(['gone', 'kept']));
    const { result } = renderHook(() => useTodoPagePreferences('u1'));
    act(() => result.current.pruneClosedParents(new Set(['kept', 'other'])));
    expect([...result.current.closedParents]).toEqual(['kept']);
  });

  it('reads a damaged value as nothing closed', () => {
    expect(parseClosedParents('{"x":1}')).toEqual([]);
    expect(parseClosedParents('not json')).toEqual([]);
    expect(parseClosedParents('["a", 3, "", "a"]')).toEqual(['a']);
  });
});
