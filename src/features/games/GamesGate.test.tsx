import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let gamesOn = true;
let loading = false;
vi.mock('../../lib/features', () => ({ useFeatures: () => ({ features: { games: gamesOn }, loading }) }));

import { GamesGate } from './GamesGate';

function mount(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/" element={<p>Home route</p>} />
        <Route path="games" element={<GamesGate />}>
          <Route index element={<p>Hub route</p>} />
          <Route path="2048" element={<p>2048 route</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  gamesOn = true;
  loading = false;
});
afterEach(cleanup);

describe('GamesGate', () => {
  it('renders the page when the flag is on', () => {
    mount('/games/2048');
    expect(screen.getByText('2048 route')).toBeTruthy();
  });

  it('lands on Home when the flag is off, for the hub and for a game URL', () => {
    gamesOn = false;
    mount('/games/2048');
    expect(screen.getByText('Home route')).toBeTruthy();
    cleanup();
    mount('/games');
    expect(screen.getByText('Home route')).toBeTruthy();
  });

  it('decides nothing while the policy is still loading', () => {
    gamesOn = false;
    loading = true;
    const { container } = mount('/games/2048');
    expect(container.textContent).toBe('');
  });
});
