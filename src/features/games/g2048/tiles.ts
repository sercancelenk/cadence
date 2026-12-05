/**
 * Tile identity for the 2048 board. The engine only knows values per cell; to animate a slide the UI
 * needs to know WHICH tile went where. This module mirrors the engine's slide-and-merge rule on tiles
 * that carry an id, then checks the result against the board the engine returned. If the two ever
 * disagree the board is rebuilt from the engine's answer (no animation), so the engine stays the
 * single source of truth.
 */
import type { Board, Direction } from './engine';

export type Tile = {
  id: number;
  value: number;
  row: number;
  col: number;
  /** Formed by a merge in the move that produced this snapshot. */
  merged: boolean;
  /** Spawned by the move that produced this snapshot. */
  spawned: boolean;
};

const SIZE = 4;

export function tilesFromBoard(board: Board, firstId: number): { tiles: Tile[]; nextId: number } {
  const tiles: Tile[] = [];
  let id = firstId;
  board.forEach((cells, row) =>
    cells.forEach((value, col) => {
      if (value !== 0) {
        tiles.push({ id, value, row, col, merged: false, spawned: false });
        id += 1;
      }
    }),
  );
  return { tiles, nextId: id };
}

export function boardFromTiles(tiles: readonly Tile[]): number[][] {
  const board = Array.from({ length: SIZE }, () => Array<number>(SIZE).fill(0));
  for (const t of tiles) board[t.row][t.col] = t.value;
  return board;
}

/** Position of the `index`-th slot of line `line`, counted from the edge the tiles slide towards. */
function slot(dir: Direction, line: number, index: number): { row: number; col: number } {
  switch (dir) {
    case 'left':
      return { row: line, col: index };
    case 'right':
      return { row: line, col: SIZE - 1 - index };
    case 'up':
      return { row: index, col: line };
    case 'down':
      return { row: SIZE - 1 - index, col: line };
  }
}

/** Order of a tile along its line, nearest the destination edge first. */
function order(dir: Direction, t: Tile): number {
  switch (dir) {
    case 'left':
      return t.col;
    case 'right':
      return -t.col;
    case 'up':
      return t.row;
    case 'down':
      return -t.row;
  }
}

function lineOf(dir: Direction, t: Tile): number {
  return dir === 'left' || dir === 'right' ? t.row : t.col;
}

/** Slides and merges tiles the way the engine does. `gone` are the tiles absorbed by a merge, parked on the merge cell. */
export function slideTiles(tiles: readonly Tile[], dir: Direction): { tiles: Tile[]; gone: Tile[] } {
  const out: Tile[] = [];
  const gone: Tile[] = [];
  for (let line = 0; line < SIZE; line += 1) {
    const inLine = tiles.filter((t) => lineOf(dir, t) === line).sort((a, b) => order(dir, a) - order(dir, b));
    const placed: Tile[] = [];
    let lastMerged = false;
    for (const t of inLine) {
      const last = placed[placed.length - 1];
      if (last && !lastMerged && last.value === t.value) {
        last.value *= 2;
        last.merged = true;
        lastMerged = true;
        gone.push({ ...t, row: last.row, col: last.col, merged: false, spawned: false });
        continue;
      }
      const pos = slot(dir, line, placed.length);
      placed.push({ ...t, ...pos, merged: false, spawned: false });
      lastMerged = false;
    }
    out.push(...placed);
  }
  return { tiles: out, gone };
}

function sameBoard(a: Board, b: Board): boolean {
  return a.every((row, r) => row.every((v, c) => v === b[r]?.[c]));
}

/** The tiles after the engine applied `dir` and produced `next`: slid, merged and with the spawn added. */
export function applyMove(
  prev: readonly Tile[],
  next: Board,
  dir: Direction,
  firstId: number,
): { tiles: Tile[]; gone: Tile[]; nextId: number } {
  const slid = slideTiles(prev, dir);
  const taken = new Set(slid.tiles.map((t) => t.row * SIZE + t.col));
  const fresh: Tile[] = [];
  let id = firstId;
  next.forEach((cells, row) =>
    cells.forEach((value, col) => {
      if (value !== 0 && !taken.has(row * SIZE + col)) {
        fresh.push({ id, value, row, col, merged: false, spawned: true });
        id += 1;
      }
    }),
  );
  const tiles = [...slid.tiles, ...fresh];
  if (fresh.length === 1 && sameBoard(boardFromTiles(tiles), next)) return { tiles, gone: slid.gone, nextId: id };
  const rebuilt = tilesFromBoard(next, firstId);
  return { tiles: rebuilt.tiles, gone: [], nextId: rebuilt.nextId };
}
