import { describe, expect, it, vi } from 'vitest';
import {
  EMPTY_SLOT_2048,
  canMove,
  move,
  newGame,
  parseSlot2048,
  type Board,
  type Direction,
  type State2048,
} from './engine';

const seq = (...values: number[]) => {
  let i = 0;
  return () => {
    const v = values[i];
    i += 1;
    if (v === undefined) throw new Error('rng exhausted');
    return v;
  };
};

const stateOf = (board: Board, over: Partial<State2048> = {}): State2048 => ({
  board,
  score: 0,
  won: false,
  over: false,
  ...over,
});

const emptyRows = (n: number): number[][] => Array.from({ length: n }, () => [0, 0, 0, 0]);
const boardWithRow = (row: number[], at = 0): Board => {
  const rows = emptyRows(4);
  rows[at] = row;
  return rows;
};
/** Spawn goes to the last empty cell as a 2 (rng [0.999, 0]); strip it by comparing the first rows. */
const LAST_CELL_2 = [0.999, 0];

describe('move: merging rules (left)', () => {
  const cases: { row: number[]; out: number[]; gain: number }[] = [
    { row: [2, 2, 2, 2], out: [4, 4, 0, 0], gain: 8 },
    { row: [2, 2, 4, 0], out: [4, 4, 0, 0], gain: 4 },
    { row: [4, 0, 0, 4], out: [8, 0, 0, 0], gain: 8 },
    { row: [0, 0, 2, 2], out: [4, 0, 0, 0], gain: 4 },
    { row: [2, 0, 4, 4], out: [2, 8, 0, 0], gain: 8 },
  ];
  for (const { row, out, gain } of cases) {
    it(`${row.join(',')} -> ${out.join(',')} (+${gain})`, () => {
      const next = move(stateOf(boardWithRow(row)), 'left', seq(...LAST_CELL_2));
      expect(next.board[0]).toEqual(out);
      expect(next.score).toBe(gain);
    });
  }

  it('returns the same reference and does not call rng when nothing changes', () => {
    const rng = vi.fn(() => 0);
    const s = stateOf(boardWithRow([2, 4, 8, 16]));
    expect(move(s, 'left', rng)).toBe(s);
    expect(rng).not.toHaveBeenCalled();
  });

  it('keeps the input state unchanged', () => {
    const s = stateOf(boardWithRow([2, 2, 0, 0]));
    const before = JSON.stringify(s);
    move(s, 'left', seq(...LAST_CELL_2));
    expect(JSON.stringify(s)).toBe(before);
  });
});

describe('move: direction symmetry', () => {
  const rowCase = [2, 2, 4, 0];
  it('right mirrors left', () => {
    const next = move(stateOf(boardWithRow([0, 4, 2, 2])), 'right', seq(...LAST_CELL_2));
    expect(next.board[0]).toEqual([0, 0, 4, 4]);
    expect(next.score).toBe(4);
  });
  it('up works on columns', () => {
    const rows = emptyRows(4);
    rowCase.forEach((v, r) => {
      rows[r][1] = v;
    });
    const next = move(stateOf(rows), 'up', seq(...LAST_CELL_2));
    expect([0, 1, 2, 3].map((r) => next.board[r][1])).toEqual([4, 4, 0, 0]);
    expect(next.score).toBe(4);
  });
  it('down works on columns', () => {
    const rows = emptyRows(4);
    [0, 4, 2, 2].forEach((v, r) => {
      rows[r][2] = v;
    });
    const next = move(stateOf(rows), 'down', seq(...LAST_CELL_2));
    expect([0, 1, 2, 3].map((r) => next.board[r][2])).toEqual([0, 0, 4, 4]);
    expect(next.score).toBe(4);
  });
});

describe('spawn', () => {
  it('rng [0, 0.95] puts a 4 in the first empty cell', () => {
    // Row 0 is [2,2,0,0] -> after left [4,0,0,0]; first empty cell in row-major order is (0,1).
    const next = move(stateOf(boardWithRow([2, 2, 0, 0])), 'left', seq(0, 0.95));
    expect(next.board[0]).toEqual([4, 4, 0, 0]);
  });
  it('rng [0.999, 0] puts a 2 in the last empty cell', () => {
    const next = move(stateOf(boardWithRow([2, 2, 0, 0])), 'left', seq(0.999, 0));
    expect(next.board[3]).toEqual([0, 0, 0, 2]);
  });
  it('0.9 exactly spawns a 4 and just below spawns a 2', () => {
    const a = move(stateOf(boardWithRow([2, 2, 0, 0])), 'left', seq(0, 0.9));
    const b = move(stateOf(boardWithRow([2, 2, 0, 0])), 'left', seq(0, 0.8999));
    expect(a.board[0][1]).toBe(4);
    expect(b.board[0][1]).toBe(2);
  });
  it('consumes exactly two rng values per effective move', () => {
    const rng = vi.fn(() => 0);
    move(stateOf(boardWithRow([2, 2, 0, 0])), 'left', rng);
    expect(rng).toHaveBeenCalledTimes(2);
  });
});

describe('newGame', () => {
  it('has exactly two tiles, each 2 or 4, score 0, not won, not over', () => {
    const g = newGame(seq(0, 0, 0.5, 0.95));
    const tiles = g.board.flat().filter((v) => v !== 0);
    expect(tiles).toHaveLength(2);
    expect(tiles.every((v) => v === 2 || v === 4)).toBe(true);
    expect(g.score).toBe(0);
    expect(g.won).toBe(false);
    expect(g.over).toBe(false);
    expect(g.board).toHaveLength(4);
    expect(g.board.every((r) => r.length === 4)).toBe(true);
  });
  it('works with Math.random', () => {
    for (let i = 0; i < 20; i += 1) {
      expect(newGame(Math.random).board.flat().filter((v) => v !== 0)).toHaveLength(2);
    }
  });
});

describe('canMove', () => {
  const full: Board = [
    [2, 4, 2, 4],
    [4, 2, 4, 2],
    [2, 4, 2, 4],
    [4, 2, 4, 2],
  ];
  it('is false on a full board with no equal neighbours', () => {
    expect(canMove(full)).toBe(false);
  });
  it('is true with one equal horizontal pair', () => {
    const b = full.map((r) => [...r]);
    b[1][1] = 4;
    expect(canMove(b)).toBe(true);
  });
  it('is true with one equal vertical pair', () => {
    const b = full.map((r) => [...r]);
    b[2][0] = 4;
    expect(canMove(b)).toBe(true);
  });
  it('is true with an empty cell', () => {
    const b = full.map((r) => [...r]);
    b[3][3] = 0;
    expect(canMove(b)).toBe(true);
  });
});

describe('won and over', () => {
  it('merging 1024 + 1024 sets won and stays not over while moves remain', () => {
    const next = move(stateOf(boardWithRow([1024, 1024, 0, 0])), 'left', seq(...LAST_CELL_2));
    expect(next.board[0][0]).toBe(2048);
    expect(next.won).toBe(true);
    expect(next.over).toBe(false);
    expect(next.score).toBe(2048);
  });
  it('won stays true afterwards', () => {
    const s = stateOf(boardWithRow([2048, 0, 0, 2]), { won: true });
    const next = move(s, 'left', seq(...LAST_CELL_2));
    expect(next.won).toBe(true);
  });
  it('over becomes true when the move leaves a full board without moves', () => {
    const before: Board = [
      [2, 4, 2, 4],
      [4, 2, 4, 2],
      [2, 4, 2, 4],
      [0, 4, 2, 8],
    ];
    const next = move(stateOf(before), 'left', seq(0.999, 0));
    // [0,4,2,8] -> [4,2,8,0]; spawn 2 in the last empty cell -> full board with no pairs.
    expect(next.board[3]).toEqual([4, 2, 8, 2]);
    expect(next.over).toBe(true);
  });
});

describe('Direction type', () => {
  it('covers all four directions without throwing', () => {
    const dirs: Direction[] = ['up', 'down', 'left', 'right'];
    for (const d of dirs) {
      const next = move(stateOf(boardWithRow([2, 0, 0, 0], 1)), d, seq(0, 0));
      expect(next.board.flat().filter((v) => v !== 0).length).toBeGreaterThanOrEqual(1);
    }
  });
});

describe('parseSlot2048', () => {
  const validBoard = [
    [2, 0, 0, 0],
    [0, 4, 0, 0],
    [0, 0, 8, 0],
    [0, 0, 0, 2048],
  ];
  const validState = { board: validBoard, score: 12, won: true, over: false };

  it('exports the empty slot', () => {
    expect(EMPTY_SLOT_2048).toEqual({ best: 0, current: null });
  });
  it('accepts { best, current: null } and a full valid slot', () => {
    expect(parseSlot2048({ best: 12, current: null })).toEqual({ best: 12, current: null });
    expect(parseSlot2048({ best: 12, current: validState })).toEqual({ best: 12, current: validState });
  });
  it('rejects non-objects', () => {
    for (const bad of [null, undefined, 3, 'x', [], true]) expect(parseSlot2048(bad)).toBeNull();
  });
  it('rejects a bad best', () => {
    for (const best of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '5', null, undefined]) {
      expect(parseSlot2048({ best, current: null })).toBeNull();
    }
  });
  it('rejects a bad best even when current is valid', () => {
    expect(parseSlot2048({ best: -1, current: validState })).toBeNull();
    expect(parseSlot2048({ current: validState })).toBeNull();
  });
  it('keeps a valid best and drops only a missing or malformed current', () => {
    const bad = (cur: unknown) => expect(parseSlot2048({ best: 640, current: cur })).toEqual({ best: 640, current: null });
    expect(parseSlot2048({ best: 640 })).toEqual({ best: 640, current: null });
    bad(undefined);
    bad(null);
    bad([]);
    bad('x');
    bad(5);
    bad({ ...validState, board: validBoard.slice(0, 3) });
    bad({ ...validState, board: validBoard.map((r) => r.slice(0, 3)) });
    bad({ ...validState, board: [...validBoard.slice(0, 3), [0, 0, 0]] });
    bad({ ...validState, board: 'x' });
    bad({ ...validState, score: -4 });
    bad({ ...validState, score: Number.NaN });
    bad({ ...validState, score: 1.5 });
    bad({ ...validState, won: 'yes' });
    bad({ ...validState, over: 0 });
  });
  it('rejects tiles that are not 0 or a power of two >= 2', () => {
    for (const tile of [1, 3, 6, 12, -2, Number.NaN, 2.5, '2', null, Number.POSITIVE_INFINITY]) {
      const board = validBoard.map((r) => [...r]);
      board[1][1] = tile as number;
      expect(parseSlot2048({ best: 7, current: { ...validState, board } })).toEqual({ best: 7, current: null });
    }
  });
});
