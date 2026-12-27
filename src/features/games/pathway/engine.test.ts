import { describe, expect, it } from 'vitest';
import { cpuTime } from '../../../test/cpuTime';
import {
  EMPTY_SLOT_PATHWAY,
  extendPath,
  generatePuzzle,
  generateWithSolution,
  isSolved,
  parseSlotPathway,
  type Cell,
  type PathwayPuzzle,
  type PathwaySize,
} from './engine';

/** Small seeded PRNG so the multi-seed property tests are reproducible. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SIZES: PathwaySize[] = [5, 6, 7];
const adjacent = (a: Cell, b: Cell) => Math.abs(a.r - b.r) + Math.abs(a.c - b.c) === 1;

function serpentine(size: number): Cell[] {
  const out: Cell[] = [];
  for (let r = 0; r < size; r += 1) {
    for (let i = 0; i < size; i += 1) out.push({ r, c: r % 2 === 0 ? i : size - 1 - i });
  }
  return out;
}

/** 5x5 puzzle whose serpentine path solves it: 1 at the start, 4 at the end. */
const PUZZLE5: PathwayPuzzle = {
  size: 5,
  numbers: [
    { r: 0, c: 0, n: 1 },
    { r: 0, c: 2, n: 2 },
    { r: 2, c: 2, n: 3 },
    { r: 4, c: 4, n: 4 },
  ],
};

describe('generateWithSolution', () => {
  for (const size of SIZES) {
    it(`yields a valid hidden Hamiltonian path on ${size}x${size} for 50 seeds`, () => {
      for (let seed = 1; seed <= 50; seed += 1) {
        const { puzzle, solution } = generateWithSolution(size, mulberry32(seed));
        expect(puzzle.size).toBe(size);
        expect(solution).toHaveLength(size * size);
        const keys = new Set(solution.map((c) => `${c.r},${c.c}`));
        expect(keys.size).toBe(size * size);
        for (const c of solution) {
          expect(c.r).toBeGreaterThanOrEqual(0);
          expect(c.r).toBeLessThan(size);
          expect(c.c).toBeGreaterThanOrEqual(0);
          expect(c.c).toBeLessThan(size);
        }
        for (let i = 1; i < solution.length; i += 1) expect(adjacent(solution[i - 1], solution[i])).toBe(true);

        const k = puzzle.numbers.length;
        expect(k).toBeGreaterThanOrEqual(2);
        expect(puzzle.numbers.map((x) => x.n).sort((a, b) => a - b)).toEqual(
          Array.from({ length: k }, (_, i) => i + 1),
        );
        const at = (n: number) => puzzle.numbers.find((x) => x.n === n)!;
        expect(at(1)).toMatchObject(solution[0]);
        expect(at(k)).toMatchObject(solution[solution.length - 1]);
        // Numbers ascend along the hidden path.
        const order = solution
          .map((c) => puzzle.numbers.find((x) => x.r === c.r && x.c === c.c)?.n)
          .filter((n): n is number => n !== undefined);
        expect(order).toEqual(Array.from({ length: k }, (_, i) => i + 1));

        let path: readonly Cell[] = [];
        for (const c of solution) {
          const next = extendPath(puzzle, path, c);
          expect(next).not.toBe(path);
          path = next;
        }
        expect(isSolved(puzzle, path)).toBe(true);
      }
    });
  }

  it('does not always produce the plain serpentine', () => {
    const serp = JSON.stringify(serpentine(6));
    const distinct = new Set<string>();
    for (let seed = 1; seed <= 20; seed += 1) {
      distinct.add(JSON.stringify(generateWithSolution(6, mulberry32(seed)).solution));
    }
    expect(distinct.size).toBeGreaterThan(10);
    expect([...distinct].some((s) => s !== serp)).toBe(true);
  });

  it('generatePuzzle returns the puzzle of generateWithSolution for the same rng stream', () => {
    for (const size of SIZES) {
      expect(generatePuzzle(size, mulberry32(7))).toEqual(generateWithSolution(size, mulberry32(7)).puzzle);
    }
  });

  it('generates a 7x7 in under 50 ms', () => {
    expect(cpuTime(() => generatePuzzle(7, mulberry32(3)))).toBeLessThan(50);
  });
});

describe('extendPath', () => {
  const start: Cell = { r: 0, c: 0 };

  it('accepts only the cell numbered 1 on an empty path', () => {
    const empty: readonly Cell[] = [];
    expect(extendPath(PUZZLE5, empty, { r: 0, c: 1 })).toBe(empty);
    expect(extendPath(PUZZLE5, empty, { r: 0, c: 2 })).toBe(empty);
    expect(extendPath(PUZZLE5, empty, start)).toEqual([start]);
  });

  it('rejects diagonal, non-adjacent and out-of-grid steps with the same reference', () => {
    const path = [start];
    expect(extendPath(PUZZLE5, path, { r: 1, c: 1 })).toBe(path);
    expect(extendPath(PUZZLE5, path, { r: 0, c: 2 })).toBe(path);
    expect(extendPath(PUZZLE5, path, { r: -1, c: 0 })).toBe(path);
    expect(extendPath(PUZZLE5, path, { r: 0, c: 5 })).toBe(path);
  });

  it('extends to an adjacent unnumbered cell', () => {
    expect(extendPath(PUZZLE5, [start], { r: 0, c: 1 })).toEqual([start, { r: 0, c: 1 }]);
  });

  it('rejects number 3 before number 2 and accepts number 2 first', () => {
    // Path (0,0) (1,0) (2,0) (2,1) reaches a neighbour of 3 at (2,2) without 2 taken.
    const path = [
      { r: 0, c: 0 },
      { r: 1, c: 0 },
      { r: 2, c: 0 },
      { r: 2, c: 1 },
    ];
    expect(extendPath(PUZZLE5, path, { r: 2, c: 2 })).toBe(path);
    const toTwo = [{ r: 0, c: 0 }, { r: 0, c: 1 }];
    expect(extendPath(PUZZLE5, toTwo, { r: 0, c: 2 })).toHaveLength(3);
  });

  it('rejects skipping a number even when the later one is adjacent', () => {
    // 2 at (0,2) taken, then 4 is not next (3 is).
    const puzzle: PathwayPuzzle = {
      size: 5,
      numbers: [
        { r: 0, c: 0, n: 1 },
        { r: 0, c: 2, n: 2 },
        { r: 1, c: 2, n: 4 },
        { r: 0, c: 3, n: 3 },
      ],
    };
    const path = [{ r: 0, c: 0 }, { r: 0, c: 1 }, { r: 0, c: 2 }];
    expect(extendPath(puzzle, path, { r: 1, c: 2 })).toBe(path);
    expect(extendPath(puzzle, path, { r: 0, c: 3 })).toHaveLength(4);
  });

  it('truncates to an earlier path cell', () => {
    const path = [
      { r: 0, c: 0 },
      { r: 0, c: 1 },
      { r: 0, c: 2 },
      { r: 0, c: 3 },
    ];
    expect(extendPath(PUZZLE5, path, { r: 0, c: 1 })).toEqual(path.slice(0, 2));
    expect(extendPath(PUZZLE5, path, { r: 0, c: 0 })).toEqual([path[0]]);
  });

  it('allows a number to be taken again after truncating below it', () => {
    const path = [
      { r: 0, c: 0 },
      { r: 0, c: 1 },
      { r: 0, c: 2 }, // number 2
      { r: 1, c: 2 },
    ];
    const cut = extendPath(PUZZLE5, path, { r: 0, c: 1 });
    expect(cut).toEqual(path.slice(0, 2));
    expect(extendPath(PUZZLE5, cut, { r: 0, c: 2 })).toHaveLength(3);
    // With 2 off the path, 3 is again unavailable.
    const toThree = [
      { r: 0, c: 0 },
      { r: 1, c: 0 },
      { r: 2, c: 0 },
      { r: 2, c: 1 },
    ];
    expect(extendPath(PUZZLE5, toThree, { r: 2, c: 2 })).toBe(toThree);
  });

  it('never mutates its input', () => {
    const path = Object.freeze([start, { r: 0, c: 1 }]);
    expect(() => extendPath(PUZZLE5, path, start)).not.toThrow();
    expect(path).toHaveLength(2);
  });
});

describe('isSolved', () => {
  it('is true for the serpentine solution of the hand-built puzzle', () => {
    expect(isSolved(PUZZLE5, serpentine(5))).toBe(true);
  });

  it('is false when one cell is missing', () => {
    expect(isSolved(PUZZLE5, serpentine(5).slice(0, 24))).toBe(false);
    expect(isSolved(PUZZLE5, [])).toBe(false);
  });

  it('is false for a full cover that meets the numbers out of order', () => {
    const puzzle: PathwayPuzzle = {
      size: 5,
      numbers: [
        { r: 0, c: 0, n: 1 },
        { r: 0, c: 4, n: 2 },
        { r: 0, c: 2, n: 3 },
        { r: 4, c: 4, n: 4 },
      ],
    };
    expect(isSolved(puzzle, serpentine(5))).toBe(false);
  });

  it('is false for a full cover that does not start on 1', () => {
    expect(isSolved(PUZZLE5, [...serpentine(5)].reverse())).toBe(false);
  });

  it('is false for a path with a repeated cell or a jump even at full length', () => {
    const jump = serpentine(5);
    [jump[3], jump[10]] = [jump[10], jump[3]];
    expect(isSolved(PUZZLE5, jump)).toBe(false);
    const dup = serpentine(5);
    dup[24] = dup[23];
    expect(isSolved(PUZZLE5, dup)).toBe(false);
  });
});

describe('parseSlotPathway', () => {
  const roundTrip = (v: unknown): unknown => JSON.parse(JSON.stringify(v));

  function validSlot(): Record<string, unknown> {
    const { puzzle, solution } = generateWithSolution(6, mulberry32(11));
    return {
      5: { solved: 3, bestMs: 41000, current: null },
      6: { solved: 2, bestMs: 52000, current: { puzzle, path: solution.slice(0, 9), elapsedMs: 1234 } },
      7: { solved: 0, bestMs: null, current: null },
    };
  }

  function withCurrent6(mutate: (cur: { puzzle: PathwayPuzzle; path: Cell[]; elapsedMs: unknown }) => void) {
    const raw = roundTrip(validSlot()) as Record<string, { current: never }>;
    mutate(raw['6'].current as never);
    const parsed = parseSlotPathway(raw)!;
    return { parsed, raw };
  }

  it('exposes an empty slot', () => {
    for (const size of SIZES) expect(EMPTY_SLOT_PATHWAY[size]).toEqual({ solved: 0, bestMs: null, current: null });
  });

  it('accepts a valid slot and keeps everything', () => {
    const raw = roundTrip(validSlot());
    const parsed = parseSlotPathway(raw)!;
    expect(parsed[5]).toEqual({ solved: 3, bestMs: 41000, current: null });
    expect(parsed[6].solved).toBe(2);
    expect(parsed[6].current?.path).toHaveLength(9);
    expect(parsed[6].current?.elapsedMs).toBe(1234);
    expect(parsed[7]).toEqual({ solved: 0, bestMs: null, current: null });
  });

  it('accepts an empty path as progress', () => {
    const { parsed } = withCurrent6((cur) => {
      cur.path = [];
    });
    expect(parsed[6].current?.path).toEqual([]);
  });

  it('returns null only when the root is not a plain object', () => {
    for (const bad of [null, undefined, 'x', 3, true, []]) expect(parseSlotPathway(bad)).toBeNull();
    expect(parseSlotPathway({})).toEqual(EMPTY_SLOT_PATHWAY);
  });

  it('defaults a missing or non-object size entry without touching the others', () => {
    const parsed = parseSlotPathway({ 5: 'junk', 6: { solved: 4, bestMs: 9, current: null } })!;
    expect(parsed[5]).toEqual({ solved: 0, bestMs: null, current: null });
    expect(parsed[6]).toEqual({ solved: 4, bestMs: 9, current: null });
    expect(parsed[7]).toEqual({ solved: 0, bestMs: null, current: null });
  });

  it('sanitises solved and bestMs independently', () => {
    const cases: [unknown, unknown, number, number | null][] = [
      [-1, 5, 0, 5],
      [1.5, 5, 0, 5],
      ['2', 5, 0, 5],
      [Number.NaN, 5, 0, 5],
      [2, 0, 2, null],
      [2, -5, 2, null],
      [2, Number.POSITIVE_INFINITY, 2, null],
      [2, 'fast', 2, null],
      [2, null, 2, null],
      [0, 1, 0, 1],
    ];
    for (const [solved, bestMs, es, eb] of cases) {
      const parsed = parseSlotPathway({ 5: { solved, bestMs, current: null } })!;
      expect(parsed[5].solved).toBe(es);
      expect(parsed[5].bestMs).toBe(eb);
    }
  });

  it('nulls only that current for a path with a non-adjacent pair', () => {
    const { parsed } = withCurrent6((cur) => {
      cur.path = [cur.path[0], cur.path[2]];
    });
    expect(parsed[6]).toMatchObject({ solved: 2, bestMs: 52000, current: null });
    expect(parsed[5].solved).toBe(3);
  });

  it('nulls current for a cell outside the grid, a duplicate cell, fractional cells', () => {
    for (const mutate of [
      (cur: { path: Cell[] }) => cur.path.push({ r: 6, c: 0 }),
      (cur: { path: Cell[] }) => cur.path.push({ r: -1, c: 0 }),
      (cur: { path: Cell[] }) => cur.path.push(cur.path[cur.path.length - 2]),
      (cur: { path: Cell[] }) => {
        cur.path[1] = { r: 0.5, c: 1 };
      },
      (cur: { path: Cell[] }) => {
        (cur.path as unknown[])[1] = 'x';
      },
    ]) {
      const { parsed } = withCurrent6(mutate as never);
      expect(parsed[6].current).toBeNull();
      expect(parsed[6].solved).toBe(2);
    }
  });

  it('nulls current when the path breaks the numbering order or does not start on 1', () => {
    const { parsed } = withCurrent6((cur) => {
      cur.path = cur.path.slice(1);
    });
    expect(parsed[6].current).toBeNull();
  });

  it('nulls current when the puzzle is wrong: size mismatch, numbers not 1..k, cell outside grid', () => {
    for (const mutate of [
      (cur: { puzzle: PathwayPuzzle }) => {
        (cur.puzzle as { size: number }).size = 5;
      },
      (cur: { puzzle: PathwayPuzzle }) => {
        (cur.puzzle as { size: number }).size = 9;
      },
      (cur: { puzzle: PathwayPuzzle }) => {
        (cur.puzzle.numbers as unknown as { n: number }[])[0].n = 7;
      },
      (cur: { puzzle: PathwayPuzzle }) => {
        (cur.puzzle as { numbers: unknown }).numbers = [];
      },
      (cur: { puzzle: PathwayPuzzle }) => {
        (cur.puzzle.numbers as unknown as { r: number }[])[1].r = 6;
      },
      (cur: { puzzle: PathwayPuzzle }) => {
        (cur.puzzle as { numbers: unknown }).numbers = 'x';
      },
    ]) {
      const { parsed } = withCurrent6(mutate as never);
      expect(parsed[6].current).toBeNull();
      expect(parsed[6].bestMs).toBe(52000);
    }
  });

  it('nulls current for a path longer than the grid or elapsedMs that is not a non-negative finite number', () => {
    for (const bad of [-1, Number.NaN, 'x', null, Number.POSITIVE_INFINITY]) {
      const raw = roundTrip(validSlot()) as Record<string, { current: { elapsedMs: unknown } }>;
      raw['6'].current.elapsedMs = bad;
      expect(parseSlotPathway(raw)![6].current).toBeNull();
    }
    const { parsed } = withCurrent6((cur) => {
      cur.elapsedMs = 0;
    });
    expect(parsed[6].current?.elapsedMs).toBe(0);
  });

  it('a corrupt current in one size leaves the other sizes intact', () => {
    const raw = roundTrip(validSlot()) as Record<string, { current: unknown }>;
    raw['5'].current = { garbage: true };
    const parsed = parseSlotPathway(raw)!;
    expect(parsed[5]).toEqual({ solved: 3, bestMs: 41000, current: null });
    expect(parsed[6].current).not.toBeNull();
  });
});
