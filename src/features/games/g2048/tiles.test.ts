import { describe, expect, it } from 'vitest';
import { move, type Board, type Direction, type State2048 } from './engine';
import { applyMove, boardFromTiles, slideTiles, tilesFromBoard } from './tiles';

const board = (rows: number[][]): Board => rows;
const EMPTY = [0, 0, 0, 0];

describe('tilesFromBoard', () => {
  it('creates one tile per non-empty cell with unique ids', () => {
    const { tiles, nextId } = tilesFromBoard(board([[2, 0, 0, 4], EMPTY, EMPTY, [0, 0, 8, 0]]), 10);
    expect(tiles.map((t) => [t.id, t.value, t.row, t.col])).toEqual([
      [10, 2, 0, 0],
      [11, 4, 0, 3],
      [12, 8, 3, 2],
    ]);
    expect(nextId).toBe(13);
  });
});

describe('slideTiles', () => {
  it('merges a pair once per move and reports the absorbed tile', () => {
    const { tiles } = tilesFromBoard(board([[2, 2, 2, 2], EMPTY, EMPTY, EMPTY]), 1);
    const slid = slideTiles(tiles, 'left');
    expect(boardFromTiles(slid.tiles)[0]).toEqual([4, 4, 0, 0]);
    expect(slid.gone).toHaveLength(2);
    expect(slid.tiles.filter((t) => t.merged)).toHaveLength(2);
  });

  it('does not merge a merged tile again', () => {
    const { tiles } = tilesFromBoard(board([[2, 2, 4, 0], EMPTY, EMPTY, EMPTY]), 1);
    expect(boardFromTiles(slideTiles(tiles, 'left').tiles)[0]).toEqual([4, 4, 0, 0]);
  });

  it('keeps the id of the tile that survives a merge', () => {
    const { tiles } = tilesFromBoard(board([[0, 2, 0, 2], EMPTY, EMPTY, EMPTY]), 1);
    const slid = slideTiles(tiles, 'left');
    expect(slid.tiles.map((t) => t.id)).toEqual([1]);
    expect(slid.gone.map((t) => t.id)).toEqual([2]);
  });
});

describe('applyMove agrees with the engine', () => {
  const dirs: Direction[] = ['left', 'right', 'up', 'down'];
  const start: State2048 = {
    board: board([
      [2, 2, 4, 0],
      [0, 4, 4, 8],
      [2, 0, 0, 2],
      [16, 16, 0, 2],
    ]),
    score: 0,
    won: false,
    over: false,
  };

  it.each(dirs)('%s: tiles rebuild exactly the engine board, with one spawn', (dir) => {
    const next = move(start, dir, () => 0);
    const { tiles } = tilesFromBoard(start.board, 1);
    const applied = applyMove(tiles, next.board, dir, 100);
    expect(boardFromTiles(applied.tiles)).toEqual(next.board);
    expect(applied.tiles.filter((t) => t.spawned)).toHaveLength(1);
    expect(new Set(applied.tiles.map((t) => t.id)).size).toBe(applied.tiles.length);
  });

  it('falls back to a rebuilt board when more than one tile appeared', () => {
    const { tiles } = tilesFromBoard(board([[0, 2, 0, 0], EMPTY, EMPTY, EMPTY]), 1);
    const twoNew = board([[2, 0, 0, 2], EMPTY, EMPTY, [4, 0, 0, 0]]);
    const applied = applyMove(tiles, twoNew, 'left', 50);
    expect(boardFromTiles(applied.tiles)).toEqual(twoNew);
    expect(applied.tiles.some((t) => t.spawned)).toBe(false);
  });

  it('falls back to a rebuilt board when the engine result cannot be explained', () => {
    const { tiles } = tilesFromBoard(board([[2, 0, 0, 0], EMPTY, EMPTY, EMPTY]), 1);
    const bogus = board([[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 8, 0], [0, 0, 0, 0]]);
    const applied = applyMove(tiles, bogus, 'left', 50);
    expect(boardFromTiles(applied.tiles)).toEqual(bogus);
    expect(applied.gone).toEqual([]);
    expect(applied.tiles.some((t) => t.spawned || t.merged)).toBe(false);
  });
});
