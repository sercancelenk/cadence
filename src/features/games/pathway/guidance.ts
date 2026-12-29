/**
 * Plain-language guidance for Pathway: what to reach next, why a step was refused, that cells are
 * still empty once every number is reached, and when the end of the path has no way on. Pure
 * functions over the engine's rules; the engine itself is not touched. Nothing here reveals the
 * solution or suggests a move.
 */
import { extendPath, type Cell, type PathwayPuzzle } from './engine';
import { t, tn } from '../../../lib/i18n';

const sameCell = (a: Cell, b: Cell) => a.r === b.r && a.c === b.c;
const inGrid = (size: number, cell: Cell) => cell.r >= 0 && cell.r < size && cell.c >= 0 && cell.c < size;

function numberAt(puzzle: PathwayPuzzle, cell: Cell): number | undefined {
  return puzzle.numbers.find((x) => sameCell(x, cell))?.n;
}

/** The highest number on the path, 0 when it holds none. */
export function topReached(puzzle: PathwayPuzzle, path: readonly Cell[]): number {
  let top = 0;
  for (const cell of path) {
    const n = numberAt(puzzle, cell);
    if (n !== undefined && n > top) top = n;
  }
  return top;
}

/** The checkpoint to reach next, or null once the highest one is on the path. */
export function nextNumber(puzzle: PathwayPuzzle, path: readonly Cell[]): number | null {
  const next = topReached(puzzle, path) + 1;
  return next > puzzle.numbers.length ? null : next;
}

export function cellsLeft(puzzle: PathwayPuzzle, path: readonly Cell[]): number {
  return puzzle.size * puzzle.size - path.length;
}

/** "Next: 3 · 12 cells left". */
export function progressLine(puzzle: PathwayPuzzle, path: readonly Cell[]): string {
  const next = nextNumber(puzzle, path);
  const left = cellsLeft(puzzle, path);
  return next === null
    ? tn(left, 'All numbers reached · {n} cell left', 'All numbers reached · {n} cells left')
    : tn(left, 'Next: {next} · {n} cell left', 'Next: {next} · {n} cells left', { next });
}

export type RejectionOptions = {
  /** The step came from a stroke: say nothing about cells the pointer merely skipped over. */
  drag?: boolean;
  /** The step is a keyboard move into an older cell of the path (a click there shortens the path instead). */
  into?: 'older';
};

/**
 * Why `cell` cannot be added to `path`, or null when it can (or when it is the path's own end).
 * The reasons follow what a player can see: the edge, the start, the number order, the neighbour rule.
 */
export function explainRejection(
  puzzle: PathwayPuzzle,
  path: readonly Cell[],
  cell: Cell,
  options: RejectionOptions = {},
): string | null {
  if (!inGrid(puzzle.size, cell)) return t('That is the edge of the board');
  const head = path[path.length - 1];
  if (head !== undefined && sameCell(head, cell)) return null;
  if (options.into === 'older' && path.some((p) => sameCell(p, cell))) return t('That cell is already on your path');
  if (extendPath(puzzle, path, cell) !== path) return null;
  if (path.length === 0) return t('Start on the number 1');
  const n = numberAt(puzzle, cell);
  const top = topReached(puzzle, path);
  if (n !== undefined && n > top + 1) return t('Reach {needed} before {number}', { needed: top + 1, number: n });
  if (options.drag) return null;
  if (path.some((p) => sameCell(p, cell))) return t('That cell is already on your path');
  if (Math.abs(head.r - cell.r) === 1 && Math.abs(head.c - cell.c) === 1) return t('Cells connect side to side, not diagonally');
  return t('Pick a cell next to the end of your path');
}

/**
 * True when the highest number is on the path but cells are still empty. The path may still go on
 * through empty cells, so this is a reminder, not a claim that the puzzle cannot be finished.
 */
export function isDeadEnd(puzzle: PathwayPuzzle, path: readonly Cell[]): boolean {
  return path.length > 0 && nextNumber(puzzle, path) === null && cellsLeft(puzzle, path) > 0;
}

/**
 * The empty-cells reminder, or null. It carries no count: it sits in the polite live region, and a
 * count would change, and be read out again, on every step. The progress line shows the count.
 */
export const DEAD_END_MESSAGE = t('Every number is reached, but cells are still empty — the path must cover every cell');

export function deadEndMessage(puzzle: PathwayPuzzle, path: readonly Cell[]): string | null {
  return isDeadEnd(puzzle, path) ? DEAD_END_MESSAGE : null;
}

const STEPS: readonly (readonly [number, number])[] = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
];

/** True when the end of a non-empty path has no neighbour it may step on. */
export function isBoxedIn(puzzle: PathwayPuzzle, path: readonly Cell[]): boolean {
  const head = path[path.length - 1];
  if (head === undefined || path.length === puzzle.size * puzzle.size) return false;
  return STEPS.every(([dr, dc]) => {
    const next: Cell = { r: head.r + dr, c: head.c + dc };
    if (!inGrid(puzzle.size, next) || path.some((p) => sameCell(p, next))) return true;
    return extendPath(puzzle, path, next) === path;
  });
}

export const BOXED_IN_MESSAGE = t('No move from here — press Backspace or click an earlier cell to undo');
