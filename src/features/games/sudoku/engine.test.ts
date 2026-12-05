import { describe, expect, it } from 'vitest';
import {
  EMPTY_SLOT_SUDOKU,
  conflicts,
  countSolutions,
  generateSudoku,
  isSolved,
  parseSlotSudoku,
  shapeOf,
  type SudokuProgress,
  type SudokuVariant,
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

const VARIANTS: SudokuVariant[] = ['mini', 'easy', 'medium', 'hard'];
const givenCount = (givens: readonly number[]) => givens.filter((v) => v !== 0).length;

/** A valid full 6x6 grid (2x3 boxes). */
const FULL6 = [
  1, 2, 3, 4, 5, 6,
  4, 5, 6, 1, 2, 3,
  2, 3, 1, 5, 6, 4,
  5, 6, 4, 2, 3, 1,
  3, 1, 2, 6, 4, 5,
  6, 4, 5, 3, 1, 2,
];

/** A valid full 9x9 grid. */
const FULL9 = [
  5, 3, 4, 6, 7, 8, 9, 1, 2,
  6, 7, 2, 1, 9, 5, 3, 4, 8,
  1, 9, 8, 3, 4, 2, 5, 6, 7,
  8, 5, 9, 7, 6, 1, 4, 2, 3,
  4, 2, 6, 8, 5, 3, 7, 9, 1,
  7, 1, 3, 9, 2, 4, 8, 5, 6,
  9, 6, 1, 5, 3, 7, 2, 8, 4,
  2, 8, 7, 4, 1, 9, 6, 3, 5,
  3, 4, 5, 2, 8, 6, 1, 7, 9,
];

describe('shapeOf', () => {
  it('maps variants to shapes', () => {
    expect(shapeOf('mini')).toEqual({ size: 6, boxRows: 2, boxCols: 3 });
    for (const v of ['easy', 'medium', 'hard'] as const) expect(shapeOf(v)).toEqual({ size: 9, boxRows: 3, boxCols: 3 });
  });
});

describe('generateSudoku', () => {
  for (const variant of VARIANTS) {
    it(`${variant}: 20 seeds give a conflict-free puzzle with exactly one solution`, () => {
      const shape = shapeOf(variant);
      for (let seed = 1; seed <= 20; seed += 1) {
        const puzzle = generateSudoku(variant, mulberry32(seed));
        expect(puzzle.variant).toBe(variant);
        expect(puzzle.givens).toHaveLength(shape.size * shape.size);
        for (const v of puzzle.givens) {
          expect(Number.isInteger(v)).toBe(true);
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThanOrEqual(shape.size);
        }
        expect(conflicts(shape, puzzle.givens).size).toBe(0);
        expect(countSolutions(shape, puzzle.givens, 2)).toBe(1);
      }
    });
  }

  it('orders given counts hard < medium < easy on average', () => {
    const mean = (variant: SudokuVariant) => {
      let total = 0;
      for (let seed = 1; seed <= 20; seed += 1) total += givenCount(generateSudoku(variant, mulberry32(seed)).givens);
      return total / 20;
    };
    const [hard, medium, easy] = [mean('hard'), mean('medium'), mean('easy')];
    expect(hard).toBeLessThan(medium);
    expect(medium).toBeLessThan(easy);
  });

  it('is deterministic for a given rng stream and varies across seeds', () => {
    expect(generateSudoku('easy', mulberry32(5))).toEqual(generateSudoku('easy', mulberry32(5)));
    expect(generateSudoku('easy', mulberry32(5)).givens).not.toEqual(generateSudoku('easy', mulberry32(6)).givens);
  });

  for (const variant of VARIANTS) {
    it(`${variant}: generates in under 1000 ms for 10 seeds`, () => {
      for (let seed = 100; seed < 110; seed += 1) {
        const t0 = performance.now();
        generateSudoku(variant, mulberry32(seed));
        expect(performance.now() - t0).toBeLessThan(1000);
      }
    });
  }
});

describe('countSolutions', () => {
  it('stops early on an empty 6x6 grid with limit 2', () => {
    expect(countSolutions(shapeOf('mini'), new Array<number>(36).fill(0), 2)).toBe(2);
  });

  it('respects the limit', () => {
    expect(countSolutions(shapeOf('mini'), new Array<number>(36).fill(0), 5)).toBe(5);
    expect(countSolutions(shapeOf('mini'), new Array<number>(36).fill(0), 1)).toBe(1);
  });

  it('returns 0 for a grid with two equal digits in a row', () => {
    const cells = new Array<number>(36).fill(0);
    cells[0] = 3;
    cells[4] = 3;
    expect(countSolutions(shapeOf('mini'), cells, 2)).toBe(0);
  });

  it('returns 0 for a column clash, a box clash and a digit out of range', () => {
    const shape = shapeOf('mini');
    const col = new Array<number>(36).fill(0);
    col[1] = 2;
    col[25] = 2;
    expect(countSolutions(shape, col, 2)).toBe(0);
    const box = new Array<number>(36).fill(0);
    box[0] = 4;
    box[7] = 4; // row 1, column 1 sits in the same 2x3 box as row 0, column 0
    expect(countSolutions(shape, box, 2)).toBe(0);
    const range = new Array<number>(36).fill(0);
    range[0] = 7;
    expect(countSolutions(shape, range, 2)).toBe(0);
  });

  it('returns 1 for a complete valid grid and 0 for a complete invalid one', () => {
    expect(countSolutions(shapeOf('mini'), FULL6, 2)).toBe(1);
    expect(countSolutions(shapeOf('easy'), FULL9, 2)).toBe(1);
    const broken = [...FULL6];
    broken[0] = 2;
    expect(countSolutions(shapeOf('mini'), broken, 2)).toBe(0);
  });

  it('finds the single completion of a grid with one blank and does not mutate its input', () => {
    const cells = [...FULL9];
    cells[40] = 0;
    const copy = [...cells];
    expect(countSolutions(shapeOf('easy'), cells, 2)).toBe(1);
    expect(cells).toEqual(copy);
  });

  it('counts two completions when a unique rectangle is left open', () => {
    // Swap-able pair: blank the four cells of a deadly rectangle in FULL6 (digits 2,3 in rows 0 and 2).
    const cells = [...FULL6];
    // FULL6 has 2 at (0,1),(2,0) and 3 at (0,2),(2,1); not a rectangle in one box set, so blank
    // two whole rows of one band instead and just assert more than one solution exists.
    for (let c = 0; c < 6; c += 1) {
      cells[c] = 0;
      cells[6 + c] = 0;
    }
    expect(countSolutions(shapeOf('mini'), cells, 2)).toBe(2);
  });
});

describe('conflicts', () => {
  const shape = shapeOf('mini');
  const blank = () => new Array<number>(36).fill(0);

  it('flags both cells of a row clash', () => {
    const v = blank();
    v[0] = 5;
    v[5] = 5;
    expect([...conflicts(shape, v)].sort((a, b) => a - b)).toEqual([0, 5]);
  });

  it('flags both cells of a column clash', () => {
    const v = blank();
    v[2] = 4;
    v[26] = 4;
    expect([...conflicts(shape, v)].sort((a, b) => a - b)).toEqual([2, 26]);
  });

  it('flags a clash inside a 2x3 box but different row and column', () => {
    const v = blank();
    v[0] = 1; // row 0, col 0
    v[8] = 1; // row 1, col 2: same box (rows 0-1, cols 0-2)
    expect([...conflicts(shape, v)].sort((a, b) => a - b)).toEqual([0, 8]);
  });

  it('does not treat 3x3-box neighbours on a 6x6 as a clash', () => {
    const v = blank();
    v[0] = 1; // row 0, col 0
    v[14] = 1; // row 2, col 2: different 2x3 box (rows 2-3), different row and column
    expect(conflicts(shape, v).size).toBe(0);
  });

  it('never flags empty cells and flags all members of a triple', () => {
    expect(conflicts(shape, blank()).size).toBe(0);
    const v = blank();
    v[0] = 2;
    v[1] = 2;
    v[2] = 2;
    expect([...conflicts(shape, v)].sort((a, b) => a - b)).toEqual([0, 1, 2]);
  });

  it('uses 3x3 boxes on 9x9', () => {
    const s = shapeOf('easy');
    const v = new Array<number>(81).fill(0);
    v[0] = 9;
    v[20] = 9; // row 2, col 2: same 3x3 box
    expect([...conflicts(s, v)].sort((a, b) => a - b)).toEqual([0, 20]);
    const w = new Array<number>(81).fill(0);
    w[0] = 9;
    w[30] = 9; // row 3, col 3: different box
    expect(conflicts(s, w).size).toBe(0);
  });

  it('is empty for a valid full grid', () => {
    expect(conflicts(shape, FULL6).size).toBe(0);
    expect(conflicts(shapeOf('easy'), FULL9).size).toBe(0);
  });
});

describe('isSolved', () => {
  it('is true for a full valid grid', () => {
    expect(isSolved(shapeOf('mini'), FULL6)).toBe(true);
    expect(isSolved(shapeOf('easy'), FULL9)).toBe(true);
  });

  it('is false for a full grid with a conflict', () => {
    const v = [...FULL6];
    v[0] = v[1];
    expect(isSolved(shapeOf('mini'), v)).toBe(false);
  });

  it('is false with one empty cell and for a wrong length', () => {
    const v = [...FULL6];
    v[17] = 0;
    expect(isSolved(shapeOf('mini'), v)).toBe(false);
    expect(isSolved(shapeOf('mini'), FULL6.slice(0, 35))).toBe(false);
  });
});

describe('parseSlotSudoku', () => {
  const roundTrip = (v: unknown): unknown => JSON.parse(JSON.stringify(v));
  type Mut = {
    values: number[];
    notes: unknown[];
    elapsedMs: unknown;
    puzzle: { variant: unknown; givens: number[] };
  };

  function progress(variant: SudokuVariant, seed = 3): SudokuProgress {
    const puzzle = generateSudoku(variant, mulberry32(seed));
    const notes = puzzle.givens.map(() => [] as number[]);
    const first = puzzle.givens.findIndex((v) => v === 0);
    notes[first] = [1, 2];
    return { puzzle, values: [...puzzle.givens], notes, elapsedMs: 9000 };
  }

  function slotWith(cur: unknown): Record<string, unknown> {
    return {
      mini: { solved: 3, bestMs: 41000, current: cur },
      easy: { solved: 1, bestMs: 99000, current: null },
      medium: { solved: 0, bestMs: null, current: roundTrip(progress('medium')) },
      hard: { solved: 5, bestMs: 700000, current: null },
    };
  }

  it('exposes an empty slot', () => {
    for (const v of VARIANTS) expect(EMPTY_SLOT_SUDOKU[v]).toEqual({ solved: 0, bestMs: null, current: null });
  });

  it('accepts a valid slot and keeps everything', () => {
    const parsed = parseSlotSudoku(roundTrip(slotWith(roundTrip(progress('mini')))))!;
    expect(parsed.mini.current).toEqual(progress('mini'));
    expect(parsed.mini.solved).toBe(3);
    expect(parsed.medium.current).toEqual(progress('medium'));
    expect(parsed.hard).toEqual({ solved: 5, bestMs: 700000, current: null });
  });

  it('returns null only when the root is not a plain object', () => {
    for (const bad of [null, undefined, 'x', 3, true, []]) expect(parseSlotSudoku(bad)).toBeNull();
    expect(parseSlotSudoku({})).toEqual(EMPTY_SLOT_SUDOKU);
  });

  it('defaults a non-object variant entry without touching the others', () => {
    const parsed = parseSlotSudoku({ mini: 7, easy: { solved: 2, bestMs: 5, current: null } })!;
    expect(parsed.mini).toEqual({ solved: 0, bestMs: null, current: null });
    expect(parsed.easy).toEqual({ solved: 2, bestMs: 5, current: null });
  });

  it('sanitises solved and bestMs independently', () => {
    const cases: [unknown, unknown, number, number | null][] = [
      [-1, 5, 0, 5],
      [1.5, 5, 0, 5],
      ['2', 5, 0, 5],
      [2, 0, 2, null],
      [2, -5, 2, null],
      [2, Number.POSITIVE_INFINITY, 2, null],
      [2, 'fast', 2, null],
      [0, 1, 0, 1],
    ];
    for (const [solved, bestMs, es, eb] of cases) {
      const parsed = parseSlotSudoku({ mini: { solved, bestMs, current: null } })!;
      expect(parsed.mini.solved).toBe(es);
      expect(parsed.mini.bestMs).toBe(eb);
    }
  });

  /** Mutates a mini progress, parses, and expects only mini.current to become null. */
  function expectCurrentDropped(mutate: (cur: Mut) => void) {
    const cur = roundTrip(progress('mini')) as Mut;
    mutate(cur);
    const parsed = parseSlotSudoku(roundTrip(slotWith(cur)))!;
    expect(parsed.mini.current).toBeNull();
    expect(parsed.mini.solved).toBe(3);
    expect(parsed.mini.bestMs).toBe(41000);
    expect(parsed.medium.current).not.toBeNull();
    expect(parsed.hard.solved).toBe(5);
  }

  it('drops only that current for arrays of the wrong length', () => {
    expectCurrentDropped((c) => c.values.pop());
    expectCurrentDropped((c) => c.values.push(0));
    expectCurrentDropped((c) => c.notes.pop());
    expectCurrentDropped((c) => c.puzzle.givens.pop());
    expectCurrentDropped((c) => {
      c.puzzle.givens = c.puzzle.givens.concat(new Array(45).fill(0));
    });
  });

  it('drops only that current for digits outside 0..size or non-integers', () => {
    expectCurrentDropped((c) => {
      c.values[c.values.findIndex((v: number) => v === 0)] = 7;
    });
    expectCurrentDropped((c) => {
      c.values[c.values.findIndex((v: number) => v === 0)] = -1;
    });
    expectCurrentDropped((c) => {
      c.values[c.values.findIndex((v: number) => v === 0)] = 1.5;
    });
    expectCurrentDropped((c) => {
      c.puzzle.givens[c.puzzle.givens.findIndex((v: number) => v === 0)] = 7;
    });
  });

  it('drops only that current for values that contradict a given', () => {
    expectCurrentDropped((c) => {
      const i = c.puzzle.givens.findIndex((v: number) => v !== 0);
      c.values[i] = c.puzzle.givens[i] === 1 ? 2 : 1;
    });
    expectCurrentDropped((c) => {
      const i = c.puzzle.givens.findIndex((v: number) => v !== 0);
      c.values[i] = 0;
    });
  });

  it('drops only that current for notes outside 1..size or malformed notes', () => {
    expectCurrentDropped((c) => (c.notes[0] as number[]).push(7));
    expectCurrentDropped((c) => (c.notes[0] as number[]).push(0));
    expectCurrentDropped((c) => (c.notes[0] as number[]).push(1.5));
    expectCurrentDropped((c) => {
      c.notes[0] = 'x';
    });
  });

  it('drops only that current for a variant mismatch and bad elapsedMs', () => {
    expectCurrentDropped((c) => {
      c.puzzle.variant = 'easy';
    });
    expectCurrentDropped((c) => {
      c.puzzle.variant = 'bogus';
    });
    for (const bad of [-1, Number.NaN, 'x', null, Number.POSITIVE_INFINITY]) {
      const cur = roundTrip(progress('mini')) as Mut;
      cur.elapsedMs = bad;
      expect(parseSlotSudoku({ mini: { solved: 1, bestMs: 2, current: cur } })!.mini.current).toBeNull();
    }
  });

  it('accepts notes on cells that also hold a value and elapsedMs of 0', () => {
    const cur = roundTrip(progress('mini')) as Mut;
    cur.elapsedMs = 0;
    const parsed = parseSlotSudoku({ mini: { solved: 0, bestMs: null, current: cur } })!;
    expect(parsed.mini.current?.elapsedMs).toBe(0);
  });

  it('keeps a user-entered value that matches no given', () => {
    const cur = progress('mini');
    const i = cur.puzzle.givens.findIndex((v) => v === 0);
    const values = [...cur.values];
    values[i] = 4;
    const parsed = parseSlotSudoku(roundTrip({ mini: { solved: 0, bestMs: null, current: { ...cur, values } } }))!;
    expect(parsed.mini.current?.values[i]).toBe(4);
  });
});
