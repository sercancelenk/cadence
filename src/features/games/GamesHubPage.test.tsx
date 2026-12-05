import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let userId = 'u1';
vi.mock('../../providers/AccountContext', () => ({ useAccount: () => ({ user: userId ? { id: userId } : null }) }));

import { GamesHubPage } from './GamesHubPage';
import { writeGameSlot } from './gamesStorage';

const mount = () =>
  render(
    <MemoryRouter>
      <GamesHubPage />
    </MemoryRouter>,
  );

beforeEach(() => {
  localStorage.clear();
  userId = 'u1';
});
afterEach(cleanup);

describe('GamesHubPage', () => {
  it('shows three playable cards', () => {
    mount();
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['2048', 'Pathway', 'Sudoku']);
    expect(screen.getAllByRole('link')).toHaveLength(3);
    expect(screen.queryByText('Coming soon')).toBeNull();
  });

  it('shows the break reminder row, off by default', () => {
    mount();
    expect((screen.getByRole('switch', { name: 'Break reminder' }) as HTMLInputElement).checked).toBe(false);
  });

  it('links Pathway and Sudoku to their pages', () => {
    mount();
    expect(screen.getByRole('link', { name: /Pathway/ }).getAttribute('href')).toBe('/games/pathway');
    expect(screen.getByRole('link', { name: /Sudoku/ }).getAttribute('href')).toBe('/games/sudoku');
  });

  it('shows "Not solved yet" until a puzzle is solved', () => {
    mount();
    expect(within(screen.getByRole('link', { name: /Pathway/ })).getByText('Not solved yet')).toBeTruthy();
    expect(within(screen.getByRole('link', { name: /Sudoku/ })).getByText('Not solved yet')).toBeTruthy();
  });

  it('shows the solved total and the fastest time across sizes and difficulties', () => {
    writeGameSlot('u1', 'pathway', {
      5: { solved: 2, bestMs: 83_000, current: null },
      6: { solved: 1, bestMs: 61_000, current: null },
      7: { solved: 0, bestMs: null, current: null },
    });
    writeGameSlot('u1', 'sudoku', {
      mini: { solved: 4, bestMs: 125_000, current: null },
      easy: { solved: 0, bestMs: null, current: null },
      medium: { solved: 1, bestMs: 700_000, current: null },
      hard: { solved: 0, bestMs: null, current: null },
    });
    mount();
    const pathway = within(screen.getByRole('link', { name: /Pathway/ }));
    expect(pathway.getByText('3', { selector: 'strong' })).toBeTruthy();
    expect(pathway.getByText('1:01')).toBeTruthy();
    const sudoku = within(screen.getByRole('link', { name: /Sudoku/ }));
    expect(sudoku.getByText('5', { selector: 'strong' })).toBeTruthy();
    expect(sudoku.getByText('2:05')).toBeTruthy();
  });

  it('ignores a corrupt Pathway or Sudoku slot', () => {
    localStorage.setItem('cadence.games.v1:u1', '{"pathway":{"5":"x"},"sudoku":7}');
    mount();
    expect(within(screen.getByRole('link', { name: /Pathway/ })).getByText('Not solved yet')).toBeTruthy();
  });

  it('links the 2048 card to /games/2048', () => {
    mount();
    expect(screen.getByRole('link', { name: /2048/ }).getAttribute('href')).toBe('/games/2048');
  });

  it('shows the stored best score of the signed-in user', () => {
    writeGameSlot('u1', '2048', { best: 12340, current: null });
    mount();
    expect(screen.getByText('12,340')).toBeTruthy();
  });

  it('does not show another account\'s best score', () => {
    writeGameSlot('u1', '2048', { best: 12340, current: null });
    userId = 'u2';
    mount();
    expect(screen.queryByText('12,340')).toBeNull();
    expect(within(screen.getByRole('link', { name: /2048/ })).getByText('0')).toBeTruthy();
  });

  it('survives a corrupt stored slot', () => {
    localStorage.setItem('cadence.games.v1:u1', '{"2048":"garbage"}');
    mount();
    expect(within(screen.getByRole('link', { name: /2048/ })).getByText('0')).toBeTruthy();
  });
});
