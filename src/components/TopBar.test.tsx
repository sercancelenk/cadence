import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { Link, MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeData } from '../model';
import { CMD_PALETTE_OPEN_EVENT } from './CommandPalette';

let mobileWeb = false;
let workspace = normalizeData(null);
let persist: { lastSaveError: { reason?: string; error?: string } | null; saving: boolean; hasPendingSave: boolean } = {
  lastSaveError: null,
  saving: false,
  hasPendingSave: false,
};
const TS = '2026-01-01T00:00:00.000Z';

vi.mock('../AccountContext', () => ({ useAccount: () => ({ user: { id: 'u1', email: 'a@example.test' }, logout: vi.fn() }) }));
vi.mock('./ui/Toast', () => ({ useToast: () => ({ showError: vi.fn() }) }));
vi.mock('../AuthContext', () => ({ useSession: () => ({ pinEnabled: false, lockSession: () => {} }) }));
vi.mock('../ThemeContext', () => ({ useTheme: () => ({ theme: 'light', toggle: () => {} }) }));
vi.mock('../lib/runtime', async (orig) => ({
  ...(await orig<typeof import('../lib/runtime')>()),
  useMobileWeb: () => mobileWeb,
}));
vi.mock('../AppDataContext', () => ({
  useAppDataActions: () => ({
    rememberTeam: () => {},
    toggleFavoriteTeam: () => {},
    updateTeam: () => {},
    flushPendingSave: () => Promise.resolve(),
  }),
  usePersistStatus: () => persist,
  useAppDataSelector: <T,>(select: (d: unknown) => T) => select(workspace),
}));
vi.mock('./QuickAddFab', () => ({ QuickAddFab: () => <button type="button">Quick add</button> }));

import { TopBar } from './TopBar';

const QA_KEY = 'cadence.sidebar.quickAccess.v1:u1';
const today = () => {
  const d = new Date();
  return `${String(d.getFullYear()).padStart(4, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const seed = (counts: Record<string, number>) =>
  localStorage.setItem(QA_KEY, JSON.stringify(Object.fromEntries(Object.entries(counts).map(([id, n]) => [id, { [today()]: n }]))));
const mount = (path = '/planning', mobile = false) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <TopBar navCollapsed={false} onToggleNav={() => {}} mobile={mobile} />
    </MemoryRouter>,
  );
const strip = () => screen.queryByRole('navigation', { name: 'Quick access' });
const names = () => within(strip()!).getAllByRole('link').map((a) => a.getAttribute('aria-label'));

beforeEach(() => {
  mobileWeb = false;
  persist = { lastSaveError: null, saving: false, hasPendingSave: false };
  localStorage.clear();
  workspace = {
    ...normalizeData(null),
    teams: [{ id: 't1', name: 'Platform', createdAt: TS }],
  };
});
afterEach(cleanup);

describe('TopBar quick access strip', () => {
  it('renders nothing until a destination has been visited', () => {
    mount();
    expect(strip()).toBeNull();
  });

  it('sits between the breadcrumb and the right-hand group, in the sidebar order, never listing Home', () => {
    seed({ notes: 9, todos: 3, agenda: 1, analytics: 2, home: 50 });
    mount();
    // Analytics has its own top-bar button, so the strip never offers it.
    expect(names()).toEqual(['Agenda', 'To-dos', 'Notes']);
    const header = document.querySelector('header.topbar')!;
    const order = ['Breadcrumb', 'Quick access'].map((n) => screen.getByRole('navigation', { name: n }));
    const search = header.querySelector('.topbar__right')!;
    expect(header.contains(order[0]!) && header.contains(order[1]!)).toBe(true);
    expect(order[0]!.compareDocumentPosition(order[1]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(order[1]!.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('keeps the strip entry and the breadcrumb of a place whose sidebar row is hidden', () => {
    localStorage.setItem('cadence.sidebar.items.v1:u1', JSON.stringify({ agenda: false, sketch: false }));
    seed({ agenda: 4, sketch: 2 });
    mount('/agenda');
    expect(names()).toEqual(['Agenda', 'Sketch']);
    const crumbs = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(crumbs.textContent).toContain('Agenda');
  });

  it('passes the signed-in user to the shortcuts, so a hidden Sketch row makes Utilities current on Sketch', () => {
    localStorage.setItem('cadence.sidebar.items.v1:u1', JSON.stringify({ sketch: false }));
    mount('/utilities/tools/sketch');
    expect(screen.getByRole('link', { name: 'Utilities' }).getAttribute('aria-current')).toBe('page');
  });

  it('offers at most five items, labelled and with a tooltip', () => {
    seed({ agenda: 1, todos: 2, notes: 3, analytics: 4, planning: 5, sketch: 6, home: 9 });
    mount('/guide');
    expect(names()).toHaveLength(5);
    for (const a of within(strip()!).getAllByRole('link')) {
      expect(a.getAttribute('title')).toBe(a.getAttribute('aria-label'));
    }
  });

  it('marks the open destination', () => {
    seed({ notes: 1, todos: 1, agenda: 1 });
    mount('/todos');
    expect(within(strip()!).getByRole('link', { name: 'To-dos' }).getAttribute('aria-current')).toBe('page');
  });

  it('only offers what the lite mobile-web menu lists', () => {
    mobileWeb = true;
    seed({ notes: 1, todos: 1, agenda: 1, analytics: 9, sketch: 9 });
    mount();
    expect(names()).toEqual(['Agenda', 'To-dos', 'Notes']);
  });

  it('counts a navigation once, even though the bar re-renders', () => {
    render(
      <MemoryRouter initialEntries={['/planning']}>
        <TopBar navCollapsed={false} onToggleNav={() => {}} />
        <Link to="/agenda">go to agenda</Link>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('link', { name: 'go to agenda' }));
    expect(JSON.parse(localStorage.getItem(QA_KEY) ?? '{}')).toEqual({ agenda: { [today()]: 1 } });
  });
});

describe('TopBar sidebar toggle', () => {
  const toggles = () => screen.queryAllByRole('button', { name: 'Toggle sidebar' });

  it('is not in the desktop bar: the sidebar owns it, and the left group starts with back and forward', () => {
    mount();
    expect(toggles()).toHaveLength(0);
    const first = document.querySelector('.topbar__left')!.querySelector('button, a');
    expect(first?.getAttribute('aria-label')).toMatch(/back/i);
  });

  it('is the first control of the phone bar, once, wired to the handler', () => {
    const onToggleNav = vi.fn();
    render(
      <MemoryRouter initialEntries={['/planning']}>
        <TopBar navCollapsed onToggleNav={onToggleNav} mobile />
      </MemoryRouter>,
    );
    expect(toggles()).toHaveLength(1);
    expect(document.querySelector('.topbar__left')!.querySelector('button')).toBe(toggles()[0]);
    expect(toggles()[0]!.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggles()[0]!);
    expect(onToggleNav).toHaveBeenCalledTimes(1);
  });

  it('says the drawer is open while it is', () => {
    render(
      <MemoryRouter initialEntries={['/planning']}>
        <TopBar navCollapsed={false} onToggleNav={() => {}} mobile />
      </MemoryRouter>,
    );
    expect(toggles()[0]!.getAttribute('aria-expanded')).toBe('true');
  });
});

describe('TopBar team controls', () => {
  it('has no team switcher and no team status select, on a team route too', () => {
    mount('/teams/t1');
    expect(screen.queryByRole('button', { name: /select a team|current team/i })).toBeNull();
    expect(screen.queryByLabelText('Team status')).toBeNull();
    expect(document.querySelector('.team-switcher, .topbar__status')).toBeNull();
  });

  it('links the team name in the breadcrumb to the team overview from a team sub-page', () => {
    mount('/teams/t1/me');
    const crumb = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(within(crumb).getByRole('link', { name: 'Platform' }).getAttribute('href')).toBe('/teams/t1');
    expect(within(crumb).getByRole('link', { name: 'Teams' }).getAttribute('href')).toBe('/teams');
    expect(crumb.querySelector('[aria-current="page"]')?.textContent).toBe('Me');
  });

  it('labels /archive "Archive"', () => {
    mount('/archive');
    expect(screen.getByRole('navigation', { name: 'Breadcrumb' }).textContent).toBe('Archive');
  });
});

describe('TopBar shortcuts', () => {
  it('puts the Utilities, Analytics and AI shortcuts in the right-hand group', () => {
    mount('/todos');
    const group = document.querySelector('.topbar__right .topbar__shortcuts')!;
    const labels = [...group.querySelectorAll('a, button')].map((el) => el.getAttribute('aria-label'));
    expect(labels.slice(0, 2)).toEqual(['Utilities', 'Analytics']);
  });

  it('hides Utilities and Analytics on the lite mobile-web layout', () => {
    mobileWeb = true;
    mount('/todos');
    expect(screen.queryByRole('link', { name: 'Utilities' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Analytics' })).toBeNull();
  });

  it('keeps a long breadcrumb in the left column, away from the buttons', () => {
    workspace = { ...workspace, teams: [{ id: 't1', name: 'A very long team name that keeps going and going', createdAt: TS }] };
    mount('/teams/t1/me');
    const crumb = document.querySelector('.topbar__left .topbar__crumb');
    expect(crumb).not.toBeNull();
    expect(document.querySelector('.topbar__right')!.contains(crumb)).toBe(false);
  });
});

describe('TopBar content', () => {
  it('keeps only the breadcrumb, the strip, the search button and the quick-add button', () => {
    seed({ notes: 1 });
    mount('/todos');
    const header = document.querySelector('header.topbar')!;
    expect([...header.children].map((c) => c.className)).toEqual(['topbar__left', 'topbar__center', 'topbar__right']);
    const right = header.querySelector('.topbar__right')!;
    // The shortcut group comes first, then Search, then the "+" menu.
    expect(right.firstElementChild?.className).toBe('topbar__shortcuts');
    const search = within(right as HTMLElement).getByRole('button', { name: 'Search across notes, teams, people, items and to-dos' });
    const quickAdd = within(right as HTMLElement).getByRole('button', { name: 'Quick add' });
    const shortcuts = right.querySelector('.topbar__shortcuts')!;
    expect(shortcuts.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(search.compareDocumentPosition(quickAdd) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole('button', { name: /theme/i })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Account menu' })).toBeNull();
    expect(header.querySelector('.profile-menu, .topbar__search-text, .topbar__search-kbd')).toBeNull();
  });

  it('keeps the middle column even with no strip items, so the grid stays centred', () => {
    mount();
    expect(strip()).toBeNull();
    expect(document.querySelector('.topbar__center')).not.toBeNull();
  });

  it('has a search icon button with the shortcut tooltip and no visible text, that opens the palette', () => {
    const opened = vi.fn();
    window.addEventListener(CMD_PALETTE_OPEN_EVENT, opened);
    mount();
    const btn = screen.getByRole('button', { name: 'Search across notes, teams, people, items and to-dos' });
    expect(btn.textContent).toBe('');
    expect(btn.getAttribute('data-tone')).toBe('blue');
    expect(btn.getAttribute('title')).toMatch(/^Search \((⌘K|Ctrl\+K)\)$/);
    fireEvent.click(btn);
    fireEvent.keyDown(btn, { key: '/' });
    window.removeEventListener(CMD_PALETTE_OPEN_EVENT, opened);
    expect(opened).toHaveBeenCalledTimes(2);
  });

  it('shows no save status on desktop (the sidebar footer has it)', () => {
    mount();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('keeps the save status in the bar in the phone layout, failure state included', () => {
    mount('/planning', true);
    expect(screen.getByRole('status').getAttribute('data-state')).toBe('saved');
    cleanup();
    persist = { lastSaveError: { reason: 'disk', error: 'full' }, saving: false, hasPendingSave: false };
    mount('/planning', true);
    expect(screen.getByRole('status').getAttribute('data-state')).toBe('error');
  });
});
