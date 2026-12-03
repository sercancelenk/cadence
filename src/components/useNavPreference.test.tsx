import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { navPreferenceKey, useNavPreference } from './useNavPreference';

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

describe('useNavPreference', () => {
  it('is null until the user chooses', () => {
    expect(renderHook(() => useNavPreference('u1')).result.current[0]).toBeNull();
  });

  it('remembers the choice per user, for both values', () => {
    const { result } = renderHook(() => useNavPreference('u1'));
    act(() => result.current[1](true));
    expect(result.current[0]).toBe(true);
    expect(localStorage.getItem(navPreferenceKey('u1'))).toBe('true');
    act(() => result.current[1](false));
    expect(localStorage.getItem(navPreferenceKey('u1'))).toBe('false');
    expect(renderHook(() => useNavPreference('u1')).result.current[0]).toBe(false);
    expect(renderHook(() => useNavPreference('u2')).result.current[0]).toBeNull();
  });

  it('treats anything unexpected as no choice', () => {
    localStorage.setItem(navPreferenceKey('u1'), 'maybe');
    expect(renderHook(() => useNavPreference('u1')).result.current[0]).toBeNull();
  });

  it('does not throw when storage is unreadable or unwritable; the choice still holds for the session', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    const { result } = renderHook(() => useNavPreference('u1'));
    expect(result.current[0]).toBeNull();
    act(() => result.current[1](true));
    expect(result.current[0]).toBe(true);
  });

  it('does not store anything without a user', () => {
    const { result } = renderHook(() => useNavPreference(''));
    act(() => result.current[1](true));
    expect(localStorage.length).toBe(0);
  });
});
