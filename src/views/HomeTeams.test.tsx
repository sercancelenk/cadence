import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyData, type AppData } from '../core/model';

const TS = '2026-01-01T00:00:00.000Z';
const actions = vi.hoisted(() => ({
  addTeam: vi.fn(),
  removeTeam: vi.fn(),
  updateTeam: vi.fn((..._args: unknown[]) => true),
  toggleFavoriteTeam: vi.fn(),
}));
let workspace: AppData;

vi.mock('../AppDataContext', () => ({ useAppData: () => ({ data: workspace, ...actions }) }));
vi.mock('../components/ui/ConfirmProvider', () => ({ useConfirm: () => ({ confirm: vi.fn() }) }));

import { HomeTeams } from './HomeTeams';

beforeEach(() => {
  Object.values(actions).forEach((f) => f.mockClear());
  workspace = {
    ...emptyData(),
    teams: [{ id: 't1', name: 'Platform', createdAt: TS, status: 'active' }],
  };
});
afterEach(cleanup);

// The top-bar team switcher is gone: the Teams page is where a team is opened, starred and given a status.
describe('HomeTeams (the team chooser)', () => {
  const mount = () =>
    render(
      <MemoryRouter>
        <HomeTeams />
      </MemoryRouter>,
    );

  it('opens a team overview from its card', () => {
    mount();
    expect(screen.getByRole('link', { name: 'Open team overview' }).getAttribute('href')).toBe('/teams/t1');
  });

  it('toggles a favourite', () => {
    mount();
    fireEvent.click(screen.getByTitle('Add to favourites'));
    expect(actions.toggleFavoriteTeam).toHaveBeenCalledWith('t1');
  });

  it('changes a team status', () => {
    mount();
    fireEvent.change(screen.getByRole('combobox', { name: 'Platform status' }), { target: { value: 'paused' } });
    expect(actions.updateTeam).toHaveBeenCalledWith('t1', { status: 'paused' });
  });
});
