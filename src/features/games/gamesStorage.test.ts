import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gamesKey, readGameSlot, writeGameSlot } from './gamesStorage';

const identity = (raw: unknown) => raw;

describe('gamesStorage', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('uses the per-user key', () => {
    expect(gamesKey('u1')).toBe('cadence.games.v1:u1');
  });

  it('round-trips a slot', () => {
    writeGameSlot('u1', '2048', { best: 5 });
    expect(readGameSlot('u1', '2048', identity, null)).toEqual({ best: 5 });
  });

  it('keeps other slots when one is written', () => {
    writeGameSlot('u1', '2048', { best: 5 });
    writeGameSlot('u1', 'sudoku', { solved: 2 });
    expect(readGameSlot('u1', '2048', identity, null)).toEqual({ best: 5 });
    expect(readGameSlot('u1', 'sudoku', identity, null)).toEqual({ solved: 2 });
  });

  it('keeps other slots when one is corrupt', () => {
    localStorage.setItem(gamesKey('u1'), JSON.stringify({ '2048': 'garbage', sudoku: { solved: 3 } }));
    const only = (raw: unknown): object | string | null => (typeof raw === 'object' && raw !== null ? raw : null);
    expect(readGameSlot<object | string>('u1', '2048', only, 'fallback')).toBe('fallback');
    expect(readGameSlot<object | string>('u1', 'sudoku', only, 'fallback')).toEqual({ solved: 3 });
    writeGameSlot('u1', 'pathway', { solved: 1 });
    expect(JSON.parse(localStorage.getItem(gamesKey('u1')) ?? '{}')).toEqual({
      '2048': 'garbage',
      sudoku: { solved: 3 },
      pathway: { solved: 1 },
    });
  });

  it('returns the fallback when parse returns null or the slot is missing', () => {
    writeGameSlot('u1', '2048', { best: 1 });
    expect(readGameSlot('u1', '2048', () => null, 'fb')).toBe('fb');
    expect(readGameSlot('u1', 'pathway', identity, 'fb')).toBe('fb');
  });

  it('returns the fallback for malformed JSON and for a non-object root', () => {
    for (const bad of ['not json', '[]', 'null', '42', '"x"']) {
      localStorage.setItem(gamesKey('u1'), bad);
      expect(readGameSlot('u1', '2048', identity, 'fb')).toBe('fb');
    }
  });

  it('separates users', () => {
    writeGameSlot('u1', '2048', { best: 9 });
    expect(readGameSlot('u2', '2048', identity, 'fb')).toBe('fb');
    expect(readGameSlot('u1', '2048', identity, 'fb')).toEqual({ best: 9 });
  });

  it('does nothing for an empty userId', () => {
    writeGameSlot('', '2048', { best: 9 });
    expect(localStorage.length).toBe(0);
    localStorage.setItem(gamesKey(''), JSON.stringify({ '2048': { best: 1 } }));
    expect(readGameSlot('', '2048', identity, 'fb')).toBe('fb');
  });

  it('survives a throwing setItem and getItem', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    expect(() => writeGameSlot('u1', '2048', { best: 1 })).not.toThrow();
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(() => readGameSlot('u1', '2048', identity, 'fb')).not.toThrow();
    expect(readGameSlot('u1', '2048', identity, 'fb')).toBe('fb');
    expect(() => writeGameSlot('u1', 'sudoku', { solved: 1 })).not.toThrow();
  });

  it('survives a parse function that throws', () => {
    writeGameSlot('u1', '2048', { best: 1 });
    const boom = () => {
      throw new Error('bad');
    };
    expect(readGameSlot('u1', '2048', boom, 'fb')).toBe('fb');
  });

  it('replaces a malformed root on write', () => {
    localStorage.setItem(gamesKey('u1'), 'not json');
    writeGameSlot('u1', '2048', { best: 4 });
    expect(readGameSlot('u1', '2048', identity, 'fb')).toEqual({ best: 4 });
  });
});
