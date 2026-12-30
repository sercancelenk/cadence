import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeData } from '../model';

let gamesOn = true;

vi.mock('../lib/runtime', () => ({ useMobileWeb: () => false }));
vi.mock('../lib/features', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/features')>()),
  useFeatures: () => ({ features: { ai: false, aiPeople: true, aiFocusNote: true, games: gamesOn } }),
}));
vi.mock('../lib/appBranding', () => ({ brandIconUrl: () => 'logo.png' }));
vi.mock('../AccountContext', () => ({ useAccount: () => ({ user: { id: 'u1' } }) }));
vi.mock('../AppDataContext', () => ({
  useAppDataSelector: (select: (d: ReturnType<typeof normalizeData>) => unknown) => select(normalizeData(null)),
}));
// Stands in for the bottom-left toolbar, so the test can see that it is always there.
vi.mock('./AppSidebarFooter', () => ({ AppSidebarFooter: () => <div data-testid="sidebar-footer" /> }));

import { AppSidebar } from './AppSidebar';
import { setSidebarItemShown, sidebarItemsKey } from './sidebarPrefs';

const DEFAULT_ROWS = ['Home', 'Agenda', 'Planning', 'To-dos', 'Notes', 'Labels', 'Sketch', 'Document', 'JSON / YAML', 'Teams'];

function mount(path = '/planning', opts: { userId?: string; allDestinations?: boolean } = {}) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppSidebar collapsed={false} userId={opts.userId ?? 'u1'} allDestinations={opts.allDestinations} />
    </MemoryRouter>,
  );
}
const rows = () => screen.getByRole('navigation', { name: 'Workspace' }).querySelectorAll('a');
const rowNames = () => Array.from(rows()).map((a) => a.getAttribute('title'));
const active = () => Array.from(document.querySelectorAll('a.app-sidebar__link--active')).map((a) => a.getAttribute('title'));

beforeEach(() => {
  gamesOn = true;
  localStorage.clear();
});
afterEach(cleanup);

describe('AppSidebar with the user’s chosen rows', () => {
  it('shows the default rows and the footer when nothing is chosen', () => {
    mount();
    expect(rowNames()).toEqual(DEFAULT_ROWS);
    expect(screen.getByTestId('sidebar-footer')).toBeTruthy();
  });

  it('shows the chosen rows, keeps the fixed four and the footer', () => {
    localStorage.setItem(
      sidebarItemsKey('u1'),
      JSON.stringify({ agenda: false, sketch: false, document: false, structured: false, teams: false, time: true, home: false }),
    );
    mount();
    expect(rowNames()).toEqual(['Home', 'Planning', 'To-dos', 'Notes', 'Labels', 'Time']);
    expect(screen.getByTestId('sidebar-footer')).toBeTruthy();
  });

  it('follows a change made while it is on screen', () => {
    mount();
    act(() => setSidebarItemShown('u1', 'erd', true));
    expect(rowNames()).toEqual([...DEFAULT_ROWS, 'ER diagram']);
    act(() => setSidebarItemShown('u1', 'agenda', false));
    expect(rowNames()).not.toContain('Agenda');
  });

  it('uses the choice of the signed-in account only', () => {
    localStorage.setItem(sidebarItemsKey('u2'), JSON.stringify({ agenda: false }));
    mount('/planning', { userId: 'u1' });
    expect(rowNames()).toEqual(DEFAULT_ROWS);
  });

  it('follows a change of account on an already mounted sidebar', () => {
    localStorage.setItem(sidebarItemsKey('u1'), JSON.stringify({ time: true }));
    localStorage.setItem(sidebarItemsKey('u2'), JSON.stringify({ agenda: false, teams: false }));
    const at = (userId: string) => (
      <MemoryRouter initialEntries={['/planning']}>
        <AppSidebar collapsed={false} userId={userId} />
      </MemoryRouter>
    );
    const { rerender } = render(at('u1'));
    expect(rowNames()).toEqual([...DEFAULT_ROWS, 'Time']);
    rerender(at('u2'));
    expect(rowNames()).toEqual(DEFAULT_ROWS.filter((n) => n !== 'Agenda' && n !== 'Teams'));
    rerender(at(''));
    expect(rowNames()).toEqual(DEFAULT_ROWS);
    rerender(at('u1'));
    expect(rowNames()).toEqual([...DEFAULT_ROWS, 'Time']);
  });

  it('marks no row on the page of a hidden place, and the right row once it is shown', () => {
    localStorage.setItem(sidebarItemsKey('u1'), JSON.stringify({ agenda: false }));
    mount('/agenda');
    expect(active()).toEqual([]);
    cleanup();
    localStorage.setItem(sidebarItemsKey('u1'), JSON.stringify({ time: true }));
    mount('/utilities/tools/time');
    expect(active()).toEqual(['Time']);
  });

  it('leaves the phone drawer’s full list alone', () => {
    localStorage.setItem(sidebarItemsKey('u1'), JSON.stringify({ agenda: false, teams: false, time: true }));
    mount('/planning', { allDestinations: true });
    expect(rowNames()).toEqual([...DEFAULT_ROWS, 'Utilities', 'Analytics', 'Games']);
  });
});
