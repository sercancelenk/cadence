import { act, cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let userId = 'u1';
vi.mock('../../../providers/AccountContext', () => ({ useAccount: () => ({ user: userId ? { id: userId } : null }) }));

import { gamesKey, writeGameSlot } from '../gamesStorage';
import type { Board } from './engine';
import { Game2048Page } from './Game2048Page';

const Z = [0, 0, 0, 0];
const withTile = (row: number, col: number, value = 2): Board =>
  [0, 1, 2, 3].map((r) => [0, 1, 2, 3].map((c) => (r === row && c === col ? value : 0)));

function seed(board: Board, extra: { score?: number; best?: number; won?: boolean } = {}) {
  writeGameSlot('u1', '2048', {
    best: extra.best ?? 0,
    current: { board, score: extra.score ?? 0, won: extra.won ?? false, over: false },
  });
}

const mount = () =>
  render(
    <MemoryRouter>
      <Game2048Page />
    </MemoryRouter>,
  );
const board = () => screen.getByRole('group', { name: /2048 board/ });
const tile = (value: number, row: number, col: number) => screen.queryByLabelText(`${value}, row ${row}, column ${col}`);
const stored = () => JSON.parse(localStorage.getItem(gamesKey('u1')) ?? 'null')['2048'] as { best: number; current: { board: number[][]; score: number } };

beforeEach(() => {
  localStorage.clear();
  userId = 'u1';
  // rng 0: the spawn lands in the first empty cell, with value 2.
  vi.spyOn(Math, 'random').mockReturnValue(0);
});
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

describe('Game2048Page keyboard', () => {
  it('ArrowLeft on the board applies a left move', () => {
    seed(withTile(1, 2));
    mount();
    fireEvent.keyDown(board(), { key: 'ArrowLeft' });
    expect(tile(2, 2, 1)).toBeTruthy();
    expect(tile(2, 2, 3)).toBeNull();
  });

  it.each([
    ['a', 'left', [2, 1]],
    ['d', 'right', [2, 4]],
    ['w', 'up', [1, 2]],
    ['s', 'down', [4, 2]],
    ['A', 'left', [2, 1]],
  ])('%s maps to %s', (key, _dir, [row, col]) => {
    seed(withTile(1, 1));
    mount();
    fireEvent.keyDown(board(), { key });
    expect(tile(2, row, col)).toBeTruthy();
    expect(tile(2, 2, 2)).toBeNull();
  });

  it.each([{ metaKey: true }, { ctrlKey: true }, { altKey: true }])('ignores a key with %o held', (mod) => {
    seed(withTile(1, 1));
    mount();
    const ev = createEvent.keyDown(board(), { key: 'ArrowLeft', ...mod });
    fireEvent(board(), ev);
    expect(tile(2, 2, 2)).toBeTruthy();
    expect(ev.defaultPrevented).toBe(false);
  });

  it('keeps arrows working after a click on a bare part of the card dropped focus to body', () => {
    seed(withTile(1, 1));
    mount();
    (document.activeElement as HTMLElement).blur();
    expect(document.activeElement).toBe(document.body);
    const ev = createEvent.keyDown(document.body, { key: 'ArrowLeft' });
    fireEvent(document.body, ev);
    expect(tile(2, 2, 1)).toBeTruthy();
    expect(ev.defaultPrevented).toBe(true);
    // Focus came back to the board, so the next key goes to it directly.
    expect(document.activeElement).toBe(board());
    fireEvent.keyDown(board(), { key: 'ArrowDown' });
    expect(screen.getAllByRole('img').length).toBeGreaterThan(1);
  });

  it('keeps arrows working with focus on the heading or the notice, parts of the card that are not controls', () => {
    seed(withTile(1, 1));
    mount();
    fireEvent.keyDown(screen.getByRole('heading', { name: '2048' }), { key: 'ArrowLeft' });
    expect(tile(2, 2, 1)).toBeTruthy();
  });

  it('does not take arrows from the New game button, the info popover or the End game confirm', () => {
    seed(withTile(1, 1), { score: 4 });
    mount();
    const press = (el: Element) => {
      const ev = createEvent.keyDown(el, { key: 'ArrowLeft' });
      fireEvent(el, ev);
      return ev.defaultPrevented;
    };
    expect(press(screen.getByRole('button', { name: 'New game' }))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'How to play' }));
    expect(press(document.body)).toBe(false);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: 'End game' }));
    expect(press(document.body)).toBe(false);
    expect(tile(2, 2, 1)).toBeNull();
    expect(tile(2, 2, 2)).toBeTruthy();
  });

  it('prevents the page from scrolling on ArrowDown, and leaves other keys alone', () => {
    seed(withTile(1, 1));
    mount();
    const down = createEvent.keyDown(board(), { key: 'ArrowDown' });
    fireEvent(board(), down);
    expect(down.defaultPrevented).toBe(true);
    const tab = createEvent.keyDown(board(), { key: 'Tab' });
    fireEvent(board(), tab);
    expect(tab.defaultPrevented).toBe(false);
  });

  it('a move that changes nothing writes nothing and spawns nothing', () => {
    seed(withTile(0, 0));
    mount();
    const before = localStorage.getItem(gamesKey('u1'));
    fireEvent.keyDown(board(), { key: 'ArrowLeft' });
    expect(localStorage.getItem(gamesKey('u1'))).toBe(before);
    expect(screen.getAllByRole('img')).toHaveLength(1);
  });

  it('has a focusable board that is focused on arrival', () => {
    mount();
    expect(board().getAttribute('tabindex')).toBe('0');
    expect(document.activeElement).toBe(board());
  });
});

describe('Game2048Page swipe', () => {
  const swipe = (dx: number, dy: number) => {
    fireEvent.pointerDown(board(), { clientX: 200, clientY: 200, button: 0, pointerId: 1 });
    fireEvent.pointerUp(board(), { clientX: 200 + dx, clientY: 200 + dy, pointerId: 1 });
  };

  it('a mostly horizontal drag to the left of more than 24px moves left', () => {
    seed(withTile(1, 2));
    mount();
    swipe(-40, 8);
    expect(tile(2, 2, 1)).toBeTruthy();
  });

  it('a mostly vertical drag moves up or down', () => {
    seed(withTile(1, 1));
    mount();
    swipe(5, 40);
    expect(tile(2, 4, 2)).toBeTruthy();
  });

  it('does not capture a press on Try again, so its click still reaches the button', () => {
    seed([
      [2, 4, 2, 4],
      [4, 2, 4, 2],
      [2, 4, 2, 4],
      [4, 2, 4, 2],
    ]);
    mount();
    const capture = vi.fn();
    board().setPointerCapture = capture;
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Try again' }), { button: 0, pointerId: 1 });
    expect(capture).not.toHaveBeenCalled();
    fireEvent.pointerDown(board(), { button: 0, pointerId: 2 });
    expect(capture).toHaveBeenCalledWith(2);
  });

  it('a drag under 24px applies nothing', () => {
    seed(withTile(1, 2));
    mount();
    swipe(-20, 10);
    expect(tile(2, 2, 3)).toBeTruthy();
    expect(screen.getAllByRole('img')).toHaveLength(1);
  });
});

describe('Game2048Page state', () => {
  it('writes after an effective move and restores it on remount', () => {
    seed([[2, 2, 0, 0], Z, Z, Z]);
    const first = mount();
    fireEvent.keyDown(board(), { key: 'ArrowLeft' });
    expect(stored().current.score).toBe(4);
    expect(stored().current.board[0][0]).toBe(4);
    first.unmount();
    mount();
    expect(tile(4, 1, 1)).toBeTruthy();
    expect(screen.getByText('Score').nextElementSibling?.textContent).toBe('4');
  });

  it('raises best when the score passes it, and keeps it otherwise', () => {
    seed([[2, 2, 0, 0], Z, Z, Z], { best: 2 });
    mount();
    fireEvent.keyDown(board(), { key: 'ArrowLeft' });
    expect(stored().best).toBe(4);
    cleanup();
    seed([[2, 2, 0, 0], Z, Z, Z], { best: 100 });
    mount();
    fireEvent.keyDown(board(), { key: 'ArrowLeft' });
    expect(stored().best).toBe(100);
  });

  it('New game replaces the board, resets the score and keeps best', () => {
    seed([[2, 2, 0, 0], Z, Z, Z], { score: 40, best: 500 });
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'New game' }));
    expect(screen.getAllByRole('img')).toHaveLength(2);
    expect(stored().current.score).toBe(0);
    expect(stored().best).toBe(500);
    expect(screen.getByText('Best').nextElementSibling?.textContent).toBe('500');
  });

  it('starts fresh from a corrupt stored game and leaves the other slots alone', () => {
    localStorage.setItem(gamesKey('u1'), JSON.stringify({ '2048': { best: 3, current: { board: 'x' } }, sudoku: { keep: true } }));
    mount();
    expect(screen.getAllByRole('img')).toHaveLength(2);
    fireEvent.keyDown(board(), { key: 'ArrowLeft' });
    const root = JSON.parse(localStorage.getItem(gamesKey('u1')) ?? '{}') as Record<string, unknown>;
    expect(root.sudoku).toEqual({ keep: true });
  });

  it('keeps playing in memory when storage throws', () => {
    seed(withTile(1, 2));
    mount();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    fireEvent.keyDown(board(), { key: 'ArrowLeft' });
    expect(tile(2, 2, 1)).toBeTruthy();
  });

  it('separates two accounts on one device', () => {
    seed([[2, 2, 0, 0], Z, Z, Z], { score: 40, best: 500 });
    userId = 'u2';
    mount();
    expect(screen.getByText('Best').nextElementSibling?.textContent).toBe('0');
  });

  it('writes nothing without a signed-in user', () => {
    userId = '';
    mount();
    fireEvent.keyDown(board(), { key: 'ArrowLeft' });
    fireEvent.keyDown(board(), { key: 'ArrowUp' });
    expect(localStorage.length).toBe(0);
  });
});

describe('Game2048Page announcements', () => {
  it('announces reaching 2048 and lets play continue', () => {
    seed([[1024, 1024, 0, 0], Z, Z, Z]);
    mount();
    expect(screen.getByRole('status').textContent).toBe('');
    fireEvent.keyDown(board(), { key: 'ArrowLeft' });
    expect(screen.getByRole('status').textContent).toContain('You reached 2048');
    expect(screen.queryByText('No moves left')).toBeNull();
    fireEvent.keyDown(board(), { key: 'ArrowDown' });
    expect(tile(2048, 4, 1)).toBeTruthy();
  });

  it('announces Game over when the board is dead and offers Try again', () => {
    seed(
      [
        [2, 4, 2, 4],
        [4, 2, 4, 2],
        [2, 4, 2, 4],
        [2, 4, 2, 0],
      ],
    );
    vi.mocked(Math.random).mockReset().mockReturnValueOnce(0).mockReturnValueOnce(0.95);
    mount();
    fireEvent.keyDown(board(), { key: 'ArrowRight' });
    expect(screen.getByRole('status').textContent).toContain('Game over');
    expect(screen.getByText('No moves left')).toBeTruthy();
    // A dead board accepts no further moves.
    const before = localStorage.getItem(gamesKey('u1'));
    fireEvent.keyDown(board(), { key: 'ArrowLeft' });
    expect(localStorage.getItem(gamesKey('u1'))).toBe(before);
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    });
    expect(screen.queryByText('No moves left')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('');
  });

  it('shows the same messages for a restored game', () => {
    seed(withTile(0, 0, 2048), { won: true });
    mount();
    expect(screen.getByRole('status').textContent).toContain('You reached 2048');
  });
});

describe('Game2048Page tiles', () => {
  it('slides the absorbed half of a merge on its own DOM node instead of remounting it', () => {
    seed([[2, 2, 0, 0], Z, Z, Z]);
    mount();
    const survivor = tile(2, 1, 1);
    const absorbed = tile(2, 1, 2);
    fireEvent.keyDown(board(), { key: 'ArrowLeft' });
    expect(tile(4, 1, 1)).toBe(survivor);
    expect(absorbed?.isConnected).toBe(true);
    expect(absorbed?.classList.contains('games-tile--ghost')).toBe(true);
    expect(absorbed?.style.getPropertyValue('--c')).toBe('0');
  });

  it('removes the absorbed tile once the slide has finished', () => {
    vi.useFakeTimers();
    try {
      seed([[2, 2, 0, 0], Z, Z, Z]);
      mount();
      const absorbed = tile(2, 1, 2);
      fireEvent.keyDown(board(), { key: 'ArrowLeft' });
      expect(absorbed?.isConnected).toBe(true);
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(absorbed?.isConnected).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('exposes every tile value as accessible text', () => {
    seed([[2, 4, 8, 16], Z, Z, [0, 0, 0, 4096]]);
    mount();
    expect(tile(4096, 4, 4)).toBeTruthy();
    expect(tile(16, 1, 4)).toBeTruthy();
  });
});

describe('Game2048Page end game', () => {
  const mountRouted = () =>
    render(
      <MemoryRouter initialEntries={['/games/2048']}>
        <Routes>
          <Route path="/games" element={<p>Hub page</p>} />
          <Route path="/games/2048" element={<Game2048Page />} />
        </Routes>
      </MemoryRouter>,
    );
  const raw = () => JSON.parse(localStorage.getItem(gamesKey('u1')) ?? 'null')['2048'] as { best: number; current: unknown };

  it('asks first, then clears the game, keeps the best including this score, and goes to the hub', () => {
    seed(withTile(1, 1), { score: 300, best: 120 });
    mountRouted();
    fireEvent.click(screen.getByRole('button', { name: 'End game' }));
    expect(screen.getByText('End this game?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'End game' }));
    expect(screen.getByText('Hub page')).toBeTruthy();
    expect(raw()).toEqual({ best: 300, current: null });
  });

  it('keeps a higher stored best', () => {
    seed(withTile(1, 1), { score: 40, best: 500 });
    mountRouted();
    fireEvent.click(screen.getByRole('button', { name: 'End game' }));
    fireEvent.click(screen.getByRole('button', { name: 'End game' }));
    expect(raw()).toEqual({ best: 500, current: null });
  });

  it('does not write the abandoned game back when the page unmounts', () => {
    seed(withTile(1, 1), { score: 40, best: 50 });
    const view = mountRouted();
    fireEvent.click(screen.getByRole('button', { name: 'End game' }));
    fireEvent.click(screen.getByRole('button', { name: 'End game' }));
    view.unmount();
    expect(raw().current).toBeNull();
  });

  it('Escape cancels and arrow keys do nothing while the confirm shows', () => {
    seed(withTile(1, 1), { score: 40 });
    mountRouted();
    fireEvent.click(screen.getByRole('button', { name: 'End game' }));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'ArrowLeft' });
    expect(tile(2, 2, 2)).toBeTruthy();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(screen.queryByText('End this game?')).toBeNull();
    expect(raw().current).not.toBeNull();
  });

  it('mentions End game in the how-to-play lines', () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'How to play' }));
    expect(screen.getByRole('dialog').textContent).toMatch(/End game/);
  });
});
