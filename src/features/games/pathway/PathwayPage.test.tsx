import { act, cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { StaticRouter } from 'react-router-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let userId = 'u1';
vi.mock('../../../providers/AccountContext', () => ({ useAccount: () => ({ user: userId ? { id: userId } : null }) }));

import { gamesKey, readGameSlot, writeGameSlot } from '../gamesStorage';
import { EMPTY_SLOT_PATHWAY, generateWithSolution, parseSlotPathway, type Cell, type PathwaySize, type SlotPathway } from './engine';
import { PathwayPage } from './PathwayPage';

function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const fixture = (size: PathwaySize, seed = 7) => generateWithSolution(size, seeded(seed));

function seed(size: PathwaySize, fx: ReturnType<typeof fixture>, upTo: number, extra: { elapsedMs?: number; solved?: number; bestMs?: number | null } = {}) {
  const slot: SlotPathway = {
    ...EMPTY_SLOT_PATHWAY,
    [size]: {
      solved: extra.solved ?? 0,
      bestMs: extra.bestMs ?? null,
      current: { puzzle: fx.puzzle, path: fx.solution.slice(0, upTo), elapsedMs: extra.elapsedMs ?? 0 },
    },
  };
  writeGameSlot('u1', 'pathway', slot);
}

const stored = () => readGameSlot('u1', 'pathway', parseSlotPathway, EMPTY_SLOT_PATHWAY);
const mount = () =>
  render(
    <MemoryRouter>
      <PathwayPage />
    </MemoryRouter>,
  );
const board = () => screen.getByRole('group', { name: /Pathway board/ });
const cell = (r: number, c: number) => screen.getByRole('button', { name: new RegExp(`^Row ${r + 1}, column ${c + 1}(,|$)`) });
const cellAt = (p: Cell) => cell(p.r, p.c);
const onPath = (p: Cell) => /on path/.test(cellAt(p).getAttribute('aria-label') ?? '');
const keyFor = (from: Cell, to: Cell) =>
  to.r < from.r ? 'ArrowUp' : to.r > from.r ? 'ArrowDown' : to.c < from.c ? 'ArrowLeft' : 'ArrowRight';

beforeEach(() => {
  localStorage.clear();
  userId = 'u1';
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('PathwayPage board', () => {
  it('renders every cell with an accessible name, numbers included', () => {
    const fx = fixture(5);
    seed(5, fx, 0);
    mount();
    expect(screen.getAllByRole('button', { name: /^Row \d+, column \d+/ })).toHaveLength(25);
    const one = fx.puzzle.numbers.find((n) => n.n === 1);
    expect(one).toBeTruthy();
    expect(cellAt(one as Cell).getAttribute('aria-label')).toBe(`Row ${(one as Cell).r + 1}, column ${(one as Cell).c + 1}, number 1`);
  });

  it('labels the cells on the path and the current position', () => {
    const fx = fixture(5);
    seed(5, fx, 3);
    mount();
    expect(cellAt(fx.solution[0]).getAttribute('aria-label')).toMatch(/on path$/);
    expect(cellAt(fx.solution[2]).getAttribute('aria-label')).toMatch(/on path, current position$/);
    expect(cellAt(fx.solution[3]).getAttribute('aria-label')).not.toMatch(/on path/);
  });

  it('starts the path with a click on 1 and ignores a click on any other cell first', () => {
    const fx = fixture(5);
    seed(5, fx, 0);
    mount();
    fireEvent.click(cellAt(fx.solution[3]));
    expect(onPath(fx.solution[3])).toBe(false);
    fireEvent.click(cellAt(fx.solution[0]));
    expect(onPath(fx.solution[0])).toBe(true);
  });

  it('extends with a click on an adjacent cell and ignores a non-adjacent one', () => {
    const fx = fixture(5);
    seed(5, fx, 1);
    mount();
    fireEvent.click(cellAt(fx.solution[4]));
    expect(onPath(fx.solution[4])).toBe(false);
    fireEvent.click(cellAt(fx.solution[1]));
    expect(onPath(fx.solution[1])).toBe(true);
  });

  it('truncates when an earlier path cell is clicked', () => {
    const fx = fixture(5);
    seed(5, fx, 5);
    mount();
    fireEvent.click(cellAt(fx.solution[1]));
    expect(onPath(fx.solution[1])).toBe(true);
    expect(onPath(fx.solution[2])).toBe(false);
    expect(stored()[5].current?.path).toHaveLength(2);
  });

  describe('drag', () => {
    const rect = { left: 0, top: 0, right: 500, bottom: 500, width: 500, height: 500, x: 0, y: 0, toJSON: () => ({}) };
    const centre = (p: Cell) => ({ clientX: (p.c + 0.5) * 100, clientY: (p.r + 0.5) * 100 });
    beforeEach(() => {
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(rect);
    });

    it('extends cell by cell while the pointer moves across cells', () => {
      const fx = fixture(5);
      seed(5, fx, 0);
      mount();
      fireEvent.pointerDown(cellAt(fx.solution[0]), { button: 0, pointerId: 1, ...centre(fx.solution[0]) });
      fireEvent.pointerMove(board(), { pointerId: 1, ...centre(fx.solution[1]) });
      fireEvent.pointerMove(board(), { pointerId: 1, ...centre(fx.solution[2]) });
      fireEvent.pointerUp(board(), { pointerId: 1, ...centre(fx.solution[2]) });
      expect(stored()[5].current?.path).toEqual(fx.solution.slice(0, 3));
    });

    it('dragging back along the path shortens it', () => {
      const fx = fixture(5);
      seed(5, fx, 4);
      mount();
      fireEvent.pointerDown(cellAt(fx.solution[3]), { button: 0, pointerId: 1, ...centre(fx.solution[3]) });
      fireEvent.pointerMove(board(), { pointerId: 1, ...centre(fx.solution[2]) });
      fireEvent.pointerMove(board(), { pointerId: 1, ...centre(fx.solution[1]) });
      fireEvent.pointerUp(board(), { pointerId: 1, ...centre(fx.solution[1]) });
      expect(stored()[5].current?.path).toEqual(fx.solution.slice(0, 2));
    });

    it('moving without a pressed pointer does nothing', () => {
      const fx = fixture(5);
      seed(5, fx, 1);
      mount();
      fireEvent.pointerMove(board(), { pointerId: 1, ...centre(fx.solution[1]) });
      expect(onPath(fx.solution[1])).toBe(false);
    });

    it('stops drawing after pointerup', () => {
      const fx = fixture(5);
      seed(5, fx, 1);
      mount();
      fireEvent.pointerDown(cellAt(fx.solution[0]), { button: 0, pointerId: 1, ...centre(fx.solution[0]) });
      fireEvent.pointerUp(board(), { pointerId: 1, ...centre(fx.solution[0]) });
      fireEvent.pointerMove(board(), { pointerId: 1, ...centre(fx.solution[1]) });
      expect(onPath(fx.solution[1])).toBe(false);
    });

    it('does not capture the pointer for a press on a button inside the board', () => {
      const fx = fixture(5);
      seed(5, fx, 25);
      mount();
      const next = screen.getByRole('button', { name: 'Next puzzle' });
      const capture = vi.fn();
      board().setPointerCapture = capture;
      fireEvent.pointerDown(next, { button: 0, pointerId: 1, clientX: 10, clientY: 10 });
      expect(capture).not.toHaveBeenCalled();
    });

    it('ignores a non-primary button press', () => {
      const fx = fixture(5);
      seed(5, fx, 0);
      mount();
      fireEvent.pointerDown(cellAt(fx.solution[0]), { button: 2, pointerId: 1, ...centre(fx.solution[0]) });
      expect(onPath(fx.solution[0])).toBe(false);
    });
  });
});

describe('PathwayPage drag finds the cell by hit testing', () => {
  // A rectangle that would map every point to a cell different from the one the hit test reports.
  const rect = { left: 0, top: 0, right: 500, bottom: 500, width: 500, height: 500, x: 0, y: 0, toJSON: () => ({}) };
  const centre = (p: Cell) => ({ clientX: (p.c + 0.5) * 100, clientY: (p.r + 0.5) * 100 });
  const original = Object.getOwnPropertyDescriptor(document, 'elementFromPoint');
  const hitTest = (impl: ((x: number, y: number) => Element | null) | undefined) =>
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, writable: true, value: impl });

  beforeEach(() => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(rect);
  });
  afterEach(() => {
    if (original) Object.defineProperty(document, 'elementFromPoint', original);
    else Reflect.deleteProperty(document, 'elementFromPoint');
  });

  /** A fixture whose first three path cells are not on the diagonal, so a swapped row/column is visible. */
  const offDiagonal = () => {
    const fx = fixture(5);
    expect(fx.solution.slice(0, 3).some((p) => p.r !== p.c)).toBe(true);
    return fx;
  };
  const grid = () => board().querySelector('.pw__grid') as HTMLElement;

  it('maps the hit cell to its own row and column, whatever the pointer coordinates are', () => {
    const fx = offDiagonal();
    seed(5, fx, 0);
    mount();
    // The pointer is always at the same place; only the hit test decides the cell.
    const target = { current: cellAt(fx.solution[0]) as Element | null };
    hitTest(() => target.current);
    fireEvent.pointerDown(cellAt(fx.solution[0]), { button: 0, pointerId: 1, clientX: 450, clientY: 450 });
    target.current = cellAt(fx.solution[1]);
    fireEvent.pointerMove(board(), { pointerId: 1, clientX: 450, clientY: 450 });
    target.current = cellAt(fx.solution[2]);
    fireEvent.pointerMove(board(), { pointerId: 1, clientX: 451, clientY: 451 });
    fireEvent.pointerUp(board(), { pointerId: 1 });
    expect(stored()[5].current?.path).toEqual(fx.solution.slice(0, 3));
  });

  it('passes the pointer coordinates to the hit test', () => {
    const fx = offDiagonal();
    seed(5, fx, 0);
    mount();
    const spy = vi.fn(() => cellAt(fx.solution[0]));
    hitTest(spy);
    fireEvent.pointerDown(cellAt(fx.solution[0]), { button: 0, pointerId: 1, clientX: 123, clientY: 77 });
    expect(spy).toHaveBeenCalledWith(123, 77);
  });

  it('counts a hit on something inside a cell (the number disc) as that cell', () => {
    const fx = offDiagonal();
    seed(5, fx, 0);
    mount();
    const one = fx.solution[0];
    const inner = cellAt(one).querySelector('.pw__disc') as Element;
    expect(inner).toBeTruthy();
    hitTest(() => inner);
    fireEvent.pointerDown(board(), { button: 0, pointerId: 1, clientX: 5, clientY: 5 });
    expect(stored()[5].current?.path).toEqual([one]);
  });

  it('ignores a hit that is not on a cell, and does not fall back to the rectangle', () => {
    const fx = offDiagonal();
    seed(5, fx, 0);
    mount();
    // The rectangle would put this point on the first path cell.
    hitTest(() => document.body);
    fireEvent.pointerDown(board(), { button: 0, pointerId: 1, ...centre(fx.solution[0]) });
    expect(stored()[5].current?.path ?? []).toEqual([]);
    expect(onPath(fx.solution[0])).toBe(false);
  });

  it('ignores a hit on the grid element itself', () => {
    const fx = offDiagonal();
    seed(5, fx, 0);
    mount();
    hitTest(() => grid());
    fireEvent.pointerDown(board(), { button: 0, pointerId: 1, ...centre(fx.solution[0]) });
    expect(onPath(fx.solution[0])).toBe(false);
  });

  it('ignores a cell that belongs to another grid', () => {
    const fx = offDiagonal();
    seed(5, fx, 0);
    mount();
    const foreign = document.createElement('div');
    foreign.className = 'pw__cell';
    document.body.append(foreign);
    hitTest(() => foreign);
    fireEvent.pointerDown(board(), { button: 0, pointerId: 1, ...centre(fx.solution[0]) });
    expect(onPath(fx.solution[0])).toBe(false);
    foreign.remove();
  });

  it('ignores a hit outside the grid while dragging, and continues when the pointer is back on a cell', () => {
    const fx = offDiagonal();
    seed(5, fx, 0);
    mount();
    const target = { current: cellAt(fx.solution[0]) as Element };
    hitTest(() => target.current);
    fireEvent.pointerDown(cellAt(fx.solution[0]), { button: 0, pointerId: 1, ...centre(fx.solution[0]) });
    target.current = document.body;
    fireEvent.pointerMove(board(), { pointerId: 1, ...centre(fx.solution[1]) });
    expect(stored()[5].current?.path).toEqual([fx.solution[0]]);
    target.current = cellAt(fx.solution[1]);
    fireEvent.pointerMove(board(), { pointerId: 1, ...centre(fx.solution[1]) });
    expect(stored()[5].current?.path).toEqual(fx.solution.slice(0, 2));
  });

  it('treats a null hit (a point outside the viewport) as no cell, even where the rectangle would find one', () => {
    const fx = offDiagonal();
    seed(5, fx, 0);
    mount();
    const target = { current: null as Element | null };
    hitTest(() => target.current);
    // A press with no hit starts nothing, although the rectangle puts the point on the first path cell.
    fireEvent.pointerDown(cellAt(fx.solution[0]), { button: 0, pointerId: 1, ...centre(fx.solution[0]) });
    expect(onPath(fx.solution[0])).toBe(false);
    expect(screen.getByRole('status').textContent).toBe('');
    // During a stroke, a move with no hit is ignored and the stroke goes on once a cell is hit again.
    target.current = cellAt(fx.solution[0]);
    fireEvent.pointerDown(cellAt(fx.solution[0]), { button: 0, pointerId: 1, ...centre(fx.solution[0]) });
    target.current = null;
    fireEvent.pointerMove(board(), { pointerId: 1, ...centre(fx.solution[1]) });
    expect(stored()[5].current?.path).toEqual([fx.solution[0]]);
    target.current = cellAt(fx.solution[1]);
    fireEvent.pointerMove(board(), { pointerId: 1, ...centre(fx.solution[1]) });
    expect(stored()[5].current?.path).toEqual(fx.solution.slice(0, 2));
  });

  it('uses the rectangle maths when elementFromPoint is not a function', () => {
    const fx = offDiagonal();
    seed(5, fx, 0);
    mount();
    hitTest(undefined);
    fireEvent.pointerDown(cellAt(fx.solution[0]), { button: 0, pointerId: 1, ...centre(fx.solution[0]) });
    fireEvent.pointerMove(board(), { pointerId: 1, ...centre(fx.solution[1]) });
    expect(stored()[5].current?.path).toEqual(fx.solution.slice(0, 2));
  });

  it('without hit testing and with no usable rectangle, a press does nothing', () => {
    const fx = offDiagonal();
    seed(5, fx, 0);
    mount();
    hitTest(undefined);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ ...rect, width: 0, height: 0 });
    fireEvent.pointerDown(cellAt(fx.solution[0]), { button: 0, pointerId: 1, ...centre(fx.solution[0]) });
    expect(onPath(fx.solution[0])).toBe(false);
  });
});

describe('PathwayPage drag rectangle fallback (no hit testing available)', () => {
  const original = Object.getOwnPropertyDescriptor(document, 'elementFromPoint');
  const R = { left: 50, top: 30, width: 500, height: 500 };
  const rectOf = (over: Partial<typeof R> = {}) => {
    const r = { ...R, ...over };
    return { ...r, right: r.left + r.width, bottom: r.top + r.height, x: r.left, y: r.top, toJSON: () => ({}) };
  };
  beforeEach(() => {
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, writable: true, value: undefined });
  });
  afterEach(() => {
    if (original) Object.defineProperty(document, 'elementFromPoint', original);
    else Reflect.deleteProperty(document, 'elementFromPoint');
  });

  /** Which cell the press at (x, y) lands on: the one that is refused or starts the path, or null. */
  const pressedCell = (x: number, y: number, over: Partial<typeof R> = {}): string | null => {
    const fx = fixture(5);
    seed(5, fx, 0);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(rectOf(over));
    const view = mount();
    fireEvent.pointerDown(board(), { button: 0, pointerId: 1, clientX: x, clientY: y });
    const hit = screen
      .getAllByRole('button', { name: /^Row \d+, column \d+/ })
      .filter((el) => el.hasAttribute('data-rejected') || /on path/.test(el.getAttribute('aria-label') ?? ''))
      .map((el) => el.getAttribute('aria-label')?.match(/^Row \d+, column \d+/)?.[0] ?? '');
    const said = screen.getByRole('status').textContent;
    view.unmount();
    expect(hit.length).toBeLessThanOrEqual(1);
    // A press that lands on no cell must not even produce a refusal message.
    if (hit.length === 0) expect(said).toBe('');
    return hit[0] ?? null;
  };

  it('measures from the rectangle origin, not from zero', () => {
    // Cell (row 2, column 4) of a 5x5 grid whose rectangle starts at (50, 30): 100px cells.
    expect(pressedCell(50 + 4 * 100 + 50, 30 + 1 * 100 + 50)).toBe('Row 2, column 5');
    expect(pressedCell(50 + 1 * 100 + 50, 30 + 3 * 100 + 50)).toBe('Row 4, column 2');
  });

  it('maps the first and the last cell at the edges of the rectangle', () => {
    expect(pressedCell(50, 30)).toBe('Row 1, column 1');
    expect(pressedCell(50 + 499, 30 + 499)).toBe('Row 5, column 5');
    expect(pressedCell(50, 30 + 499)).toBe('Row 5, column 1');
    expect(pressedCell(50 + 499, 30)).toBe('Row 1, column 5');
  });

  it('ignores a point just outside any side of the rectangle', () => {
    expect(pressedCell(49, 200)).toBeNull();
    expect(pressedCell(550, 200)).toBeNull();
    expect(pressedCell(200, 29)).toBeNull();
    expect(pressedCell(200, 530)).toBeNull();
  });

  it('ignores a point when the rectangle has no height', () => {
    expect(pressedCell(100, 40, { height: 0 })).toBeNull();
  });

  it('ignores a point when the rectangle has no width', () => {
    expect(pressedCell(100, 40, { width: 0 })).toBeNull();
  });
});

describe('PathwayPage hit testing bounds', () => {
  const original = Object.getOwnPropertyDescriptor(document, 'elementFromPoint');
  afterEach(() => {
    if (original) Object.defineProperty(document, 'elementFromPoint', original);
    else Reflect.deleteProperty(document, 'elementFromPoint');
  });

  it('maps the first cell of the grid (index 0) and the last (index size*size-1)', () => {
    const fx = fixture(5);
    seed(5, fx, 0);
    mount();
    const grid = board().querySelector('.pw__grid') as HTMLElement;
    const cells = Array.from(grid.querySelectorAll(':scope > .pw__cell'));
    expect(cells).toHaveLength(25);
    const probe = (el: Element) => {
      Object.defineProperty(document, 'elementFromPoint', { configurable: true, writable: true, value: () => el });
      fireEvent.pointerDown(board(), { button: 0, pointerId: 1, clientX: 1, clientY: 1 });
      const touched = Array.from(grid.querySelectorAll(':scope > .pw__cell')).filter((c) => c.hasAttribute('data-rejected') || /on path/.test(c.getAttribute('aria-label') ?? ''));
      fireEvent.pointerUp(board(), { pointerId: 1 });
      return touched.map((c) => c.getAttribute('aria-label')?.match(/^Row \d+, column \d+/)?.[0]);
    };
    expect(probe(cells[0])).toEqual(['Row 1, column 1']);
    expect(probe(cells[24])).toEqual(['Row 5, column 5']);
  });

  it('ignores a cell-shaped element past the last grid slot', () => {
    const fx = fixture(5);
    seed(5, fx, 0);
    mount();
    const grid = board().querySelector('.pw__grid') as HTMLElement;
    const stray = document.createElement('button');
    stray.className = 'pw__cell';
    // Index exactly size*size: the first position after the 25 cells.
    grid.insertBefore(stray, grid.children[25] ?? null);
    expect(Array.prototype.indexOf.call(grid.children, stray)).toBe(25);
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, writable: true, value: () => stray });
    fireEvent.pointerDown(board(), { button: 0, pointerId: 1, clientX: 1, clientY: 1 });
    expect(grid.querySelectorAll('[data-rejected]')).toHaveLength(0);
    expect(onPath(fx.solution[0])).toBe(false);
    expect(screen.getByRole('status').textContent).toBe('');
  });
});

describe('PathwayPage keyboard', () => {
  it('an arrow towards the next cell extends the path from its last cell', () => {
    const fx = fixture(5);
    seed(5, fx, 3);
    mount();
    fireEvent.keyDown(board(), { key: keyFor(fx.solution[2], fx.solution[3]) });
    expect(onPath(fx.solution[3])).toBe(true);
    expect(stored()[5].current?.path).toEqual(fx.solution.slice(0, 4));
  });

  it('an arrow pointing back at the previous cell truncates by one', () => {
    const fx = fixture(5);
    seed(5, fx, 4);
    mount();
    fireEvent.keyDown(board(), { key: keyFor(fx.solution[3], fx.solution[2]) });
    expect(stored()[5].current?.path).toHaveLength(3);
  });

  it('an arrow at an older path cell that is not the previous one is ignored', () => {
    // Find a seed whose path has the head adjacent to a path cell other than the previous one.
    for (let s = 1; s < 200; s += 1) {
      const fx = fixture(5, s);
      const sol = fx.solution;
      for (let n = 6; n <= 25; n += 1) {
        const head = sol[n - 1];
        const older = sol.slice(0, n - 2).find((p) => Math.abs(p.r - head.r) + Math.abs(p.c - head.c) === 1);
        if (!older) continue;
        localStorage.clear();
        seed(5, fx, n);
        mount();
        fireEvent.keyDown(board(), { key: keyFor(head, older) });
        expect(stored()[5].current?.path).toHaveLength(n);
        return;
      }
    }
    throw new Error('no fixture with a self-adjacent head found');
  });

  it('Backspace truncates by one, down to an empty path', () => {
    const fx = fixture(5);
    seed(5, fx, 2);
    mount();
    fireEvent.keyDown(board(), { key: 'Backspace' });
    expect(stored()[5].current?.path).toHaveLength(1);
    fireEvent.keyDown(board(), { key: 'Backspace' });
    expect(stored()[5].current?.path).toHaveLength(0);
    fireEvent.keyDown(board(), { key: 'Backspace' });
    expect(stored()[5].current?.path).toHaveLength(0);
  });

  it('an arrow on an empty path starts it at 1', () => {
    const fx = fixture(5);
    seed(5, fx, 0);
    mount();
    fireEvent.keyDown(board(), { key: 'ArrowRight' });
    expect(onPath(fx.solution[0])).toBe(true);
    expect(stored()[5].current?.path).toHaveLength(1);
  });

  it('keeps arrows working after a click dropped focus to body', () => {
    const fx = fixture(5);
    seed(5, fx, 0);
    mount();
    (document.activeElement as HTMLElement).blur();
    const ev = createEvent.keyDown(document.body, { key: 'ArrowRight' });
    fireEvent(document.body, ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(onPath(fx.solution[0])).toBe(true);
    expect(document.activeElement).toBe(board());
  });

  it('an arrow off the grid does nothing', () => {
    const fx = fixture(5);
    seed(5, fx, 1);
    mount();
    const head = fx.solution[0];
    const key = head.r === 0 ? 'ArrowUp' : head.r === 4 ? 'ArrowDown' : head.c === 0 ? 'ArrowLeft' : head.c === 4 ? 'ArrowRight' : null;
    if (key === null) return;
    fireEvent.keyDown(board(), { key });
    expect(stored()[5].current?.path).toHaveLength(1);
  });

  it.each([{ metaKey: true }, { ctrlKey: true }, { altKey: true }])('ignores a key with %o held', (mod) => {
    const fx = fixture(5);
    seed(5, fx, 2);
    mount();
    const ev = createEvent.keyDown(board(), { key: 'Backspace', ...mod });
    fireEvent(board(), ev);
    expect(stored()[5].current?.path).toHaveLength(2);
    expect(ev.defaultPrevented).toBe(false);
  });

  it('ignores keys pressed while focus is outside the board', () => {
    const fx = fixture(5);
    seed(5, fx, 2);
    mount();
    fireEvent.keyDown(document.body, { key: 'Backspace' });
    expect(stored()[5].current?.path).toHaveLength(2);
  });

  it('prevents page scrolling on arrows and Backspace, and leaves Tab alone', () => {
    const fx = fixture(5);
    seed(5, fx, 2);
    mount();
    const down = createEvent.keyDown(board(), { key: 'ArrowDown' });
    fireEvent(board(), down);
    expect(down.defaultPrevented).toBe(true);
    const tab = createEvent.keyDown(board(), { key: 'Tab' });
    fireEvent(board(), tab);
    expect(tab.defaultPrevented).toBe(false);
  });

  it('has a focusable board that is focused on arrival', () => {
    mount();
    expect(board().getAttribute('tabindex')).toBe('0');
    expect(document.activeElement).toBe(board());
  });
});

describe('PathwayPage sizes', () => {
  it('offers 5x5, 6x6 and 7x7 and marks the current one', () => {
    mount();
    expect(screen.getByRole('button', { name: '5×5' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: '6×6' }).getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByRole('button', { name: '7×7' })).toBeTruthy();
  });

  it('switching size shows that size and keeps the other size progress stored', () => {
    const f5 = fixture(5);
    const f6 = fixture(6, 3);
    writeGameSlot('u1', 'pathway', {
      ...EMPTY_SLOT_PATHWAY,
      5: { solved: 0, bestMs: null, current: { puzzle: f5.puzzle, path: f5.solution.slice(0, 4), elapsedMs: 1000 } },
      6: { solved: 0, bestMs: null, current: { puzzle: f6.puzzle, path: f6.solution.slice(0, 2), elapsedMs: 2000 } },
    } satisfies SlotPathway);
    mount();
    expect(screen.getAllByRole('button', { name: /^Row \d+, column \d+/ })).toHaveLength(25);
    fireEvent.click(screen.getByRole('button', { name: '6×6' }));
    expect(screen.getAllByRole('button', { name: /^Row \d+, column \d+/ })).toHaveLength(36);
    expect(onPath(f6.solution[1])).toBe(true);
    expect(onPath(f6.solution[2])).toBe(false);
    const slot = stored();
    expect(slot[5].current?.path).toEqual(f5.solution.slice(0, 4));
    expect(slot[6].current?.path).toEqual(f6.solution.slice(0, 2));
    fireEvent.click(screen.getByRole('button', { name: '5×5' }));
    expect(onPath(f5.solution[3])).toBe(true);
  });
});

describe('PathwayPage solving', () => {
  it('announces Solved with the time, counts it, records the best time and stops the clock', () => {
    const fx = fixture(5);
    seed(5, fx, 24, { elapsedMs: 65_000, bestMs: null });
    mount();
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    fireEvent.click(cellAt(fx.solution[24]));
    expect(screen.getByRole('status').textContent).toMatch(/Solved in 1:07/);
    const slot = stored()[5];
    expect(slot.solved).toBe(1);
    expect(slot.bestMs).toBe(67_000);
    expect(slot.current?.elapsedMs).toBe(67_000);
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(screen.getByRole('timer').textContent).toBe('1:07');
    expect(stored()[5].solved).toBe(1);
  });

  it('keeps the best time when the new one is slower, replaces it when faster', () => {
    const fx = fixture(5);
    seed(5, fx, 24, { elapsedMs: 50_000, bestMs: 10_000, solved: 3 });
    mount();
    fireEvent.click(cellAt(fx.solution[24]));
    expect(stored()[5]).toMatchObject({ solved: 4, bestMs: 10_000 });
    cleanup();
    localStorage.clear();
    seed(5, fx, 24, { elapsedMs: 5000, bestMs: 10_000, solved: 3 });
    mount();
    fireEvent.click(cellAt(fx.solution[24]));
    expect(stored()[5]).toMatchObject({ solved: 4, bestMs: 5000 });
    expect(screen.getByRole('status').textContent).toMatch(/New best/);
  });

  it('does not count the same puzzle twice when the solved board is reloaded or edited', () => {
    const fx = fixture(5);
    seed(5, fx, 24, { elapsedMs: 1000 });
    const first = mount();
    fireEvent.click(cellAt(fx.solution[24]));
    first.unmount();
    mount();
    expect(screen.getByRole('status').textContent).toMatch(/Solved in/);
    fireEvent.keyDown(board(), { key: 'Backspace' });
    expect(stored()[5].solved).toBe(1);
    expect(stored()[5].current?.path).toHaveLength(25);
  });

  it('shows the solved count and best time of the current size', () => {
    seed(5, fixture(5), 0, { solved: 2, bestMs: 83_000 });
    mount();
    expect(screen.getByText(/Solved/).textContent).toMatch(/2/);
    expect(screen.getByText(/Best/).textContent).toMatch(/1:23/);
  });

  it('"Next puzzle" and "New game" replace only the current size', () => {
    const f5 = fixture(5);
    const f6 = fixture(6, 3);
    writeGameSlot('u1', 'pathway', {
      ...EMPTY_SLOT_PATHWAY,
      5: { solved: 1, bestMs: 9000, current: { puzzle: f5.puzzle, path: f5.solution.slice(0, 3), elapsedMs: 4000 } },
      6: { solved: 0, bestMs: null, current: { puzzle: f6.puzzle, path: f6.solution.slice(0, 2), elapsedMs: 2000 } },
    } satisfies SlotPathway);
    vi.spyOn(Math, 'random').mockReturnValue(0.123);
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'New game' }));
    const slot = stored();
    expect(slot[5].current?.path).toHaveLength(0);
    expect(slot[5].current?.elapsedMs).toBe(0);
    expect(slot[5].solved).toBe(1);
    expect(slot[5].bestMs).toBe(9000);
    expect(JSON.stringify(slot[5].current?.puzzle.numbers)).not.toBe(JSON.stringify(f5.puzzle.numbers));
    expect(slot[6].current?.path).toEqual(f6.solution.slice(0, 2));
    expect(screen.getByRole('timer').textContent).toBe('0:00');
  });
});

describe('PathwayPage timer and persistence', () => {
  it('shows the elapsed time and advances it', () => {
    seed(5, fixture(5), 0, { elapsedMs: 59_000 });
    mount();
    expect(screen.getByRole('timer').textContent).toBe('0:59');
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByRole('timer').textContent).toBe('1:01');
  });

  it('restores the path and elapsed time on remount', () => {
    const fx = fixture(5);
    seed(5, fx, 0);
    const first = mount();
    fireEvent.click(cellAt(fx.solution[0]));
    fireEvent.click(cellAt(fx.solution[1]));
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    first.unmount();
    expect(stored()[5].current?.elapsedMs).toBeGreaterThanOrEqual(3000);
    mount();
    expect(onPath(fx.solution[1])).toBe(true);
    expect(screen.getByRole('timer').textContent).toBe('0:03');
  });

  it('saves the elapsed time while running, but not on every tick', () => {
    seed(5, fixture(5), 0, { elapsedMs: 1000 });
    mount();
    const before = localStorage.getItem(gamesKey('u1'));
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(localStorage.getItem(gamesKey('u1'))).toBe(before);
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(stored()[5].current?.elapsedMs).toBeGreaterThanOrEqual(20_000);
  });

  it('starts fresh from a corrupt slot without touching the other games', () => {
    localStorage.setItem(gamesKey('u1'), JSON.stringify({ pathway: { 5: 'garbage' }, '2048': { best: 77, current: null } }));
    mount();
    expect(screen.getAllByRole('button', { name: /^Row \d+, column \d+/ })).toHaveLength(25);
    expect(JSON.parse(localStorage.getItem(gamesKey('u1')) ?? '{}')['2048']).toEqual({ best: 77, current: null });
  });

  it('works in memory when storage throws', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    expect(() => mount()).not.toThrow();
    const one = screen.getAllByRole('button', { name: /number 1$/ })[0];
    fireEvent.click(one);
    expect(one.getAttribute('aria-label')).toMatch(/on path/);
  });

  it('an account switch on the open page saves the old game under the old account only', () => {
    const fx = fixture(5);
    seed(5, fx, 3, { elapsedMs: 2000 });
    const view = mount();
    act(() => {
      vi.advanceTimersByTime(1500);
    });
    userId = 'u2';
    view.rerender(
      <MemoryRouter>
        <PathwayPage />
      </MemoryRouter>,
    );
    // u1 keeps its path and gains the time played; u2 gets none of u1's puzzle.
    expect(stored()[5].current?.path).toEqual(fx.solution.slice(0, 3));
    expect(stored()[5].current?.elapsedMs).toBeGreaterThanOrEqual(3500);
    const u2 = readGameSlot('u2', 'pathway', parseSlotPathway, EMPTY_SLOT_PATHWAY)[5].current;
    expect(u2?.puzzle).not.toEqual(fx.puzzle);
    expect(screen.queryAllByRole('button', { name: /on path/ })).toHaveLength(0);
    // A later tick of the old board's save timer must not write anything for either account.
    const before = [localStorage.getItem(gamesKey('u1')), localStorage.getItem(gamesKey('u2'))];
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(localStorage.getItem(gamesKey('u1'))).toBe(before[0]);
    expect(localStorage.getItem(gamesKey('u2'))).toBe(before[1]);
  });

  it('keeps accounts apart', () => {
    const fx = fixture(5);
    seed(5, fx, 3);
    userId = 'u2';
    mount();
    expect(screen.queryAllByRole('button', { name: /on path/ })).toHaveLength(0);
  });
});

describe('PathwayPage first render', () => {
  it('renders the frame and a board on the server render (generation is not awaited)', () => {
    const html = renderToString(
      <StaticRouter location="/games/pathway">
        <PathwayPage />
      </StaticRouter>,
    );
    expect(html).toContain('Pathway');
    expect(html).toContain('Row 1, column 1');
  });
});

describe('PathwayPage clock start', () => {
  it('shows 0:00 and holds it until the first cell is placed', () => {
    const fx = fixture(5);
    seed(5, fx, 0);
    mount();
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByRole('timer').textContent).toBe('0:00');
    fireEvent.click(cellAt(fx.solution[0]));
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(screen.getByRole('timer').textContent).toBe('0:03');
  });

  it('keeps running on open when a restored puzzle already has elapsed time', () => {
    seed(5, fixture(5), 0, { elapsedMs: 5000 });
    mount();
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByRole('timer').textContent).toBe('0:07');
  });

  it('starts again from 0:00 after New game', () => {
    const fx = fixture(5);
    seed(5, fx, 3, { elapsedMs: 9000 });
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'New game' }));
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(screen.getByRole('timer').textContent).toBe('0:00');
  });
});

describe('PathwayPage opening size', () => {
  const pressed = () => SIZE_LABELS.find((l) => screen.getByRole('button', { name: l }).getAttribute('aria-pressed') === 'true');
  const SIZE_LABELS = ['5×5', '6×6', '7×7'];

  it('opens on 5x5 when nothing is in progress', () => {
    mount();
    expect(pressed()).toBe('5×5');
  });

  it('opens on the first size with at least one move, in display order', () => {
    const f6 = fixture(6);
    const f7 = fixture(7);
    writeGameSlot('u1', 'pathway', {
      ...EMPTY_SLOT_PATHWAY,
      6: { solved: 0, bestMs: null, current: { puzzle: f6.puzzle, path: [], elapsedMs: 0 } },
      7: { solved: 0, bestMs: null, current: { puzzle: f7.puzzle, path: f7.solution.slice(0, 4), elapsedMs: 1000 } },
    } satisfies SlotPathway);
    mount();
    expect(pressed()).toBe('7×7');
  });

  it('prefers 5x5 when it and a larger size both have moves, and skips a solved puzzle', () => {
    const f5 = fixture(5);
    const f6 = fixture(6);
    writeGameSlot('u1', 'pathway', {
      ...EMPTY_SLOT_PATHWAY,
      5: { solved: 1, bestMs: 5000, current: { puzzle: f5.puzzle, path: f5.solution, elapsedMs: 5000 } },
      6: { solved: 0, bestMs: null, current: { puzzle: f6.puzzle, path: f6.solution.slice(0, 2), elapsedMs: 100 } },
    } satisfies SlotPathway);
    mount();
    expect(pressed()).toBe('6×6');
  });
});

describe('PathwayPage how-to-play', () => {
  it('names both ways to undo: Backspace and a click on an earlier cell', () => {
    seed(5, fixture(5), 0);
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'How to play' }));
    const rules = screen.getByRole('dialog', { name: 'How to play Pathway' }).textContent ?? '';
    expect(rules).toMatch(/Backspace or a click on an earlier cell/);
    expect(document.body.textContent).toMatch(/Backspace or a click on an earlier cell undoes/);
  });

  it('opens the rules, ignores game keys while open, and Escape returns focus to the trigger', () => {
    const fx = fixture(5);
    seed(5, fx, 0);
    mount();
    const trigger = screen.getByRole('button', { name: 'How to play' });
    trigger.focus();
    fireEvent.click(trigger);
    expect(screen.getByRole('dialog', { name: 'How to play Pathway' })).toBeTruthy();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'ArrowRight' });
    expect(screen.queryAllByRole('button', { name: /on path/ })).toHaveLength(0);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});

describe('PathwayPage end game', () => {
  const mountRouted = () =>
    render(
      <MemoryRouter initialEntries={['/games/pathway']}>
        <Routes>
          <Route path="/games" element={<p>Hub page</p>} />
          <Route path="/games/pathway" element={<PathwayPage />} />
        </Routes>
      </MemoryRouter>,
    );
  const f5 = fixture(5);
  const f6 = fixture(6);
  const seedTwo = (path5: number) =>
    writeGameSlot('u1', 'pathway', {
      ...EMPTY_SLOT_PATHWAY,
      5: { solved: 2, bestMs: 7000, current: { puzzle: f5.puzzle, path: f5.solution.slice(0, path5), elapsedMs: 3000 } },
      6: { solved: 1, bestMs: 9000, current: { puzzle: f6.puzzle, path: f6.solution.slice(0, 4), elapsedMs: 500 } },
    } satisfies SlotPathway);

  it('asks first when there are moves, then clears only this size and goes to the hub', () => {
    seedTwo(3);
    mountRouted();
    fireEvent.click(screen.getByRole('button', { name: 'End game' }));
    expect(screen.getByText('End this game?')).toBeTruthy();
    expect(stored()[5].current).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'End game' }));
    expect(screen.getByText('Hub page')).toBeTruthy();
    expect(stored()[5].current).toBeNull();
    expect(stored()[5].solved).toBe(2);
    expect(stored()[5].bestMs).toBe(7000);
    expect(stored()[6].current?.path).toHaveLength(4);
    expect(stored()[6].solved).toBe(1);
  });

  it('does not write the abandoned game back when the page unmounts', () => {
    seedTwo(3);
    const view = mountRouted();
    fireEvent.click(screen.getByRole('button', { name: 'End game' }));
    fireEvent.click(screen.getByRole('button', { name: 'End game' }));
    view.unmount();
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(stored()[5].current).toBeNull();
  });

  it('a fresh puzzle opens at 0:00 after ending', () => {
    seedTwo(3);
    mountRouted();
    fireEvent.click(screen.getByRole('button', { name: 'End game' }));
    fireEvent.click(screen.getByRole('button', { name: 'End game' }));
    cleanup();
    seedTwo(0);
    writeGameSlot('u1', 'pathway', { ...stored(), 5: { ...stored()[5], current: null } } satisfies SlotPathway);
    render(
      <MemoryRouter>
        <PathwayPage />
      </MemoryRouter>,
    );
    expect(screen.getByRole('timer').textContent).toBe('0:00');
  });

  it('ends at once, without asking, when no move was made', () => {
    seedTwo(0);
    writeGameSlot('u1', 'pathway', { ...stored(), 6: { ...stored()[6], current: null } } satisfies SlotPathway);
    mountRouted();
    fireEvent.click(screen.getByRole('button', { name: 'End game' }));
    expect(screen.queryByText('End this game?')).toBeNull();
    expect(screen.getByText('Hub page')).toBeTruthy();
    expect(stored()[5].current).toBeNull();
    expect(stored()[5].solved).toBe(2);
  });

  it('Escape cancels, nothing changes, and game keys do nothing while the confirm shows', () => {
    seedTwo(3);
    mountRouted();
    fireEvent.click(screen.getByRole('button', { name: 'End game' }));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Backspace' });
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'ArrowRight' });
    expect(stored()[5].current?.path).toHaveLength(3);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(screen.queryByText('End this game?')).toBeNull();
    expect(screen.queryByText('Hub page')).toBeNull();
    expect(stored()[5].current?.path).toHaveLength(3);
  });

  it('mentions End game in the how-to-play lines', () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'How to play' }));
    expect(screen.getByRole('dialog').textContent).toMatch(/End game/);
  });
});

describe('PathwayPage explains itself', () => {
  const c = (r: number, col: number): Cell => ({ r, c: col });
  /** Numbers 1 at (0,0), 2 at (2,2) and 3 right next to the 1, at (0,1). */
  const trap = {
    puzzle: { size: 5 as const, numbers: [{ r: 0, c: 0, n: 1 }, { r: 2, c: 2, n: 2 }, { r: 0, c: 1, n: 3 }] },
    solution: [c(0, 0)],
  };
  /** Two checkpoints: the highest one (2) is two steps from the 1. */
  const short = {
    puzzle: { size: 5 as const, numbers: [{ r: 0, c: 0, n: 1 }, { r: 0, c: 2, n: 2 }] },
    solution: [c(0, 0), c(0, 1), c(0, 2), c(0, 3), c(0, 4)],
  };
  const live = () => screen.getByRole('status');
  const press = (key: string) => fireEvent.keyDown(board(), { key });

  it('shows the next number and the cells left from the start', () => {
    seed(5, short, 0);
    mount();
    expect(screen.getByText('Next: 1 · 25 cells left')).toBeTruthy();
  });

  it('keeps the line live as the path grows and shrinks', () => {
    seed(5, short, 1);
    mount();
    expect(screen.getByText('Next: 2 · 24 cells left')).toBeTruthy();
    press('ArrowRight');
    press('ArrowRight');
    expect(screen.getByText('All numbers reached · 22 cells left')).toBeTruthy();
    press('Backspace');
    expect(screen.getByText('Next: 2 · 23 cells left')).toBeTruthy();
  });

  it('says to start on 1 when a click lands anywhere else', () => {
    seed(5, trap, 0);
    mount();
    fireEvent.click(cell(3, 3));
    expect(live().textContent).toBe('Start on the number 1');
    expect(cell(3, 3).hasAttribute('data-rejected')).toBe(true);
    expect(onPath(c(3, 3))).toBe(false);
  });

  it('says which number comes first when a later one is stepped on early', () => {
    seed(5, trap, 1);
    mount();
    fireEvent.click(cell(0, 1));
    expect(live().textContent).toBe('Reach 2 before 3');
    expect(cell(0, 1).hasAttribute('data-rejected')).toBe(true);
    expect(onPath(c(0, 1))).toBe(false);
  });

  it('explains a keyboard step into a number out of order', () => {
    seed(5, trap, 1);
    mount();
    press('ArrowRight');
    expect(live().textContent).toBe('Reach 2 before 3');
  });

  it('explains a keyboard step off the board and into the path', () => {
    // The path curls back: head at (1,0), with the 1 at (0,0) two cells behind it.
    seed(5, { puzzle: short.puzzle, solution: [c(0, 0), c(0, 1), c(1, 1), c(1, 0)] }, 4);
    mount();
    press('ArrowUp');
    expect(live().textContent).toBe('That cell is already on your path');
    press('ArrowLeft');
    expect(live().textContent).toBe('That is the edge of the board');
  });

  it('explains a click on a cell that does not touch the end of the path', () => {
    seed(5, short, 1);
    mount();
    fireEvent.click(cell(3, 3));
    expect(live().textContent).toBe('Pick a cell next to the end of your path');
  });

  it('clears the reason and the shake after a few seconds, and on the next good step', () => {
    seed(5, trap, 1);
    mount();
    fireEvent.click(cell(0, 1));
    expect(live().textContent).toBe('Reach 2 before 3');
    act(() => {
      vi.advanceTimersByTime(4500);
    });
    expect(live().textContent).toBe('');
    expect(cell(0, 1).hasAttribute('data-rejected')).toBe(false);
    fireEvent.click(cell(0, 1));
    expect(live().textContent).toBe('Reach 2 before 3');
    press('ArrowDown');
    expect(live().textContent).toBe('');
  });

  it('flags the empty cells once the highest number is reached with cells left', () => {
    seed(5, short, 3);
    mount();
    expect(live().textContent).toBe('Every number is reached, but cells are still empty — the path must cover every cell');
    expect(live().getAttribute('data-tone')).toBe('warn');
    expect(cell(4, 4).hasAttribute('data-open')).toBe(true);
    expect(cell(0, 1).hasAttribute('data-open')).toBe(false);
  });

  it('keeps the empty-cell reminder word for word while the path goes on, so moves are not read out', () => {
    seed(5, short, 3);
    mount();
    const before = live().textContent;
    press('ArrowRight');
    expect(onPath(c(0, 3))).toBe(true);
    expect(screen.getByText('All numbers reached · 21 cells left')).toBeTruthy();
    expect(live().textContent).toBe(before);
  });

  it('says there is no move when the head is boxed in, even with every number reached', () => {
    // 1 at (1,0) and 2 at (1,1), both reached; the head at (0,0) touches only the path and the border.
    writeGameSlot('u1', 'pathway', {
      ...EMPTY_SLOT_PATHWAY,
      5: {
        solved: 0,
        bestMs: null,
        current: {
          puzzle: { size: 5, numbers: [{ r: 1, c: 0, n: 1 }, { r: 1, c: 1, n: 2 }] },
          path: [c(1, 0), c(1, 1), c(0, 1), c(0, 0)],
          elapsedMs: 0,
        },
      },
    });
    mount();
    expect(live().textContent).toBe('No move from here — press Backspace or click an earlier cell to undo');
  });

  it('paints a refused step as a warning and a plain state as information', () => {
    seed(5, trap, 1);
    mount();
    expect(live().getAttribute('data-tone')).toBe('info');
    fireEvent.click(cell(0, 1));
    expect(live().getAttribute('data-tone')).toBe('warn');
    act(() => {
      vi.advanceTimersByTime(4500);
    });
    expect(live().getAttribute('data-tone')).toBe('info');
  });

  it('drops the empty-cell warning as soon as the path steps back below the highest number', () => {
    seed(5, short, 3);
    mount();
    press('Backspace');
    expect(live().textContent).toBe('');
    expect(cell(4, 4).hasAttribute('data-open')).toBe(false);
  });

  it('marks the head of the path and the next number to reach', () => {
    seed(5, short, 2);
    mount();
    expect(cell(0, 1).hasAttribute('data-head')).toBe(true);
    expect(cell(0, 0).hasAttribute('data-head')).toBe(false);
    const nextDisc = cell(0, 2).querySelector('.pw__disc');
    expect(nextDisc?.hasAttribute('data-next')).toBe(true);
    expect(cell(0, 0).querySelector('.pw__disc')?.hasAttribute('data-next')).toBe(false);
  });

  it('says when the head has no way on', () => {
    // Head at (1,0): the path is behind it on two sides, the border on the third and the number 3 on
    // the fourth, which may not be taken before 2.
    writeGameSlot('u1', 'pathway', {
      ...EMPTY_SLOT_PATHWAY,
      5: {
        solved: 0,
        bestMs: null,
        current: {
          puzzle: { size: 5, numbers: [{ r: 0, c: 0, n: 1 }, { r: 4, c: 4, n: 2 }, { r: 2, c: 0, n: 3 }] },
          path: [c(0, 0), c(0, 1), c(1, 1), c(1, 0)],
          elapsedMs: 0,
        },
      },
    });
    mount();
    expect(live().textContent).toBe('No move from here — press Backspace or click an earlier cell to undo');
    press('Backspace');
    expect(live().textContent).toBe('');
  });
});
