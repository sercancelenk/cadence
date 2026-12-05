import { act, cleanup, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { StaticRouter } from 'react-router-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let userId = 'u1';
vi.mock('../../../providers/AccountContext', () => ({ useAccount: () => ({ user: userId ? { id: userId } : null }) }));

import { gamesKey, readGameSlot, writeGameSlot } from '../gamesStorage';
import { EMPTY_SLOT_SUDOKU, generateSudoku, parseSlotSudoku, shapeOf, type SlotSudoku } from './engine';
import { SudokuPage } from './SudokuPage';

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

/** A solved 6x6 grid (2x3 boxes) and the matching puzzle with a handful of givens. */
const SOLUTION_MINI = [
  1, 2, 3, 4, 5, 6,
  4, 5, 6, 1, 2, 3,
  2, 3, 1, 5, 6, 4,
  5, 6, 4, 2, 3, 1,
  3, 1, 2, 6, 4, 5,
  6, 4, 5, 3, 1, 2,
];
const GIVEN_IDX = [0, 7, 14, 21, 28, 35, 10, 3];
const miniGivens = () => SOLUTION_MINI.map((v, i) => (GIVEN_IDX.includes(i) ? v : 0));

type Progress = { values?: number[]; notes?: number[][]; elapsedMs?: number; solved?: number; bestMs?: number | null };
function seedMini(p: Progress = {}) {
  const givens = miniGivens();
  const slot: SlotSudoku = {
    ...EMPTY_SLOT_SUDOKU,
    mini: {
      solved: p.solved ?? 0,
      bestMs: p.bestMs ?? null,
      current: {
        puzzle: { variant: 'mini', givens },
        values: p.values ?? givens,
        notes: p.notes ?? givens.map(() => []),
        elapsedMs: p.elapsedMs ?? 0,
      },
    },
  };
  writeGameSlot('u1', 'sudoku', slot);
}

const stored = () => readGameSlot('u1', 'sudoku', parseSlotSudoku, EMPTY_SLOT_SUDOKU);
const mount = () =>
  render(
    <MemoryRouter>
      <SudokuPage />
    </MemoryRouter>,
  );
const board = () => screen.getByRole('group', { name: /Sudoku board/ });
const cell = (r: number, c: number) => screen.getByRole('button', { name: new RegExp(`^Row ${r + 1}, column ${c + 1}(,|$)`) });
const cellAt = (i: number, size = 6) => cell(Math.floor(i / size), i % size);
const pad = () => screen.getByRole('group', { name: /Digits/ });
const padKey = (d: number | string) => within(pad()).getByRole('button', { name: new RegExp(`^${d}(,|$)`) });
const ready = async () => {
  await screen.findByRole('group', { name: /Sudoku board/ });
  await waitFor(() => expect(screen.queryByRole('group', { name: /Sudoku board/ })?.getAttribute('aria-busy')).not.toBe('true'));
};
const select = (i: number) => fireEvent.click(cellAt(i));

// Empty (non-given) cells in the mini fixture, in order.
const EMPTY_IDX = SOLUTION_MINI.map((_, i) => i).filter((i) => !GIVEN_IDX.includes(i));

beforeEach(() => {
  localStorage.clear();
  userId = 'u1';
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('SudokuPage variants', () => {
  it('offers Mini, Easy, Medium and Hard and marks the current one', async () => {
    seedMini();
    mount();
    await ready();
    expect(screen.getByRole('button', { name: 'Mini' }).getAttribute('aria-pressed')).toBe('true');
    for (const name of ['Easy', 'Medium', 'Hard']) expect(screen.getByRole('button', { name })).toBeTruthy();
  });

  it('each variant keeps its own puzzle in progress', async () => {
    seedMini({ values: miniGivens().map((v, i) => (i === EMPTY_IDX[0] ? SOLUTION_MINI[i] : v)) });
    const easy = generateSudoku('easy', seeded(5));
    const slot = stored();
    writeGameSlot('u1', 'sudoku', {
      ...slot,
      easy: { solved: 0, bestMs: null, current: { puzzle: easy, values: easy.givens, notes: easy.givens.map(() => []), elapsedMs: 0 } },
    } satisfies SlotSudoku);
    mount();
    await ready();
    expect(screen.getAllByRole('button', { name: /^Row \d+, column \d+/ })).toHaveLength(36);
    fireEvent.click(screen.getByRole('button', { name: 'Easy' }));
    await ready();
    expect(screen.getAllByRole('button', { name: /^Row \d+, column \d+/ })).toHaveLength(81);
    fireEvent.click(screen.getByRole('button', { name: 'Mini' }));
    await ready();
    expect(cellAt(EMPTY_IDX[0]).getAttribute('aria-label')).toMatch(new RegExp(`, ${SOLUTION_MINI[EMPTY_IDX[0]]}$`));
    expect(stored().easy.current?.puzzle.givens).toEqual(easy.givens);
  });
});

describe('SudokuPage first render', () => {
  it('renders the frame and a busy board before any puzzle exists', () => {
    const html = renderToString(
      <StaticRouter location="/games/sudoku">
        <SudokuPage />
      </StaticRouter>,
    );
    expect(html).toContain('Sudoku');
    expect(html).toContain('aria-busy="true"');
    expect(html).not.toMatch(/Row 1, column 1, \d/);
  });

  it('generates the puzzle after the first paint and stores it', async () => {
    mount();
    expect(screen.getByRole('heading', { name: 'Sudoku' })).toBeTruthy();
    await ready();
    expect(screen.getAllByRole('button', { name: /^Row \d+, column \d+/ })).toHaveLength(36);
    const cur = stored().mini.current;
    expect(cur).not.toBeNull();
    expect(cur?.puzzle.givens).toHaveLength(36);
  });
});

describe('SudokuPage selection and keyboard', () => {
  it('keeps arrows working on the selected cell after a click dropped focus to body', async () => {
    seedMini();
    mount();
    await ready();
    select(EMPTY_IDX[0]); // row 0, column 1
    (document.activeElement as HTMLElement).blur();
    const ev = createEvent.keyDown(document.body, { key: 'ArrowRight' });
    fireEvent(document.body, ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(cell(0, 2).getAttribute('aria-current')).toBe('true');
    expect(document.activeElement).toBe(cell(0, 2));
  });

  it('starts from the first cell, like the board does, when an arrow lands on body with no cell selected', async () => {
    seedMini();
    mount();
    await ready();
    const ev = createEvent.keyDown(document.body, { key: 'ArrowRight' });
    fireEvent(document.body, ev);
    expect(ev.defaultPrevented).toBe(true);
    // The board's own handler starts from cell 0: one step right selects row 0, column 1.
    expect(cell(0, 1).getAttribute('aria-current')).toBe('true');
    expect(document.activeElement).toBe(cell(0, 1));
  });

  it('does the same from a first arrow pressed on the board with no cell selected', async () => {
    seedMini();
    mount();
    await ready();
    fireEvent.keyDown(cell(0, 0), { key: 'ArrowDown' });
    expect(cell(1, 0).getAttribute('aria-current')).toBe('true');
  });

  it('selects a cell on click and moves the selection with arrows, stopping at the edges', async () => {
    seedMini();
    mount();
    await ready();
    select(EMPTY_IDX[0]); // index 1: row 0, column 1
    expect(cell(0, 1).getAttribute('aria-current')).toBe('true');
    fireEvent.keyDown(cell(0, 1), { key: 'ArrowUp' });
    expect(cell(0, 1).getAttribute('aria-current')).toBe('true');
    fireEvent.keyDown(cell(0, 1), { key: 'ArrowRight' });
    expect(cell(0, 2).getAttribute('aria-current')).toBe('true');
    fireEvent.keyDown(cell(0, 2), { key: 'ArrowDown' });
    expect(cell(1, 2).getAttribute('aria-current')).toBe('true');
    fireEvent.keyDown(cell(1, 2), { key: 'ArrowLeft' });
    fireEvent.keyDown(cell(1, 1), { key: 'ArrowLeft' });
    fireEvent.keyDown(cell(1, 0), { key: 'ArrowLeft' });
    expect(cell(1, 0).getAttribute('aria-current')).toBe('true');
    for (let i = 0; i < 8; i += 1) fireEvent.keyDown(document.activeElement ?? board(), { key: 'ArrowDown' });
    expect(cell(5, 0).getAttribute('aria-current')).toBe('true');
    for (let i = 0; i < 8; i += 1) fireEvent.keyDown(document.activeElement ?? board(), { key: 'ArrowRight' });
    expect(cell(5, 5).getAttribute('aria-current')).toBe('true');
  });

  it('moves DOM focus with the selection (roving tabindex)', async () => {
    seedMini();
    mount();
    await ready();
    select(EMPTY_IDX[0]);
    fireEvent.keyDown(cell(0, 1), { key: 'ArrowRight' });
    expect(document.activeElement).toBe(cell(0, 2));
    expect(cell(0, 2).getAttribute('tabindex')).toBe('0');
    expect(cell(0, 1).getAttribute('tabindex')).toBe('-1');
  });

  it('digits 1..size set the value; a digit above the size does nothing', async () => {
    seedMini();
    mount();
    await ready();
    select(EMPTY_IDX[0]);
    fireEvent.keyDown(cell(0, 1), { key: '7' });
    expect(cellAt(1).getAttribute('aria-label')).toBe('Row 1, column 2, empty');
    fireEvent.keyDown(cell(0, 1), { key: '2' });
    expect(cellAt(1).getAttribute('aria-label')).toMatch(/, 2$/);
    expect(stored().mini.current?.values[1]).toBe(2);
  });

  it.each(['Backspace', 'Delete', '0'])('%s clears the selected cell', async (key) => {
    seedMini({ values: miniGivens().map((v, i) => (i === 1 ? 2 : v)) });
    mount();
    await ready();
    select(1);
    fireEvent.keyDown(cell(0, 1), { key });
    expect(stored().mini.current?.values[1]).toBe(0);
  });

  it('never changes a given cell', async () => {
    seedMini();
    mount();
    await ready();
    select(0);
    fireEvent.keyDown(cell(0, 0), { key: '5' });
    fireEvent.keyDown(cell(0, 0), { key: 'Backspace' });
    expect(stored().mini.current?.values[0]).toBe(SOLUTION_MINI[0]);
    expect(cellAt(0).getAttribute('aria-label')).toMatch(/given/);
  });

  it.each([{ metaKey: true }, { ctrlKey: true }, { altKey: true }])('ignores a key with %o held', async (mod) => {
    seedMini();
    mount();
    await ready();
    select(1);
    const ev = createEvent.keyDown(cell(0, 1), { key: '2', ...mod });
    fireEvent(cell(0, 1), ev);
    expect(stored().mini.current?.values[1]).toBe(0);
    expect(ev.defaultPrevented).toBe(false);
  });

  it('ignores keys pressed while focus is outside the board', async () => {
    seedMini();
    mount();
    await ready();
    select(1);
    fireEvent.keyDown(document.body, { key: '2' });
    expect(stored().mini.current?.values[1]).toBe(0);
  });

  it('prevents scrolling on arrows and digits, and leaves Tab alone', async () => {
    seedMini();
    mount();
    await ready();
    select(1);
    const down = createEvent.keyDown(cell(0, 1), { key: 'ArrowDown' });
    fireEvent(cell(0, 1), down);
    expect(down.defaultPrevented).toBe(true);
    const tab = createEvent.keyDown(cell(1, 1), { key: 'Tab' });
    fireEvent(cell(1, 1), tab);
    expect(tab.defaultPrevented).toBe(false);
  });

  it('does not treat a press on a digit button as a board keystroke', async () => {
    seedMini();
    mount();
    await ready();
    select(1);
    fireEvent.keyDown(padKey(3), { key: 'ArrowRight' });
    expect(cell(0, 1).getAttribute('aria-current')).toBe('true');
  });
});

describe('SudokuPage notes and digit row', () => {
  it('the digit row sets a value and clears it with the Clear key', async () => {
    seedMini();
    mount();
    await ready();
    select(1);
    fireEvent.click(padKey(4));
    expect(stored().mini.current?.values[1]).toBe(4);
    fireEvent.click(screen.getByRole('button', { name: 'Clear cell' }));
    expect(stored().mini.current?.values[1]).toBe(0);
  });

  it('with Notes on, digits toggle pencil marks instead of setting a value', async () => {
    seedMini();
    mount();
    await ready();
    select(1);
    const notes = screen.getByRole('button', { name: 'Notes' });
    expect(notes.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(notes);
    expect(notes.getAttribute('aria-pressed')).toBe('true');
    fireEvent.keyDown(cell(0, 1), { key: '3' });
    fireEvent.keyDown(cell(0, 1), { key: '5' });
    expect(stored().mini.current?.values[1]).toBe(0);
    expect(stored().mini.current?.notes[1]).toEqual([3, 5]);
    expect(cellAt(1).getAttribute('aria-label')).toMatch(/notes 3, 5/);
    fireEvent.keyDown(cell(0, 1), { key: '3' });
    expect(stored().mini.current?.notes[1]).toEqual([5]);
    fireEvent.click(padKey(6));
    expect(stored().mini.current?.notes[1]).toEqual([5, 6]);
  });

  it('setting a value clears that cell notes', async () => {
    seedMini({ notes: miniGivens().map((_, i) => (i === 1 ? [2, 4] : [])) });
    mount();
    await ready();
    select(1);
    fireEvent.keyDown(cell(0, 1), { key: '2' });
    expect(stored().mini.current?.values[1]).toBe(2);
    expect(stored().mini.current?.notes[1]).toEqual([]);
  });

  it('Notes mode does not touch a filled cell, and Clear on an empty cell wipes its notes', async () => {
    seedMini({
      values: miniGivens().map((v, i) => (i === 1 ? 2 : v)),
      notes: miniGivens().map((_, i) => (i === 8 ? [1, 2] : [])),
    });
    mount();
    await ready();
    fireEvent.click(screen.getByRole('button', { name: 'Notes' }));
    select(1);
    fireEvent.keyDown(cell(0, 1), { key: '4' });
    expect(stored().mini.current?.notes[1]).toEqual([]);
    expect(stored().mini.current?.values[1]).toBe(2);
    select(8);
    fireEvent.keyDown(cell(1, 2), { key: 'Backspace' });
    expect(stored().mini.current?.notes[8]).toEqual([]);
  });

  it('the digit row has one key per digit of the variant', async () => {
    seedMini();
    mount();
    await ready();
    expect(within(pad()).getAllByRole('button', { name: /^[1-9], / })).toHaveLength(6);
  });

  it('a digit key with no selected cell does nothing', async () => {
    seedMini();
    mount();
    await ready();
    fireEvent.click(padKey(2));
    expect(stored().mini.current?.values).toEqual(miniGivens());
  });
});

describe('SudokuPage conflicts', () => {
  it('flags both cells of a clash with a conflict label, and never shows the solution', async () => {
    seedMini();
    mount();
    await ready();
    select(1);
    fireEvent.keyDown(cell(0, 1), { key: '1' }); // 1 is already at row 0 column 0
    expect(cellAt(1).getAttribute('aria-label')).toMatch(/conflict/);
    expect(cellAt(0).getAttribute('aria-label')).toMatch(/conflict/);
    expect(cellAt(1).className).toMatch(/conflict/);
    fireEvent.keyDown(cell(0, 1), { key: '2' });
    expect(cellAt(1).getAttribute('aria-label')).not.toMatch(/conflict/);
    expect(cellAt(0).getAttribute('aria-label')).not.toMatch(/conflict/);
    // The empty cells show nothing of the solution.
    expect(cellAt(EMPTY_IDX[3]).getAttribute('aria-label')).toMatch(/empty$/);
  });
});

describe('SudokuPage solving', () => {
  const almost = () => miniGivens().map((v, i) => (i === EMPTY_IDX[0] ? 0 : v === 0 ? SOLUTION_MINI[i] : v));

  it('announces Solved with the time, counts it, records the best, stops the timer', async () => {
    seedMini({ values: almost(), elapsedMs: 125_000 });
    vi.useFakeTimers({ shouldAdvanceTime: false });
    mount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    select(EMPTY_IDX[0]);
    fireEvent.keyDown(cellAt(EMPTY_IDX[0]), { key: String(SOLUTION_MINI[EMPTY_IDX[0]]) });
    expect(screen.getByRole('status').textContent).toMatch(/Solved in 2:05/);
    expect(stored().mini).toMatchObject({ solved: 1 });
    expect(stored().mini.bestMs).toBeGreaterThanOrEqual(125_000);
    expect(stored().mini.bestMs).toBeLessThan(125_100);
    const text = screen.getByRole('timer').textContent;
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(screen.getByRole('timer').textContent).toBe(text);
  });

  it('keeps the best time when slower and ignores edits on a solved board', async () => {
    seedMini({ values: almost(), elapsedMs: 90_000, bestMs: 20_000, solved: 5 });
    mount();
    await ready();
    select(EMPTY_IDX[0]);
    fireEvent.keyDown(cellAt(EMPTY_IDX[0]), { key: String(SOLUTION_MINI[EMPTY_IDX[0]]) });
    expect(stored().mini).toMatchObject({ solved: 6, bestMs: 20_000 });
    fireEvent.keyDown(cellAt(EMPTY_IDX[0]), { key: 'Backspace' });
    expect(stored().mini.current?.values[EMPTY_IDX[0]]).toBe(SOLUTION_MINI[EMPTY_IDX[0]]);
    expect(stored().mini.solved).toBe(6);
  });

  it('replaces the best time when faster', async () => {
    seedMini({ values: almost(), elapsedMs: 5000, bestMs: 20_000, solved: 1 });
    mount();
    await ready();
    select(EMPTY_IDX[0]);
    fireEvent.keyDown(cellAt(EMPTY_IDX[0]), { key: String(SOLUTION_MINI[EMPTY_IDX[0]]) });
    expect(stored().mini.bestMs).toBeLessThan(20_000);
    expect(screen.getByRole('status').textContent).toMatch(/New best/);
  });

  it('a full grid with a conflict is not solved', async () => {
    const wrong = almost();
    wrong[EMPTY_IDX[0]] = 1;
    seedMini({ values: wrong });
    mount();
    await ready();
    expect(screen.getByRole('status').textContent).not.toMatch(/Solved/);
    expect(stored().mini.solved).toBe(0);
  });

  it('shows the solved count and best time of the current variant', async () => {
    seedMini({ solved: 3, bestMs: 61_000 });
    mount();
    await ready();
    expect(screen.getByText(/Solved/).textContent).toMatch(/3/);
    expect(screen.getByText(/Best/).textContent).toMatch(/1:01/);
  });
});

describe('SudokuPage persistence', () => {
  it('restores values, notes and elapsed time on remount', async () => {
    seedMini();
    vi.useFakeTimers({ shouldAdvanceTime: false });
    const first = mount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    select(1);
    fireEvent.keyDown(cell(0, 1), { key: '2' });
    fireEvent.click(screen.getByRole('button', { name: 'Notes' }));
    select(2);
    fireEvent.keyDown(cell(0, 2), { key: '4' });
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    first.unmount();
    expect(stored().mini.current?.elapsedMs).toBeGreaterThanOrEqual(4000);
    mount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(cellAt(1).getAttribute('aria-label')).toMatch(/, 2$/);
    expect(cellAt(2).getAttribute('aria-label')).toMatch(/notes 4/);
    expect(screen.getByRole('timer').textContent).toBe('0:04');
  });

  it('saves the elapsed time at a low frequency, not on every tick', async () => {
    seedMini({ elapsedMs: 1000 });
    vi.useFakeTimers({ shouldAdvanceTime: false });
    mount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    const before = localStorage.getItem(gamesKey('u1'));
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(localStorage.getItem(gamesKey('u1'))).toBe(before);
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(stored().mini.current?.elapsedMs).toBeGreaterThanOrEqual(20_000);
  });

  it('"New game" replaces only the current variant and resets the clock', async () => {
    seedMini({ elapsedMs: 9000, solved: 2, bestMs: 8000 });
    const easy = generateSudoku('easy', seeded(5));
    writeGameSlot('u1', 'sudoku', {
      ...stored(),
      easy: { solved: 0, bestMs: null, current: { puzzle: easy, values: easy.givens, notes: easy.givens.map(() => []), elapsedMs: 1000 } },
    } satisfies SlotSudoku);
    mount();
    await ready();
    fireEvent.click(screen.getByRole('button', { name: 'New game' }));
    await waitFor(() => expect(stored().mini.current?.puzzle.givens).not.toEqual(miniGivens()));
    expect(stored().mini.current?.elapsedMs).toBe(0);
    expect(stored().mini.solved).toBe(2);
    expect(stored().mini.bestMs).toBe(8000);
    expect(stored().easy.current?.puzzle.givens).toEqual(easy.givens);
    expect(shapeOf('mini').size).toBe(6);
  });

  it('starts fresh from a corrupt slot without touching the other games', async () => {
    localStorage.setItem(gamesKey('u1'), JSON.stringify({ sudoku: { mini: 'garbage' }, '2048': { best: 77, current: null } }));
    mount();
    await ready();
    expect(screen.getAllByRole('button', { name: /^Row \d+, column \d+/ })).toHaveLength(36);
    expect(JSON.parse(localStorage.getItem(gamesKey('u1')) ?? '{}')['2048']).toEqual({ best: 77, current: null });
  });

  it('works in memory when storage throws', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    mount();
    await ready();
    const empty = screen.getAllByRole('button', { name: /empty$/ })[0];
    fireEvent.click(empty);
    fireEvent.click(padKey(1));
    expect(screen.getAllByRole('button', { name: /^Row \d+, column \d+/ })).toHaveLength(36);
  });

  it('keeps accounts apart', async () => {
    seedMini({ solved: 4 });
    userId = 'u2';
    mount();
    await ready();
    expect(screen.queryByText(/Solved: 4/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Mini' })).toBeTruthy();
  });
});

describe('SudokuPage a11y', () => {
  it('names the board, the cells and marks the equal-digit cells in the label state', async () => {
    seedMini();
    mount();
    await ready();
    expect(cellAt(0).getAttribute('aria-label')).toBe(`Row 1, column 1, ${SOLUTION_MINI[0]}, given`);
    expect(cellAt(1).getAttribute('aria-label')).toBe('Row 1, column 2, empty');
    expect(board().getAttribute('aria-busy')).toBe('false');
  });
});

describe('SudokuPage clock start', () => {
  it('shows 0:00 until the first value is entered', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    seedMini();
    mount();
    await vi.advanceTimersByTimeAsync(10);
    await vi.advanceTimersByTimeAsync(5000);
    expect(screen.getByRole('timer').textContent).toBe('0:00');
    select(EMPTY_IDX[0]);
    fireEvent.click(padKey(SOLUTION_MINI[EMPTY_IDX[0]]));
    await vi.advanceTimersByTimeAsync(3000);
    expect(screen.getByRole('timer').textContent).toBe('0:03');
  });

  it('also starts on the first pencil note', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    seedMini();
    mount();
    await vi.advanceTimersByTimeAsync(10);
    select(EMPTY_IDX[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Notes' }));
    fireEvent.click(padKey(1));
    await vi.advanceTimersByTimeAsync(2000);
    expect(screen.getByRole('timer').textContent).toBe('0:02');
  });

  it('keeps running on open when a restored puzzle already has elapsed time', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    seedMini({ elapsedMs: 5000 });
    mount();
    await vi.advanceTimersByTimeAsync(10);
    await vi.advanceTimersByTimeAsync(2000);
    expect(screen.getByRole('timer').textContent).toBe('0:07');
  });

  it('is back to 0:00 and idle after New game', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    seedMini({ elapsedMs: 5000 });
    mount();
    await vi.advanceTimersByTimeAsync(10);
    fireEvent.click(screen.getByRole('button', { name: 'New game' }));
    await vi.advanceTimersByTimeAsync(10);
    await vi.advanceTimersByTimeAsync(4000);
    expect(screen.getByRole('timer').textContent).toBe('0:00');
  });
});

describe('SudokuPage opening variant', () => {
  const pressedVariant = () => ['Mini', 'Easy', 'Medium', 'Hard'].find((n) => screen.getByRole('button', { name: n }).getAttribute('aria-pressed') === 'true');

  it('opens on the first variant (display order) with an entered value or note', async () => {
    const medium = generateSudoku('medium', seeded(9));
    const hard = generateSudoku('hard', seeded(3));
    const firstEmpty = hard.givens.indexOf(0);
    writeGameSlot('u1', 'sudoku', {
      ...EMPTY_SLOT_SUDOKU,
      // Untouched: no entered value, no note.
      mini: { solved: 0, bestMs: null, current: { puzzle: { variant: 'mini', givens: miniGivens() }, values: miniGivens(), notes: miniGivens().map(() => []), elapsedMs: 0 } },
      // Notes only counts as a move.
      medium: { solved: 0, bestMs: null, current: { puzzle: medium, values: medium.givens, notes: medium.givens.map((g, i) => (g === 0 && i === medium.givens.indexOf(0) ? [2] : [])), elapsedMs: 0 } },
      hard: { solved: 0, bestMs: null, current: { puzzle: hard, values: hard.givens.map((g, i) => (i === firstEmpty ? 1 : g)), notes: hard.givens.map(() => []), elapsedMs: 0 } },
    } satisfies SlotSudoku);
    mount();
    await ready();
    expect(pressedVariant()).toBe('Medium');
  });

  it('opens on Mini when nothing is in progress', async () => {
    mount();
    await ready();
    expect(pressedVariant()).toBe('Mini');
  });

  it('skips a solved puzzle even though it holds entered values', async () => {
    const easy = generateSudoku('easy', seeded(4));
    const medium = generateSudoku('medium', seeded(6));
    const firstEmpty = medium.givens.indexOf(0);
    writeGameSlot('u1', 'sudoku', {
      ...EMPTY_SLOT_SUDOKU,
      // Solved: every value entered, no conflict. Nothing to resume, so Easy is skipped.
      easy: { solved: 1, bestMs: 5000, current: { puzzle: easy, values: easy.givens.map((g, i) => g || solvedEasy(easy.givens)[i]), notes: easy.givens.map(() => []), elapsedMs: 5000 } },
      medium: { solved: 0, bestMs: null, current: { puzzle: medium, values: medium.givens.map((g, i) => (i === firstEmpty ? 1 : g)), notes: medium.givens.map(() => []), elapsedMs: 0 } },
    } satisfies SlotSudoku);
    mount();
    await ready();
    expect(pressedVariant()).toBe('Medium');
  });
});

/** The unique completion of a 9x9 puzzle, found by brute force (test-side solver). */
function solvedEasy(givens: readonly number[]): number[] {
  const grid = [...givens];
  const ok = (i: number, d: number) => {
    const r = Math.floor(i / 9);
    const c = i % 9;
    for (let k = 0; k < 9; k += 1) if (grid[r * 9 + k] === d || grid[k * 9 + c] === d) return false;
    const br = r - (r % 3);
    const bc = c - (c % 3);
    for (let y = br; y < br + 3; y += 1) for (let x = bc; x < bc + 3; x += 1) if (grid[y * 9 + x] === d) return false;
    return true;
  };
  const fill = (): boolean => {
    const i = grid.indexOf(0);
    if (i < 0) return true;
    for (let d = 1; d <= 9; d += 1) {
      if (!ok(i, d)) continue;
      grid[i] = d;
      if (fill()) return true;
      grid[i] = 0;
    }
    return false;
  };
  if (!fill()) throw new Error('unsolvable fixture');
  return grid;
}

describe('SudokuPage new game drops the replaced puzzle', () => {
  it('clears the stored puzzle at once, before the new one is generated', async () => {
    seedMini({ values: miniGivens().map((g, i) => (i === EMPTY_IDX[0] ? SOLUTION_MINI[i] : g)), elapsedMs: 4000 });
    mount();
    await ready();
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole('button', { name: 'New game' }));
    // Generation has not run yet (it waits for a timer); a reload now must not restore the old puzzle.
    expect(stored().mini.current).toBeNull();
    cleanup();
    act(() => {
      vi.runOnlyPendingTimers();
    });
    expect(stored().mini.current).toBeNull();
    vi.useRealTimers();
    mount();
    await ready();
    expect(stored().mini.current?.puzzle.givens).not.toEqual(miniGivens());
  });
});

describe('SudokuPage digit pad counts', () => {
  it('shows how many of each digit remain and marks a finished digit', async () => {
    seedMini();
    mount();
    await ready();
    // Each digit appears twice or once among the givens; remaining = 6 - placed.
    const placed = (d: number) => miniGivens().filter((v) => v === d).length;
    for (let d = 1; d <= 6; d += 1) {
      const key = screen.getByRole('button', { name: new RegExp(`^${d}, ${6 - placed(d)} left$`) });
      expect(key.getAttribute('data-done')).toBeNull();
    }
    // One empty cell left: its digit has 1 left, every other digit is complete.
    cleanup();
    seedMini({ values: SOLUTION_MINI.map((v, i) => (i === EMPTY_IDX[0] ? 0 : v)) });
    mount();
    await ready();
    const d = SOLUTION_MINI[EMPTY_IDX[0]];
    expect(screen.getByRole('button', { name: `${d}, 1 left` })).toBeTruthy();
    const done = SOLUTION_MINI.map((_, i) => i).find((i) => SOLUTION_MINI[i] !== d);
    expect(done).toBeDefined();
    const other = SOLUTION_MINI[done as number];
    const doneKey = screen.getByRole('button', { name: `${other}, complete` });
    expect(doneKey.getAttribute('data-done')).toBe('true');
  });
});

describe('SudokuPage end game', () => {
  const mountRouted = () =>
    render(
      <MemoryRouter initialEntries={['/games/sudoku']}>
        <Routes>
          <Route path="/games" element={<p>Hub page</p>} />
          <Route path="/games/sudoku" element={<SudokuPage />} />
        </Routes>
      </MemoryRouter>,
    );
  const withEasy = () => {
    const easy = generateSudoku('easy', seeded(5));
    writeGameSlot('u1', 'sudoku', {
      ...stored(),
      easy: { solved: 4, bestMs: 11_000, current: { puzzle: easy, values: easy.givens, notes: easy.givens.map(() => []), elapsedMs: 0 } },
    } satisfies SlotSudoku);
    return easy;
  };
  const oneMove = () => miniGivens().map((v, i) => (i === EMPTY_IDX[0] ? SOLUTION_MINI[i] : v));

  it('asks first when a value was entered, then clears only this variant and goes to the hub', async () => {
    seedMini({ values: oneMove(), solved: 3, bestMs: 9000 });
    const easy = withEasy();
    mountRouted();
    await ready();
    fireEvent.click(screen.getByRole('button', { name: 'End game' }));
    expect(screen.getByText('End this game?')).toBeTruthy();
    expect(stored().mini.current).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'End game' }));
    expect(screen.getByText('Hub page')).toBeTruthy();
    expect(stored().mini.current).toBeNull();
    expect(stored().mini.solved).toBe(3);
    expect(stored().mini.bestMs).toBe(9000);
    expect(stored().easy.current?.puzzle.givens).toEqual(easy.givens);
    expect(stored().easy.solved).toBe(4);
  });

  it('does not write the abandoned game back when the page unmounts', async () => {
    seedMini({ values: oneMove() });
    const view = mountRouted();
    await ready();
    fireEvent.click(screen.getByRole('button', { name: 'End game' }));
    fireEvent.click(screen.getByRole('button', { name: 'End game' }));
    view.unmount();
    expect(stored().mini.current).toBeNull();
  });

  it('ends at once, without asking, when nothing was entered', async () => {
    seedMini();
    mountRouted();
    await ready();
    fireEvent.click(screen.getByRole('button', { name: 'End game' }));
    expect(screen.queryByText('End this game?')).toBeNull();
    expect(screen.getByText('Hub page')).toBeTruthy();
    expect(stored().mini.current).toBeNull();
  });

  it('Escape cancels and digit keys do nothing while the confirm shows', async () => {
    seedMini({ values: oneMove() });
    mountRouted();
    await ready();
    select(EMPTY_IDX[1]);
    fireEvent.click(screen.getByRole('button', { name: 'End game' }));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: String(SOLUTION_MINI[EMPTY_IDX[1]]) });
    expect(stored().mini.current?.values[EMPTY_IDX[1]]).toBe(0);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(screen.queryByText('End this game?')).toBeNull();
    expect(stored().mini.current).not.toBeNull();
  });

  it('mentions End game in the how-to-play lines', async () => {
    seedMini();
    mount();
    await ready();
    fireEvent.click(screen.getByRole('button', { name: 'How to play' }));
    expect(screen.getByRole('dialog').textContent).toMatch(/End game/);
  });
});

describe('SudokuPage keeps keyboard input working after a pointer press on the pad', () => {
  const press = (el: HTMLElement) => {
    el.focus();
    fireEvent.click(el, { detail: 1 });
  };

  it('returns focus to the selected cell after a digit key, so the next typed digit lands', async () => {
    seedMini();
    mount();
    await ready();
    const i = EMPTY_IDX[0];
    cellAt(i).focus();
    press(padKey(SOLUTION_MINI[i]));
    expect(document.activeElement).toBe(cellAt(i));
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: '1' });
    expect(stored().mini.current?.values[i]).toBe(1);
  });

  it('returns focus to the selected cell after Clear and after Notes', async () => {
    seedMini();
    mount();
    await ready();
    const i = EMPTY_IDX[0];
    cellAt(i).focus();
    press(screen.getByRole('button', { name: 'Notes' }));
    expect(document.activeElement).toBe(cellAt(i));
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: '2' });
    expect(stored().mini.current?.notes[i]).toEqual([2]);
    press(screen.getByRole('button', { name: 'Clear cell' }));
    expect(document.activeElement).toBe(cellAt(i));
    expect(stored().mini.current?.notes[i]).toEqual([]);
  });

  it('leaves focus on the key when it was activated from the keyboard', async () => {
    seedMini();
    mount();
    await ready();
    cellAt(EMPTY_IDX[0]).focus();
    const key = padKey(1);
    key.focus();
    fireEvent.click(key, { detail: 0 });
    expect(document.activeElement).toBe(key);
  });

  it('does nothing to focus when no cell is selected', async () => {
    seedMini();
    mount();
    await ready();
    const key = padKey(1);
    key.focus();
    fireEvent.click(key, { detail: 1 });
    expect(document.activeElement).toBe(key);
  });
});

describe('SudokuPage box style variables (drive the wider gaps between boxes)', () => {
  const cells = () => screen.getAllByRole('button', { name: /^Row \d+, column \d+/ });
  const vars = (el: HTMLElement) => ({ bx: el.style.getPropertyValue('--bx'), by: el.style.getPropertyValue('--by') });

  it('6x6 (2x3 boxes): the board carries 2 boxes across and 3 down, each cell its box column and row', async () => {
    mount();
    await ready();
    expect(board().style.getPropertyValue('--bxn')).toBe('2');
    expect(board().style.getPropertyValue('--byn')).toBe('3');
    const all = cells();
    expect(all).toHaveLength(36);
    for (const [i, el] of all.entries()) {
      const r = Math.floor(i / 6);
      const c = i % 6;
      // Boxes are 2 rows by 3 columns: columns 0-2 / 3-5, rows 0-1 / 2-3 / 4-5.
      expect(vars(el), `cell ${r},${c}`).toEqual({ bx: String(Math.floor(c / 3)), by: String(Math.floor(r / 2)) });
    }
    // Spot checks that a swapped row/column or box shape would fail.
    expect(vars(cell(1, 3))).toEqual({ bx: '1', by: '0' });
    expect(vars(cell(2, 2))).toEqual({ bx: '0', by: '1' });
    expect(vars(cell(5, 5))).toEqual({ bx: '1', by: '2' });
  });

  it('9x9 (3x3 boxes): three boxes each way and the matching box indices', async () => {
    writeGameSlot('u1', 'sudoku', { ...EMPTY_SLOT_SUDOKU, easy: { solved: 0, bestMs: null, current: { puzzle: generateSudoku('easy', seeded(5)), values: generateSudoku('easy', seeded(5)).givens, notes: Array.from({ length: 81 }, () => []), elapsedMs: 0 } } } satisfies SlotSudoku);
    mount();
    await ready();
    fireEvent.click(screen.getByRole('button', { name: 'Easy' }));
    await waitFor(() => expect(cells()).toHaveLength(81));
    expect(board().style.getPropertyValue('--bxn')).toBe('3');
    expect(board().style.getPropertyValue('--byn')).toBe('3');
    for (const [i, el] of cells().entries()) {
      const r = Math.floor(i / 9);
      const c = i % 9;
      expect(vars(el), `cell ${r},${c}`).toEqual({ bx: String(Math.floor(c / 3)), by: String(Math.floor(r / 3)) });
    }
    expect(vars(cell(2, 3))).toEqual({ bx: '1', by: '0' });
    expect(vars(cell(3, 2))).toEqual({ bx: '0', by: '1' });
    expect(vars(cell(8, 8))).toEqual({ bx: '2', by: '2' });
  });

  it('the cells that share a box index are exactly the six cells of that 2x3 box', async () => {
    seedMini();
    mount();
    await ready();
    fireEvent.click(cell(3, 4));
    const sameBox = cells().filter((el) => vars(el).bx === vars(cell(3, 4)).bx && vars(el).by === vars(cell(3, 4)).by);
    // The box of (3,4) in a 2x3-box 6x6 is rows 2-3, columns 3-5: six cells.
    expect(sameBox.map((el) => el.getAttribute('aria-label')?.match(/^Row \d+, column \d+/)?.[0])).toEqual([
      'Row 3, column 4', 'Row 3, column 5', 'Row 3, column 6', 'Row 4, column 4', 'Row 4, column 5', 'Row 4, column 6',
    ]);
  });
});
