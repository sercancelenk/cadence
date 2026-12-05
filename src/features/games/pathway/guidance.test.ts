import { describe, expect, it } from 'vitest';
import type { PathwayPuzzle } from './engine';
import { DEAD_END_MESSAGE, cellsLeft, deadEndMessage, explainRejection, isBoxedIn, nextNumber, progressLine } from './guidance';

/** A 5x5 puzzle with three checkpoints: 1 at (0,0), 2 at (0,2), 3 at (2,2). */
const puzzle: PathwayPuzzle = {
  size: 5,
  numbers: [
    { r: 0, c: 0, n: 1 },
    { r: 0, c: 2, n: 2 },
    { r: 2, c: 2, n: 3 },
  ],
};
const c = (r: number, col: number) => ({ r, c: col });

describe('nextNumber and cellsLeft', () => {
  it('starts on 1 with every cell empty', () => {
    expect(nextNumber(puzzle, [])).toBe(1);
    expect(cellsLeft(puzzle, [])).toBe(25);
  });

  it('asks for the number after the highest one reached', () => {
    expect(nextNumber(puzzle, [c(0, 0)])).toBe(2);
    expect(nextNumber(puzzle, [c(0, 0), c(0, 1), c(0, 2)])).toBe(3);
    expect(cellsLeft(puzzle, [c(0, 0), c(0, 1), c(0, 2)])).toBe(22);
  });

  it('is null once the highest number is on the path', () => {
    const path = [c(0, 0), c(0, 1), c(0, 2), c(1, 2), c(2, 2)];
    expect(nextNumber(puzzle, path)).toBeNull();
  });
});

describe('progressLine', () => {
  it('names the next number and the empty cells', () => {
    expect(progressLine(puzzle, [])).toBe('Next: 1 · 25 cells left');
    expect(progressLine(puzzle, [c(0, 0), c(0, 1)])).toBe('Next: 2 · 23 cells left');
  });

  it('says so when every number is reached but cells remain', () => {
    const path = [c(0, 0), c(0, 1), c(0, 2), c(1, 2), c(2, 2)];
    expect(progressLine(puzzle, path)).toBe('All numbers reached · 20 cells left');
  });

  it('uses the singular for one cell', () => {
    // A 5x5 path of 24 cells: only the count matters here, not the route.
    const path = Array.from({ length: 24 }, (_, i) => c(Math.floor(i / 5), i % 5));
    expect(progressLine({ size: 5, numbers: [{ r: 0, c: 0, n: 1 }] }, path)).toBe('All numbers reached · 1 cell left');
  });
});

describe('explainRejection', () => {
  it('asks to start on 1 when the path is empty', () => {
    expect(explainRejection(puzzle, [], c(0, 2))).toBe('Start on the number 1');
    expect(explainRejection(puzzle, [], c(3, 3))).toBe('Start on the number 1');
  });

  it('says to reach the missing number first when a later one is stepped on early', () => {
    expect(explainRejection(puzzle, [c(0, 0), c(1, 0)], c(2, 2))).toBe('Reach 2 before 3');
    // Adjacent to the head and numbered out of order: the order is what matters.
    expect(explainRejection(puzzle, [c(0, 0), c(0, 1), c(1, 1), c(2, 1)], c(2, 2))).toBe('Reach 2 before 3');
  });

  it('says the cell must touch the end of the path', () => {
    expect(explainRejection(puzzle, [c(0, 0)], c(3, 3))).toBe('Pick a cell next to the end of your path');
  });

  it('explains a diagonal step', () => {
    expect(explainRejection(puzzle, [c(0, 0)], c(1, 1))).toBe('Cells connect side to side, not diagonally');
  });

  it('says a cell is already on the path (keyboard steps into older cells)', () => {
    expect(explainRejection(puzzle, [c(0, 0), c(0, 1), c(1, 1)], c(0, 1), { into: 'older' })).toBe('That cell is already on your path');
  });

  it('names the board edge for a step off the grid', () => {
    expect(explainRejection(puzzle, [c(0, 0)], c(-1, 0))).toBe('That is the edge of the board');
  });

  it('returns null for a legal step and for the head itself', () => {
    expect(explainRejection(puzzle, [c(0, 0)], c(0, 1))).toBeNull();
    expect(explainRejection(puzzle, [c(0, 0)], c(0, 0))).toBeNull();
  });

  it('stays quiet about unreachable cells while dragging, but not about number order', () => {
    expect(explainRejection(puzzle, [c(0, 0)], c(3, 3), { drag: true })).toBeNull();
    expect(explainRejection(puzzle, [c(0, 0)], c(2, 2), { drag: true })).toBe('Reach 2 before 3');
  });
});

describe('deadEndMessage', () => {
  it('is null while a number is still ahead', () => {
    expect(deadEndMessage(puzzle, [c(0, 0), c(0, 1), c(0, 2)])).toBeNull();
  });

  it('reminds that cells are still empty once the highest number is reached', () => {
    const path = [c(0, 0), c(0, 1), c(0, 2), c(1, 2), c(2, 2)];
    expect(deadEndMessage(puzzle, path)).toBe(DEAD_END_MESSAGE);
    expect(DEAD_END_MESSAGE).toBe('Every number is reached, but cells are still empty — the path must cover every cell');
  });

  it('reads the same on every further step, so the live region does not repeat it per move', () => {
    const a = deadEndMessage(puzzle, [c(0, 0), c(0, 1), c(0, 2), c(1, 2), c(2, 2)]);
    const b = deadEndMessage(puzzle, [c(0, 0), c(0, 1), c(0, 2), c(1, 2), c(2, 2), c(2, 3)]);
    const last = Array.from({ length: 24 }, (_, i) => c(Math.floor(i / 5), i % 5));
    expect(b).toBe(a);
    expect(deadEndMessage({ size: 5, numbers: [{ r: 0, c: 0, n: 1 }] }, last)).toBe(a);
  });

  it('is null for a complete path', () => {
    const path = Array.from({ length: 25 }, (_, i) => c(Math.floor(i / 5), i % 5));
    expect(deadEndMessage({ size: 5, numbers: [{ r: 0, c: 0, n: 1 }] }, path)).toBeNull();
  });
});

describe('isBoxedIn', () => {
  it('is false with a free neighbour and for an empty path', () => {
    expect(isBoxedIn(puzzle, [])).toBe(false);
    expect(isBoxedIn(puzzle, [c(0, 0)])).toBe(false);
  });

  it('is true when every neighbour is the path or a number out of order', () => {
    // Head at (1,0)... walled in by the path and by the border: (0,0) 1, (0,1), (1,1), (2,1), (2,0), (1,0).
    const path = [c(0, 0), c(0, 1), c(1, 1), c(2, 1), c(2, 0), c(1, 0)];
    // Neighbours of (1,0): (0,0) path, (2,0) path, (1,1) path, off-grid left.
    expect(isBoxedIn(puzzle, path)).toBe(true);
  });

  it('is false for a path that covers every cell', () => {
    // Serpentine over a 5x5 board with only the 1: every neighbour of the end is on the path.
    const full = Array.from({ length: 25 }, (_, i) => {
      const r = Math.floor(i / 5);
      return c(r, r % 2 === 0 ? i % 5 : 4 - (i % 5));
    });
    expect(isBoxedIn({ size: 5, numbers: [{ r: 0, c: 0, n: 1 }] }, full)).toBe(false);
  });
});
