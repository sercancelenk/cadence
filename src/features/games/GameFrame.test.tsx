import type { ReactNode } from 'react';
import { cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GameFrame } from './GameFrame';

afterEach(cleanup);

const mount = (props: Partial<Parameters<typeof GameFrame>[0]> = {}) =>
  render(
    <MemoryRouter>
      <GameFrame title="Demo" onNewGame={() => {}} {...props}>
        <p>board</p>
      </GameFrame>
    </MemoryRouter>,
  );

describe('GameFrame', () => {
  it('has a back link to the hub and the title as the page heading', () => {
    mount();
    expect(screen.getByRole('link', { name: /Games/ }).getAttribute('href')).toBe('/games');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Demo');
  });

  it('calls onNewGame from the New game button', () => {
    const onNewGame = vi.fn();
    mount({ onNewGame });
    fireEvent.click(screen.getByRole('button', { name: 'New game' }));
    expect(onNewGame).toHaveBeenCalledTimes(1);
  });

  it('shows status and controls, and keeps the announcement in a polite live region', () => {
    mount({ status: <span>Score 4</span>, controls: <button type="button">Size</button>, announcement: 'You won' });
    expect(screen.getByText('Score 4')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Size' })).toBeTruthy();
    const live = screen.getByRole('status');
    expect(live.getAttribute('aria-live')).toBe('polite');
    expect(live.textContent).toBe('You won');
  });

  it('renders an empty live region when there is nothing to announce', () => {
    mount();
    expect(screen.getByRole('status').textContent).toBe('');
  });
});

describe('GameFrame how-to-play info', () => {
  const info = { rules: ['Rule one.', 'Rule two.'], example: <svg data-testid="example" /> };

  it('shows no info button when the game gives no info', () => {
    mount();
    expect(screen.queryByRole('button', { name: 'How to play' })).toBeNull();
  });

  it('opens a labelled dialog with the rules and the example, and moves focus into it', () => {
    mount({ info });
    const trigger = screen.getByRole('button', { name: 'How to play' });
    expect(trigger.tagName).toBe('BUTTON');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(trigger);
    const dialog = screen.getByRole('dialog', { name: 'How to play Demo' });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(dialog.textContent).toContain('Rule one.');
    expect(dialog.textContent).toContain('Rule two.');
    expect(screen.getByTestId('example')).toBeTruthy();
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it('closes on Escape and returns focus to the trigger', () => {
    mount({ info });
    const trigger = screen.getByRole('button', { name: 'How to play' });
    trigger.focus();
    fireEvent.click(trigger);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('closes from its Close button and on an outside press', () => {
    mount({ info });
    const trigger = screen.getByRole('button', { name: 'How to play' });
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    fireEvent.click(trigger);
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('toggles closed when the trigger is pressed again', () => {
    mount({ info });
    const trigger = screen.getByRole('button', { name: 'How to play' });
    fireEvent.click(trigger);
    fireEvent.click(trigger);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('GameFrame popover focus', () => {
  const info = { rules: ['Rule one.'] };

  it('keeps Tab inside the how-to-play dialog', () => {
    mount({ info });
    fireEvent.click(screen.getByRole('button', { name: 'How to play' }));
    const close = screen.getByRole('button', { name: 'Close' });
    expect(document.activeElement).toBe(close);
    const tab = createEvent.keyDown(close, { key: 'Tab' });
    fireEvent(close, tab);
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(close);
  });

  it('leaves Escape to an input elsewhere (the command palette) while the dialog or the confirm is open', () => {
    render(
      <MemoryRouter>
        <GameFrame title="Demo" onNewGame={() => {}} info={info} onEndGame={() => {}} endNeedsConfirm>
          <p>board</p>
        </GameFrame>
        <input aria-label="Palette" />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'End game' }));
    fireEvent.click(screen.getByRole('button', { name: 'How to play' }));
    const palette = screen.getByRole('textbox', { name: 'Palette' });
    palette.focus();
    const esc = createEvent.keyDown(palette, { key: 'Escape' });
    fireEvent(palette, esc);
    expect(esc.defaultPrevented).toBe(false);
    expect(screen.getByRole('dialog', { name: /How to play Demo/ })).toBeTruthy();
    expect(screen.getByText('End this game?')).toBeTruthy();
  });
});

describe('GameFrame end game', () => {
  const mountRouted = (props: Partial<Parameters<typeof GameFrame>[0]>) =>
    render(
      <MemoryRouter initialEntries={['/games/demo']}>
        <Routes>
          <Route path="/games" element={<p>Hub page</p>} />
          <Route
            path="/games/demo"
            element={
              <GameFrame title="Demo" onNewGame={() => {}} {...props}>
                <p>board</p>
              </GameFrame>
            }
          />
        </Routes>
      </MemoryRouter>,
    );

  it('shows no End game button when the game gives no handler', () => {
    mount();
    expect(screen.queryByRole('button', { name: 'End game' })).toBeNull();
  });

  it('with nothing to lose, ends at once and goes to the hub', () => {
    const onEndGame = vi.fn();
    mountRouted({ onEndGame, endNeedsConfirm: false });
    fireEvent.click(screen.getByRole('button', { name: 'End game' }));
    expect(onEndGame).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Hub page')).toBeTruthy();
  });

  it('with progress, asks first, and only the confirm ends the game', () => {
    const onEndGame = vi.fn();
    mountRouted({ onEndGame, endNeedsConfirm: true });
    fireEvent.click(screen.getByRole('button', { name: 'End game' }));
    expect(screen.getByText('End this game?')).toBeTruthy();
    expect(onEndGame).not.toHaveBeenCalled();
    expect(screen.queryByText('Hub page')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'End game' }));
    expect(onEndGame).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Hub page')).toBeTruthy();
  });

  it('Keep playing cancels and returns focus to End game', () => {
    const onEndGame = vi.fn();
    mountRouted({ onEndGame, endNeedsConfirm: true });
    fireEvent.click(screen.getByRole('button', { name: 'End game' }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep playing' }));
    expect(screen.queryByText('End this game?')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'End game' }));
    expect(onEndGame).not.toHaveBeenCalled();
  });

  it('Escape cancels the confirm and moves focus into it while it shows', () => {
    const onEndGame = vi.fn();
    mountRouted({ onEndGame, endNeedsConfirm: true });
    fireEvent.click(screen.getByRole('button', { name: 'End game' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Keep playing' }));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(screen.queryByText('End this game?')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'End game' }));
    expect(onEndGame).not.toHaveBeenCalled();
  });
});

describe('GameFrame surface', () => {
  const mountWith = (props: Partial<Parameters<typeof GameFrame>[0]> = {}) =>
    render(
      <MemoryRouter>
        <GameFrame title="Demo" onNewGame={() => undefined} {...props}>
          <div data-testid="board" />
        </GameFrame>
      </MemoryRouter>,
    );

  it('renders every game inside one surface card, tagged with its game', () => {
    mountWith({ game: 'sudoku' });
    const surface = screen.getByTestId('board').closest('.games-surface');
    expect(surface).toBeTruthy();
    expect(surface?.getAttribute('data-game')).toBe('sudoku');
    expect(surface?.contains(screen.getByRole('heading', { level: 1 }))).toBe(true);
    expect(surface?.contains(screen.getByRole('button', { name: 'New game' }))).toBe(true);
  });

  it('puts status and controls in the top bar, and actions and help in the foot', () => {
    mountWith({
      status: <span>Score 4</span>,
      controls: <button type="button">Size</button>,
      actions: <button type="button">Clear</button>,
      help: 'Press arrows.',
    });
    const board = screen.getByTestId('board');
    const top = screen.getByRole('heading', { level: 1 }).closest('.games-surface__top');
    expect(top?.contains(screen.getByText('Score 4'))).toBe(true);
    expect(top?.contains(screen.getByRole('button', { name: 'Size' }))).toBe(true);
    const foot = screen.getByText('Press arrows.').closest('.games-surface__foot');
    expect(foot?.contains(screen.getByRole('button', { name: 'Clear' }))).toBe(true);
    // Order in the document: top bar, then the board, then the foot.
    expect(top && board.compareDocumentPosition(top) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(foot && board.compareDocumentPosition(foot) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('omits the foot when there is nothing to put in it', () => {
    mountWith();
    expect(document.querySelector('.games-surface__foot')).toBeNull();
  });

  it('paints an announcement as plain information by default', () => {
    mountWith({ announcement: 'Solved in 1:02.' });
    expect(screen.getByRole('status').getAttribute('data-tone')).toBe('info');
  });

  it('shows a warning-toned announcement when asked to', () => {
    mountWith({ announcement: 'Reach 2 before 3', announcementTone: 'warn' });
    const live = screen.getByRole('status');
    expect(live.textContent).toBe('Reach 2 before 3');
    expect(live.getAttribute('data-tone')).toBe('warn');
  });
});

describe('GameFrame arrow keys without focus on the board', () => {
  /** A board that records the keys it gets and handles arrows the way the games do. */
  function mountBoard(extra?: () => ReactNode) {
    const seen: string[] = [];
    const boardRef = { current: null as HTMLDivElement | null };
    const keyTarget = vi.fn(() => boardRef.current);
    render(
      <MemoryRouter>
        <GameFrame title="Demo" onNewGame={() => {}} keyTarget={keyTarget} info={{ rules: ['Slide the tiles.'] }} onEndGame={() => {}} endNeedsConfirm help="Help text">
          <div
            ref={(el) => {
              boardRef.current = el;
            }}
            tabIndex={0}
            data-testid="board"
            onKeyDown={(e) => {
              if (e.key.startsWith('Arrow')) {
                e.preventDefault();
                seen.push(e.key);
              }
            }}
          >
            cells
          </div>
          {extra?.()}
        </GameFrame>
      </MemoryRouter>,
    );
    return { seen, keyTarget };
  }

  it('moves focus to the board and forwards an arrow pressed on body, and prevents the page scroll', () => {
    const { seen } = mountBoard();
    const ev = createEvent.keyDown(document.body, { key: 'ArrowLeft' });
    fireEvent(document.body, ev);
    expect(seen).toEqual(['ArrowLeft']);
    expect(document.activeElement).toBe(screen.getByTestId('board'));
    expect(ev.defaultPrevented).toBe(true);
  });

  it('forwards an arrow pressed on a non-interactive part of the card', () => {
    const { seen } = mountBoard();
    fireEvent.keyDown(screen.getByRole('heading', { level: 1 }), { key: 'ArrowUp' });
    expect(seen).toEqual(['ArrowUp']);
  });

  it('does not prevent scrolling for a key the board does not handle, and ignores non-arrow keys', () => {
    const { seen } = mountBoard();
    const tab = createEvent.keyDown(document.body, { key: 'Tab' });
    fireEvent(document.body, tab);
    const letter = createEvent.keyDown(document.body, { key: 'a' });
    fireEvent(document.body, letter);
    expect(seen).toEqual([]);
    expect(tab.defaultPrevented).toBe(false);
    expect(letter.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(document.body);
  });

  it('ignores arrows with a modifier', () => {
    const { seen } = mountBoard();
    fireEvent.keyDown(document.body, { key: 'ArrowLeft', metaKey: true });
    fireEvent.keyDown(document.body, { key: 'ArrowLeft', altKey: true });
    expect(seen).toEqual([]);
  });

  it('does not forward an arrow when focus is in a button, a link, an input or a select', () => {
    const { seen } = mountBoard(() => (
      <>
        <input aria-label="field" />
        <select aria-label="pick">
          <option>a</option>
        </select>
      </>
    ));
    for (const el of [
      screen.getByRole('button', { name: 'New game' }),
      screen.getByRole('link', { name: /Games/ }),
      screen.getByLabelText('field'),
      screen.getByLabelText('pick'),
    ]) {
      el.focus();
      const ev = createEvent.keyDown(el, { key: 'ArrowDown' });
      fireEvent(el, ev);
      expect(ev.defaultPrevented).toBe(false);
    }
    expect(seen).toEqual([]);
  });

  it('does not forward while the how-to-play dialog is open, even with focus on body', () => {
    const { seen } = mountBoard();
    fireEvent.click(screen.getByRole('button', { name: 'How to play' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.keyDown(document.body, { key: 'ArrowLeft' });
    fireEvent.keyDown(screen.getByRole('heading', { level: 1 }), { key: 'ArrowLeft' });
    expect(seen).toEqual([]);
  });

  it('does not forward while the End game confirm is open', () => {
    const { seen } = mountBoard();
    fireEvent.click(screen.getByRole('button', { name: 'End game' }));
    expect(screen.getByText('End this game?')).toBeTruthy();
    fireEvent.keyDown(document.body, { key: 'ArrowRight' });
    expect(seen).toEqual([]);
  });

  it('does not forward when another modal, menu or dialog is open (command palette, AI menu)', () => {
    const { seen } = mountBoard(() => null);
    for (const attrs of [{ role: 'dialog', 'aria-modal': 'true' }, { role: 'menu' }] as const) {
      const layer = document.createElement('div');
      for (const [k, v] of Object.entries(attrs)) layer.setAttribute(k, v);
      document.body.appendChild(layer);
      fireEvent.keyDown(document.body, { key: 'ArrowLeft' });
      layer.remove();
    }
    expect(seen).toEqual([]);
  });

  it('does nothing once the frame unmounts, or when there is no key target', () => {
    const { seen } = mountBoard();
    cleanup();
    fireEvent.keyDown(document.body, { key: 'ArrowLeft' });
    expect(seen).toEqual([]);
    const ev = createEvent.keyDown(document.body, { key: 'ArrowLeft' });
    mount();
    fireEvent(document.body, ev);
    expect(ev.defaultPrevented).toBe(false);
  });

  it('leaves an arrow the page already handled alone', () => {
    const { seen } = mountBoard();
    const ev = createEvent.keyDown(document.body, { key: 'ArrowLeft', cancelable: true });
    ev.preventDefault();
    fireEvent(document.body, ev);
    expect(seen).toEqual([]);
  });
});
