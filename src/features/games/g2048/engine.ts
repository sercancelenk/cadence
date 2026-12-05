/**
 * 2048 rules as pure functions: no React, no DOM, randomness injected. Boards are never mutated;
 * `move` returns the same state reference when a move changes nothing.
 */

/** Values in [0, 1). Production passes Math.random; tests pass a scripted sequence. */
export type Rng = () => number;
export type Direction = 'up' | 'down' | 'left' | 'right';
/** 4 rows x 4 cols, 0 = empty. */
export type Board = readonly (readonly number[])[];
export type State2048 = { board: Board; score: number; won: boolean; over: boolean };
export type Slot2048 = { best: number; current: State2048 | null };

export const EMPTY_SLOT_2048: Slot2048 = { best: 0, current: null };

const SIZE = 4;
const WIN_TILE = 2048;

/** Slides one line toward index 0, merging equal neighbours once. */
function slideLine(line: readonly number[]): { line: number[]; gain: number } {
  const tiles = line.filter((v) => v !== 0);
  const out: number[] = [];
  let gain = 0;
  for (let i = 0; i < tiles.length; i += 1) {
    if (i + 1 < tiles.length && tiles[i] === tiles[i + 1]) {
      const merged = tiles[i] * 2;
      out.push(merged);
      gain += merged;
      i += 1;
    } else {
      out.push(tiles[i]);
    }
  }
  while (out.length < SIZE) out.push(0);
  return { line: out, gain };
}

/** The four cells of line `i` in the order tiles travel toward the wall for `dir`. */
function lineCoords(dir: Direction, i: number): [number, number][] {
  const idx = [0, 1, 2, 3];
  switch (dir) {
    case 'left':
      return idx.map((j) => [i, j]);
    case 'right':
      return idx.map((j) => [i, SIZE - 1 - j]);
    case 'up':
      return idx.map((j) => [j, i]);
    case 'down':
      return idx.map((j) => [SIZE - 1 - j, i]);
  }
}

function spawn(board: number[][], rng: Rng): void {
  const empty: [number, number][] = [];
  for (let r = 0; r < SIZE; r += 1) {
    for (let c = 0; c < SIZE; c += 1) {
      if (board[r][c] === 0) empty.push([r, c]);
    }
  }
  if (empty.length === 0) return;
  const [r, c] = empty[Math.floor(rng() * empty.length)];
  board[r][c] = rng() < 0.9 ? 2 : 4;
}

export function canMove(board: Board): boolean {
  for (let r = 0; r < SIZE; r += 1) {
    for (let c = 0; c < SIZE; c += 1) {
      const v = board[r][c];
      if (v === 0) return true;
      if (c + 1 < SIZE && board[r][c + 1] === v) return true;
      if (r + 1 < SIZE && board[r + 1][c] === v) return true;
    }
  }
  return false;
}

export function newGame(rng: Rng): State2048 {
  const board: number[][] = Array.from({ length: SIZE }, () => new Array<number>(SIZE).fill(0));
  spawn(board, rng);
  spawn(board, rng);
  return { board, score: 0, won: false, over: !canMove(board) };
}

/** Returns the SAME reference when the move changes nothing (no spawn, no score). */
export function move(state: State2048, dir: Direction, rng: Rng): State2048 {
  const next: number[][] = state.board.map((row) => [...row]);
  let gained = 0;
  let changed = false;
  for (let i = 0; i < SIZE; i += 1) {
    const coords = lineCoords(dir, i);
    const before = coords.map(([r, c]) => state.board[r][c]);
    const { line, gain } = slideLine(before);
    gained += gain;
    coords.forEach(([r, c], j) => {
      if (next[r][c] !== line[j]) changed = true;
      next[r][c] = line[j];
    });
  }
  if (!changed) return state;
  spawn(next, rng);
  const won = state.won || next.some((row) => row.some((v) => v >= WIN_TILE));
  return { board: next, score: state.score + gained, won, over: !canMove(next) };
}

function isCount(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0;
}

function isTile(v: unknown): v is number {
  if (v === 0) return true;
  return typeof v === 'number' && Number.isInteger(v) && v >= 2 && (v & (v - 1)) === 0 && v <= 2 ** 30;
}

function parseState2048(raw: unknown): State2048 | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (!isCount(o.score) || typeof o.won !== 'boolean' || typeof o.over !== 'boolean') return null;
  if (!Array.isArray(o.board) || o.board.length !== SIZE) return null;
  const board: number[][] = [];
  for (const row of o.board as unknown[]) {
    if (!Array.isArray(row) || row.length !== SIZE) return null;
    const cells: number[] = [];
    for (const v of row as unknown[]) {
      if (!isTile(v)) return null;
      cells.push(v);
    }
    board.push(cells);
  }
  return { board, score: o.score, won: o.won, over: o.over };
}

/**
 * `null` only when the root is not a plain object or `best` is invalid. A missing or corrupt
 * `current` drops just the game in progress (`current: null`) so a valid best score survives.
 */
export function parseSlot2048(raw: unknown): Slot2048 | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (!isCount(o.best)) return null;
  return { best: o.best, current: parseState2048(o.current) };
}
