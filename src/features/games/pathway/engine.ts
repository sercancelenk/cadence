/**
 * Pathway rules as pure functions: no React, no DOM, randomness injected. Draw one continuous path
 * that covers every cell exactly once and passes the numbered cells in ascending order.
 * Paths are never mutated; `extendPath` returns the same reference for an illegal step.
 */
import type { Rng } from '../g2048/engine';

export type PathwaySize = 5 | 6 | 7;
export type Cell = { r: number; c: number };
/** n = 1..k. */
export type NumberedCell = Cell & { n: number };
export type PathwayPuzzle = { size: PathwaySize; numbers: readonly NumberedCell[] };
export type PathwayProgress = { puzzle: PathwayPuzzle; path: readonly Cell[]; elapsedMs: number };
export type SlotPathway = Record<
  PathwaySize,
  { solved: number; bestMs: number | null; current: PathwayProgress | null }
>;

export const EMPTY_SLOT_PATHWAY: SlotPathway = {
  5: { solved: 0, bestMs: null, current: null },
  6: { solved: 0, bestMs: null, current: null },
  7: { solved: 0, bestMs: null, current: null },
};

const SIZES: readonly PathwaySize[] = [5, 6, 7];
/** How many numbered cells a puzzle of each size carries. */
const NUMBER_COUNT: Record<PathwaySize, number> = { 5: 6, 6: 8, 7: 10 };
const BACKBITES_PER_CELL = 20;

const sameCell = (a: Cell, b: Cell) => a.r === b.r && a.c === b.c;
const adjacent = (a: Cell, b: Cell) => Math.abs(a.r - b.r) + Math.abs(a.c - b.c) === 1;
const inGrid = (size: number, cell: Cell) => cell.r >= 0 && cell.r < size && cell.c >= 0 && cell.c < size;

function numberAt(puzzle: PathwayPuzzle, cell: Cell): number | undefined {
  return puzzle.numbers.find((x) => x.r === cell.r && x.c === cell.c)?.n;
}

function highestNumber(puzzle: PathwayPuzzle, path: readonly Cell[]): number {
  let top = 0;
  for (const cell of path) {
    const n = numberAt(puzzle, cell);
    if (n !== undefined && n > top) top = n;
  }
  return top;
}

function serpentinePath(size: number): Cell[] {
  const out: Cell[] = [];
  for (let r = 0; r < size; r += 1) {
    for (let i = 0; i < size; i += 1) out.push({ r, c: r % 2 === 0 ? i : size - 1 - i });
  }
  return out;
}

const NEIGHBOURS: readonly (readonly [number, number])[] = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
];

/**
 * One backbite move on a Hamiltonian path: pick an end, pick a grid neighbour of that end that is
 * not its path neighbour, and reverse the sub-path between them so the neighbour becomes adjacent
 * to the end. The result is again a Hamiltonian path.
 */
function backbite(path: Cell[], size: number, rng: Rng): void {
  const last = path.length - 1;
  const atEnd = rng() < 0.5;
  const endIdx = atEnd ? last : 0;
  const end = path[endIdx];
  const pathNeighbour = atEnd ? last - 1 : 1;
  const candidates: number[] = [];
  for (const [dr, dc] of NEIGHBOURS) {
    const target = { r: end.r + dr, c: end.c + dc };
    if (!inGrid(size, target)) continue;
    const idx = path.findIndex((p) => sameCell(p, target));
    if (idx !== pathNeighbour) candidates.push(idx);
  }
  if (candidates.length === 0) return;
  const j = candidates[Math.floor(rng() * candidates.length)];
  if (atEnd) {
    // ... p[j] | p[j+1] .. p[last]  ->  ... p[j] | p[last] .. p[j+1]
    const reversed = path.slice(j + 1).reverse();
    path.splice(j + 1, reversed.length, ...reversed);
  } else {
    // p[0] .. p[j-1] | p[j] ...  ->  p[j-1] .. p[0] | p[j] ...
    const reversed = path.slice(0, j).reverse();
    path.splice(0, reversed.length, ...reversed);
  }
}

/**
 * Same as `generatePuzzle` but also returns the hidden solution (a Hamiltonian path whose numbered
 * cells ascend along it). Exported so tests and tooling can verify solvability.
 */
export function generateWithSolution(
  size: PathwaySize,
  rng: Rng,
): { puzzle: PathwayPuzzle; solution: readonly Cell[] } {
  const path = serpentinePath(size);
  const moves = size * size * BACKBITES_PER_CELL;
  for (let i = 0; i < moves; i += 1) backbite(path, size, rng);
  const total = path.length;
  const k = NUMBER_COUNT[size];
  const numbers: NumberedCell[] = [];
  for (let i = 0; i < k; i += 1) {
    const cell = path[Math.round((i * (total - 1)) / (k - 1))];
    numbers.push({ r: cell.r, c: cell.c, n: i + 1 });
  }
  return { puzzle: { size, numbers }, solution: path };
}

export function generatePuzzle(size: PathwaySize, rng: Rng): PathwayPuzzle {
  return generateWithSolution(size, rng).puzzle;
}

/** Same reference when the step is illegal. */
export function extendPath(puzzle: PathwayPuzzle, path: readonly Cell[], cell: Cell): readonly Cell[] {
  if (!inGrid(puzzle.size, cell)) return path;
  const n = numberAt(puzzle, cell);
  if (path.length === 0) return n === 1 ? [{ r: cell.r, c: cell.c }] : path;
  const at = path.findIndex((p) => sameCell(p, cell));
  if (at >= 0) return at === path.length - 1 ? path : path.slice(0, at + 1);
  if (!adjacent(path[path.length - 1], cell)) return path;
  if (n !== undefined && n !== highestNumber(puzzle, path) + 1) return path;
  return [...path, { r: cell.r, c: cell.c }];
}

export function isSolved(puzzle: PathwayPuzzle, path: readonly Cell[]): boolean {
  if (path.length !== puzzle.size * puzzle.size) return false;
  let acc: readonly Cell[] = [];
  for (const cell of path) {
    const next = extendPath(puzzle, acc, cell);
    if (next.length !== acc.length + 1) return false;
    acc = next;
  }
  // Every cell is covered, so every number was met; the replay enforced start at 1 and ascending order.
  return true;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isCount(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0;
}

function parseCell(raw: unknown, size: number): Cell | null {
  if (!isRecord(raw) || !isCount(raw.r) || !isCount(raw.c)) return null;
  const cell = { r: raw.r, c: raw.c };
  return inGrid(size, cell) ? cell : null;
}

function parsePuzzle(raw: unknown, size: PathwaySize): PathwayPuzzle | null {
  if (!isRecord(raw) || raw.size !== size || !Array.isArray(raw.numbers)) return null;
  const k = raw.numbers.length;
  if (k < 1) return null;
  const numbers: NumberedCell[] = [];
  const seenCells = new Set<string>();
  const seenN = new Set<number>();
  for (const entry of raw.numbers as unknown[]) {
    const cell = parseCell(entry, size);
    const n = isRecord(entry) ? entry.n : undefined;
    if (!cell || typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > k) return null;
    const key = `${cell.r},${cell.c}`;
    if (seenCells.has(key) || seenN.has(n)) return null;
    seenCells.add(key);
    seenN.add(n);
    numbers.push({ ...cell, n });
  }
  return { size, numbers };
}

function parseProgress(raw: unknown, size: PathwaySize): PathwayProgress | null {
  if (!isRecord(raw)) return null;
  const puzzle = parsePuzzle(raw.puzzle, size);
  if (!puzzle) return null;
  const elapsed = raw.elapsedMs;
  if (typeof elapsed !== 'number' || !Number.isFinite(elapsed) || elapsed < 0) return null;
  if (!Array.isArray(raw.path) || raw.path.length > size * size) return null;
  // Replaying every stored cell through the rules rejects non-adjacent steps, duplicates, a start
  // that is not cell 1 and numbers taken out of order.
  let path: readonly Cell[] = [];
  for (const entry of raw.path as unknown[]) {
    const cell = parseCell(entry, size);
    if (!cell) return null;
    const next = extendPath(puzzle, path, cell);
    if (next.length !== path.length + 1) return null;
    path = next;
  }
  return { puzzle, path, elapsedMs: elapsed };
}

/**
 * `null` only when the root is not a plain object. Each size is read independently: a valid
 * `solved` / `bestMs` survives, and a missing or corrupt `current` becomes `null` without touching
 * that size's counters or any other size.
 */
export function parseSlotPathway(raw: unknown): SlotPathway | null {
  if (!isRecord(raw)) return null;
  const entry = (size: PathwaySize): SlotPathway[PathwaySize] => {
    const e = raw[String(size)];
    if (!isRecord(e)) return { solved: 0, bestMs: null, current: null };
    const best = e.bestMs;
    return {
      solved: isCount(e.solved) ? e.solved : 0,
      bestMs: typeof best === 'number' && Number.isFinite(best) && best > 0 ? best : null,
      current: parseProgress(e.current, size),
    };
  };
  const [a, b, c] = SIZES;
  return { [a]: entry(a), [b]: entry(b), [c]: entry(c) } as SlotPathway;
}
