import { describe, expect, it } from 'vitest';
import type { NoteGroup } from '../../model';
import { NOTE_LIST_TONES, noteListTones, toneOfList } from './noteListTones';

const list = (n: number, over: Partial<NoteGroup> = {}): NoteGroup => ({
  id: `list-${n}`,
  name: `List ${n}`,
  sortOrder: n,
  createdAt: `2026-01-${String(n).padStart(2, '0')}T00:00:00.000Z`,
  ...over,
});
const some = (count: number) => Array.from({ length: count }, (_, i) => list(i + 1));

describe('noteListTones', () => {
  it('gives the first eight lists eight different tones, then spreads evenly', () => {
    expect(new Set(noteListTones(some(8)).values()).size).toBe(NOTE_LIST_TONES.length);
    const counts = new Map<string, number>();
    for (const tone of noteListTones(some(20)).values()) counts.set(tone, (counts.get(tone) ?? 0) + 1);
    expect(Math.max(...counts.values()) - Math.min(...counts.values())).toBeLessThanOrEqual(1);
  });

  it('keeps every tone when lists are reordered, renamed, archived or added', () => {
    const lists = some(6);
    const before = noteListTones(lists);
    const changed = [...lists].reverse().map((g, i) => ({ ...g, sortOrder: i, name: `x${i}`, archived: i % 2 === 0 }));
    const after = noteListTones([...changed, list(7)]);
    for (const [id, tone] of before) expect(after.get(id), id).toBe(tone);
  });

  it('gives sub-lists the tone of the list at the top', () => {
    const lists = [list(1), list(2, { parentId: 'list-1' }), list(3, { parentId: 'list-2' })];
    const tones = noteListTones(lists);
    expect([...tones.keys()]).toEqual(['list-1']);
    expect(toneOfList(lists, tones, 'list-3')).toBe(tones.get('list-1'));
  });

  it('copes with data it cannot trust: a missing date, the same list twice, a parent that is gone', () => {
    const odd = [
      list(1, { createdAt: undefined as unknown as string }),
      list(2),
      list(2),
      list(3, { parentId: 'gone' }),
    ];
    expect([...noteListTones(odd).keys()].sort()).toEqual(['list-1', 'list-2', 'list-3']);
  });
});
