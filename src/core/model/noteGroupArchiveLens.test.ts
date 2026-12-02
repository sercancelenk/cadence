import { describe, expect, it } from 'vitest';
import type { Note, NoteGroup } from './index';
import {
  effectivelyArchivedGroupIds,
  isGroupEffectivelyArchived,
  isNoteEffectivelyArchived,
  noteArchiveLens,
} from './noteGroupTree';

const TS = '2026-01-01T00:00:00.000Z';
const g = (id: string, parentId?: string, archived?: boolean): NoteGroup => ({
  id,
  name: id,
  sortOrder: 0,
  createdAt: TS,
  ...(parentId !== undefined ? { parentId } : {}),
  ...(archived !== undefined ? { archived } : {}),
});

/** Deterministic PRNG so failures are reproducible. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function randomForest(seed: number, size: number): NoteGroup[] {
  const r = rng(seed);
  const ids = Array.from({ length: size }, (_, i) => `g${i}`);
  return ids.map((id, i) => {
    const roll = r();
    let parent: string | undefined;
    if (roll < 0.15) parent = undefined;
    else if (roll < 0.22) parent = id; // self
    else if (roll < 0.3) parent = 'missing-parent'; // dangling
    else if (roll < 0.5) parent = ids[Math.floor(r() * size)]; // arbitrary, may cycle
    else parent = i > 0 ? ids[Math.floor(r() * i)] : undefined; // proper forest
    const a = r();
    const archived = a < 0.15 ? true : a < 0.25 ? false : undefined;
    return g(id, parent, archived);
  });
}

describe('effectivelyArchivedGroupIds equivalence with isGroupEffectivelyArchived', () => {
  it('matches on 300 generated forests incl. cycles, dangling, self parents', () => {
    for (let seed = 1; seed <= 300; seed += 1) {
      const groups = randomForest(seed, 1 + (seed % 25));
      const set = effectivelyArchivedGroupIds(groups);
      for (const grp of groups) {
        expect(set.has(grp.id), `seed ${seed} group ${grp.id}`).toBe(
          isGroupEffectivelyArchived(groups, grp.id),
        );
      }
      expect(set.has('not-a-group')).toBe(isGroupEffectivelyArchived(groups, 'not-a-group'));
    }
  });

  it('matches on a deep chain and on explicit cycles', () => {
    const chain = Array.from({ length: 60 }, (_, i) =>
      g(`c${i}`, i === 0 ? undefined : `c${i - 1}`, i === 7 ? true : undefined),
    );
    const cycle = [g('x', 'y', true), g('y', 'z'), g('z', 'x'), g('leaf', 'y')];
    for (const groups of [chain, cycle, [g('s', 's', true), g('d', 'nope')]]) {
      const set = effectivelyArchivedGroupIds(groups);
      for (const grp of groups) {
        expect(set.has(grp.id)).toBe(isGroupEffectivelyArchived(groups, grp.id));
      }
    }
  });

  it('handles duplicate ids like the indexed lookup (last wins)', () => {
    const groups = [g('a', undefined, true), g('a'), g('b', 'a')];
    const set = effectivelyArchivedGroupIds(groups);
    for (const grp of groups) expect(set.has(grp.id)).toBe(isGroupEffectivelyArchived(groups, grp.id));
  });
});

describe('noteArchiveLens equivalence with isNoteEffectivelyArchived', () => {
  it('matches for notes in, out of, and dangling from the forest', () => {
    for (let seed = 1; seed <= 100; seed += 1) {
      const groups = randomForest(seed * 7, 1 + (seed % 20));
      const lens = noteArchiveLens(groups);
      const gids: (string | undefined)[] = [undefined, 'ghost', ...groups.map((x) => x.id)];
      for (const groupId of gids) {
        for (const archived of [undefined, false, true]) {
          const n: Pick<Note, 'archived' | 'groupId'> = { groupId, archived };
          expect(lens(n)).toBe(isNoteEffectivelyArchived(n, groups));
        }
      }
    }
  });
});
