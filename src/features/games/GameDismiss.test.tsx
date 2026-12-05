import { cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { GameFrame } from './GameFrame';

afterEach(cleanup);

const info = { rules: ['Rule one.'] };

const mount = () =>
  render(
    <MemoryRouter>
      <GameFrame title="Demo" onNewGame={() => {}} info={info} onEndGame={() => {}} endNeedsConfirm>
        <p>board</p>
      </GameFrame>
    </MemoryRouter>,
  );

const infoDialog = () => screen.queryByRole('dialog', { name: /How to play Demo/ });
const confirmOpen = () => screen.queryByText('End this game?') !== null;
const escape = () => fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });

describe('Escape with the how-to-play dialog and the End game confirm both open', () => {
  it('closes only the most recently opened one, confirm first opened: the dialog goes, the confirm stays', () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'End game' }));
    fireEvent.click(screen.getByRole('button', { name: 'How to play' }));
    expect(infoDialog()).not.toBeNull();
    expect(confirmOpen()).toBe(true);

    escape();
    expect(infoDialog()).toBeNull();
    expect(confirmOpen()).toBe(true);
    // Focus lands back in the layer that is still open, not on a control behind it.
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Keep playing' }));

    escape();
    expect(confirmOpen()).toBe(false);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'End game' }));
  });

  it('closes only the confirm when it was opened last, then the dialog on the next Escape', () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'How to play' }));
    fireEvent.click(screen.getByRole('button', { name: 'End game' }));
    expect(infoDialog()).not.toBeNull();
    expect(confirmOpen()).toBe(true);

    escape();
    expect(confirmOpen()).toBe(false);
    expect(infoDialog()).not.toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }));

    escape();
    expect(infoDialog()).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'How to play' }));
  });

  it('still closes only one layer when focus is on the page body', () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'End game' }));
    fireEvent.click(screen.getByRole('button', { name: 'How to play' }));
    (document.activeElement as HTMLElement | null)?.blur();
    const esc = createEvent.keyDown(document.body, { key: 'Escape' });
    fireEvent(document.body, esc);
    expect(esc.defaultPrevented).toBe(true);
    expect(infoDialog()).toBeNull();
    expect(confirmOpen()).toBe(true);
  });

  it('leaves Escape alone once nothing is open', () => {
    mount();
    const esc = createEvent.keyDown(document.body, { key: 'Escape' });
    fireEvent(document.body, esc);
    expect(esc.defaultPrevented).toBe(false);
  });
});
