import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyData, type AppData } from '../core/model';

const TS = '2026-01-01T00:00:00.000Z';
const actions = vi.hoisted(() => ({
  addItem: vi.fn(),
  toggleItemDone: vi.fn(),
  updateTeam: vi.fn((..._args: unknown[]) => true),
}));
let workspace: AppData;

vi.mock('../AppDataContext', () => ({ useAppData: () => ({ data: workspace, ...actions }) }));

import { TeamDashboard } from './TeamDashboard';

const mount = (path = '/teams/t1') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/teams/:teamId" element={<TeamDashboard />} />
        <Route path="/teams" element={<p>teams page</p>} />
      </Routes>
    </MemoryRouter>,
  );

beforeEach(() => {
  actions.updateTeam.mockClear();
  workspace = { ...emptyData(), teams: [{ id: 't1', name: 'Platform', createdAt: TS, status: 'paused' }] };
});
afterEach(cleanup);

describe('TeamDashboard status', () => {
  it('shows the team status select in the page header, with the same options as the Teams page', () => {
    mount();
    const select = screen.getByRole('combobox', { name: 'Team status' }) as HTMLSelectElement;
    expect(select.closest('.page-head')).not.toBeNull();
    expect(select.value).toBe('paused');
    expect(Array.from(select.options).map((o) => o.value)).toEqual(['active', 'paused', 'archived']);
  });

  it('defaults to active when the team has no status', () => {
    workspace = { ...emptyData(), teams: [{ id: 't1', name: 'Platform', createdAt: TS }] };
    mount();
    expect((screen.getByRole('combobox', { name: 'Team status' }) as HTMLSelectElement).value).toBe('active');
  });

  it('changes the status of this team through updateTeam', () => {
    mount();
    fireEvent.change(screen.getByRole('combobox', { name: 'Team status' }), { target: { value: 'archived' } });
    expect(actions.updateTeam).toHaveBeenCalledTimes(1);
    expect(actions.updateTeam).toHaveBeenCalledWith('t1', { status: 'archived' });
  });

  it('does not write on mount or re-render', () => {
    const view = mount();
    view.rerender(
      <MemoryRouter initialEntries={['/teams/t1']}>
        <Routes>
          <Route path="/teams/:teamId" element={<TeamDashboard />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(actions.updateTeam).not.toHaveBeenCalled();
  });

  it('writes to the team now shown after moving to another team in the same view', () => {
    workspace = {
      ...emptyData(),
      teams: [
        { id: 't1', name: 'Platform', createdAt: TS, status: 'paused' },
        { id: 't2', name: 'Growth', createdAt: TS, status: 'active' },
      ],
    };
    render(
      <MemoryRouter initialEntries={['/teams/t1']}>
        <Routes>
          <Route
            path="/teams/:teamId"
            element={
              <>
                <Link to="/teams/t2">go t2</Link>
                <TeamDashboard />
              </>
            }
          />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByText('go t2'));
    const select = screen.getByRole('combobox', { name: 'Team status' }) as HTMLSelectElement;
    expect(select.value).toBe('active');
    fireEvent.change(select, { target: { value: 'paused' } });
    expect(actions.updateTeam).toHaveBeenCalledTimes(1);
    expect(actions.updateTeam).toHaveBeenCalledWith('t2', { status: 'paused' });
  });
});
