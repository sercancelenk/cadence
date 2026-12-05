/**
 * Sudoku rules and generator as pure functions: no React, no DOM, randomness injected. One
 * generator parameterised by box shape covers the 6x6 mini grid (2x3 boxes) and classic 9x9.
 */
import type { Rng } from '../g2048/engine';

export type SudokuVariant = 'mini' | 'easy' | 'medium' | 'hard';
/** mini: 6, 2x3 boxes; others: 9, 3x3. */
export type SudokuShape = { size: 6 | 9; boxRows: 2 | 3; boxCols: 3 };
/** Row-major, length size*size, 0 = empty. */
export type SudokuPuzzle = { variant: SudokuVariant; givens: readonly number[] };
export type SudokuProgress = {
  puzzle: SudokuPuzzle;
  values: readonly number[];
  notes: readonly (readonly number[])[];
  elapsedMs: number;
};
export type SlotSudoku = Record<
  SudokuVariant,
  { solved: number; bestMs: number | null; current: SudokuProgress | null }
>;

export const EMPTY_SLOT_SUDOKU: SlotSudoku = {
  mini: { solved: 0, bestMs: null, current: null },
  easy: { solved: 0, bestMs: null, current: null },
  medium: { solved: 0, bestMs: null, current: null },
  hard: { solved: 0, bestMs: null, current: null },
};

const VARIANTS: readonly SudokuVariant[] = ['mini', 'easy', 'medium', 'hard'];

/** Number of given cells each variant aims for (removal stops at the target or when cells run out). */
const TARGET_GIVENS: Record<SudokuVariant, number> = { mini: 16, easy: 40, medium: 32, hard: 24 };

export function shapeOf(variant: SudokuVariant): SudokuShape {
  return variant === 'mini' ? { size: 6, boxRows: 2, boxCols: 3 } : { size: 9, boxRows: 3, boxCols: 3 };
}

type Units = { row: number[]; col: number[]; box: number[] };

function unitsOf(shape: SudokuShape): Units {
  const { size, boxRows, boxCols } = shape;
  const boxesPerRow = size / boxCols;
  const row: number[] = [];
  const col: number[] = [];
  const box: number[] = [];
  for (let i = 0; i < size * size; i += 1) {
    const r = Math.floor(i / size);
    const c = i % size;
    row.push(r);
    col.push(c);
    box.push(Math.floor(r / boxRows) * boxesPerRow + Math.floor(c / boxCols));
  }
  return { row, col, box };
}

function popcount(n: number): number {
  let count = 0;
  for (let m = n; m !== 0; m &= m - 1) count += 1;
  return count;
}

function shuffle<T>(items: T[], rng: Rng): T[] {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

/**
 * Backtracking solver (most-constrained cell first, bitmask candidates). Counts solutions up to
 * `limit`; with `rng` the digit order is shuffled, so `first` is a random completion.
 */
function solve(
  shape: SudokuShape,
  cells: readonly number[],
  limit: number,
  rng?: Rng,
): { count: number; first: number[] | null } {
  const { size } = shape;
  const total = size * size;
  if (cells.length !== total || limit < 1) return { count: 0, first: null };
  const units = unitsOf(shape);
  const rows = new Array<number>(size).fill(0);
  const cols = new Array<number>(size).fill(0);
  const boxes = new Array<number>(size).fill(0);
  const grid = new Array<number>(total).fill(0);
  for (let i = 0; i < total; i += 1) {
    const v = cells[i];
    if (!Number.isInteger(v) || v < 0 || v > size) return { count: 0, first: null };
    if (v === 0) continue;
    const bit = 1 << v;
    if ((rows[units.row[i]] | cols[units.col[i]] | boxes[units.box[i]]) & bit) return { count: 0, first: null };
    rows[units.row[i]] |= bit;
    cols[units.col[i]] |= bit;
    boxes[units.box[i]] |= bit;
    grid[i] = v;
  }
  const all = ((1 << (size + 1)) - 1) & ~1;
  let count = 0;
  let first: number[] | null = null;

  /** Returns true when the search should stop (limit reached). */
  const search = (): boolean => {
    let best = -1;
    let bestMask = 0;
    let bestCount = size + 1;
    for (let i = 0; i < total; i += 1) {
      if (grid[i] !== 0) continue;
      const mask = all & ~(rows[units.row[i]] | cols[units.col[i]] | boxes[units.box[i]]);
      const n = popcount(mask);
      if (n < bestCount) {
        best = i;
        bestMask = mask;
        bestCount = n;
        if (n <= 1) break;
      }
    }
    if (best === -1) {
      count += 1;
      if (first === null) first = [...grid];
      return count >= limit;
    }
    if (bestCount === 0) return false;
    const digits: number[] = [];
    for (let d = 1; d <= size; d += 1) if (bestMask & (1 << d)) digits.push(d);
    if (rng) shuffle(digits, rng);
    const r = units.row[best];
    const c = units.col[best];
    const b = units.box[best];
    for (const d of digits) {
      const bit = 1 << d;
      grid[best] = d;
      rows[r] |= bit;
      cols[c] |= bit;
      boxes[b] |= bit;
      const stop = search();
      grid[best] = 0;
      rows[r] &= ~bit;
      cols[c] &= ~bit;
      boxes[b] &= ~bit;
      if (stop) return true;
    }
    return false;
  };

  search();
  return { count, first };
}

/** Counts solutions up to `limit` and stops. */
export function countSolutions(shape: SudokuShape, cells: readonly number[], limit: number): number {
  return solve(shape, cells, limit).count;
}

/** Indexes of filled cells that share a digit with another cell in the same row, column or box. */
export function conflicts(shape: SudokuShape, values: readonly number[]): ReadonlySet<number> {
  const out = new Set<number>();
  const units = unitsOf(shape);
  const seen = new Map<string, number>();
  const note = (kind: string, unit: number, digit: number, index: number) => {
    const key = `${kind}:${unit}:${digit}`;
    const other = seen.get(key);
    if (other === undefined) {
      seen.set(key, index);
      return;
    }
    out.add(index);
    out.add(other);
  };
  for (let i = 0; i < values.length && i < units.row.length; i += 1) {
    const v = values[i];
    if (!v) continue;
    note('r', units.row[i], v, i);
    note('c', units.col[i], v, i);
    note('b', units.box[i], v, i);
  }
  return out;
}

export function isSolved(shape: SudokuShape, values: readonly number[]): boolean {
  const { size } = shape;
  if (values.length !== size * size) return false;
  for (const v of values) {
    if (!Number.isInteger(v) || v < 1 || v > size) return false;
  }
  return conflicts(shape, values).size === 0;
}

export function generateSudoku(variant: SudokuVariant, rng: Rng): SudokuPuzzle {
  const shape = shapeOf(variant);
  const total = shape.size * shape.size;
  const full = solve(shape, new Array<number>(total).fill(0), 1, rng).first;
  if (full === null) throw new Error('sudoku: could not fill a grid');
  const givens = [...full];
  const order = shuffle(
    Array.from({ length: total }, (_, i) => i),
    rng,
  );
  const target = TARGET_GIVENS[variant];
  let remaining = total;
  for (const index of order) {
    if (remaining <= target) break;
    const digit = givens[index];
    givens[index] = 0;
    if (countSolutions(shape, givens, 2) === 1) remaining -= 1;
    else givens[index] = digit;
  }
  return { variant, givens };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isCount(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0;
}

/** An array of exactly `length` integers in `0..max`, or null. */
function parseDigits(raw: unknown, length: number, max: number): number[] | null {
  if (!Array.isArray(raw) || raw.length !== length) return null;
  const out: number[] = [];
  for (const v of raw as unknown[]) {
    if (!isCount(v) || v > max) return null;
    out.push(v);
  }
  return out;
}

function parseProgress(raw: unknown, variant: SudokuVariant): SudokuProgress | null {
  if (!isRecord(raw) || !isRecord(raw.puzzle) || raw.puzzle.variant !== variant) return null;
  const { size } = shapeOf(variant);
  const total = size * size;
  const givens = parseDigits(raw.puzzle.givens, total, size);
  const values = parseDigits(raw.values, total, size);
  if (!givens || !values) return null;
  for (let i = 0; i < total; i += 1) {
    if (givens[i] !== 0 && values[i] !== givens[i]) return null;
  }
  if (!Array.isArray(raw.notes) || raw.notes.length !== total) return null;
  const notes: number[][] = [];
  for (const cellNotes of raw.notes as unknown[]) {
    if (!Array.isArray(cellNotes)) return null;
    const marks: number[] = [];
    for (const d of cellNotes as unknown[]) {
      if (!isCount(d) || d < 1 || d > size) return null;
      marks.push(d);
    }
    notes.push(marks);
  }
  const elapsed = raw.elapsedMs;
  if (typeof elapsed !== 'number' || !Number.isFinite(elapsed) || elapsed < 0) return null;
  return { puzzle: { variant, givens }, values, notes, elapsedMs: elapsed };
}

/**
 * `null` only when the root is not a plain object. Each variant is read independently: a valid
 * `solved` / `bestMs` survives, and a missing or corrupt `current` becomes `null` without touching
 * that variant's counters or any other variant.
 */
export function parseSlotSudoku(raw: unknown): SlotSudoku | null {
  if (!isRecord(raw)) return null;
  const entry = (variant: SudokuVariant): SlotSudoku[SudokuVariant] => {
    const e = raw[variant];
    if (!isRecord(e)) return { solved: 0, bestMs: null, current: null };
    const best = e.bestMs;
    return {
      solved: isCount(e.solved) ? e.solved : 0,
      bestMs: typeof best === 'number' && Number.isFinite(best) && best > 0 ? best : null,
      current: parseProgress(e.current, variant),
    };
  };
  const [mini, easy, medium, hard] = VARIANTS;
  return { mini: entry(mini), easy: entry(easy), medium: entry(medium), hard: entry(hard) };
}
