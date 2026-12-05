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
