import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeData } from '../model';

let mobileWeb = false;
let aiOn = false;
let gamesOn = false;
const openAiTool = vi.hoisted(() => vi.fn());
let workspace = normalizeData(null);

vi.mock('../lib/runtime', () => ({ useMobileWeb: () => mobileWeb }));
vi.mock('../lib/ai/launcher', () => ({ openAiTool }));
vi.mock('../lib/features', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/features')>()),
  useFeatures: () => ({ features: { ai: aiOn, aiPeople: true, aiFocusNote: true, games: gamesOn } }),
}));
vi.mock('../lib/appBranding', () => ({ brandIconUrl: () => 'logo.png' }));
vi.mock('../AccountContext', () => ({ useAccount: () => ({ user: { id: 'u1' } }) }));
vi.mock('../AppDataContext', () => ({
  useAppDataSelector: (select: (d: ReturnType<typeof normalizeData>) => unknown) => select(workspace),
}));
vi.mock('./AppSidebarFooter', () => ({ AppSidebarFooter: () => null }));

import { AppSidebar } from './AppSidebar';

const GROUPS_KEY = 'cadence.sidebar.collapsedGroups.v1:u1';

function mount(path = '/agenda', collapsed = false) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppSidebar collapsed={collapsed} />
    </MemoryRouter>,
  );
}
const linkNames = (scope: HTMLElement = document.body) =>
  Array.from(scope.querySelectorAll('a')).map((a) => a.textContent?.trim());

beforeEach(() => {
  mobileWeb = false;
  aiOn = false;
  gamesOn = false;
  openAiTool.mockClear();
  workspace = normalizeData(null);
  localStorage.clear();
});
afterEach(cleanup);

describe('AppSidebar layout', () => {
  it('is one flat list of the ten daily places, in the agreed order', () => {
    mount();
    expect(linkNames()).toEqual(['Home', 'Agenda', 'Planning', 'To-dos', 'Notes', 'Labels', 'Sketch', 'Document', 'JSON / YAML', 'Teams']);
  });

  it('has no group headings and nothing to fold', () => {
    mount();
    expect(screen.queryAllByRole('button')).toEqual([]);
    expect(document.querySelector('.app-sidebar__section-label')).toBeNull();
    expect(document.querySelector('[aria-expanded]')).toBeNull();
    expect(document.querySelector('.app-sidebar__nav')!.firstElementChild?.textContent).toMatch(/Home/);
  });

  it('moved Analytics, Games, Utilities, Time, ER diagram and AI out to the top bar', () => {
    aiOn = true;
    gamesOn = true;
    workspace = { ...normalizeData(null), aiSettings: { provider: 'openai', apiKey: 'sk-test-key-12345', model: 'm' } as never };
    mount();
    for (const name of ['Analytics', 'Games', 'Utilities', 'Others', 'Time', 'ER diagram', 'Set up AI']) {
      expect(screen.queryByRole('link', { name }), name).toBeNull();
    }
    expect(screen.queryByRole('button', { name: /Ask your workspace|Weekly digest|AI/ })).toBeNull();
  });

  it('points the daily tools at their pages', () => {
    mount();
    const href = (name: string) => screen.getByRole('link', { name }).getAttribute('href');
    expect(href('Sketch')).toBe('/utilities/tools/sketch');
    expect(href('Document')).toBe('/utilities/document');
    expect(href('JSON / YAML')).toBe('/utilities/structured');
    expect(href('Teams')).toBe('/teams');
  });

  it('lists every destination in the web phone drawer (the shell passes allDestinations there)', () => {
    mobileWeb = true;
    gamesOn = true;
    render(
      <MemoryRouter initialEntries={['/agenda']}>
        <AppSidebar collapsed={false} allDestinations />
      </MemoryRouter>,
    );
    expect(linkNames()).toEqual([
      'Home', 'Agenda', 'Planning', 'To-dos', 'Notes', 'Labels', 'Sketch', 'Document', 'JSON / YAML', 'Teams', 'Utilities', 'Analytics', 'Games',
    ]);
  });

  it('ignores a collapsed-groups value saved by an older version, and leaves it in place', () => {
    localStorage.setItem(GROUPS_KEY, JSON.stringify(['workspace', 'people', 'utilities']));
    mount('/utilities/document');
    expect(linkNames()).toHaveLength(10);
    expect(localStorage.getItem(GROUPS_KEY)).toBe(JSON.stringify(['workspace', 'people', 'utilities']));
    cleanup();
    localStorage.setItem(GROUPS_KEY, '{not json');
    mount('/agenda');
    expect(linkNames()).toHaveLength(10);
    expect(localStorage.getItem(GROUPS_KEY)).toBe('{not json');
  });

  it('renders the icon rail with every row reachable by its tooltip and name', () => {
    mount('/agenda', true);
    expect(document.querySelectorAll('.app-sidebar__link')).toHaveLength(10);
    expect(screen.getByTitle('Sketch')).toBeTruthy();
    expect(screen.getByTitle('Teams')).toBeTruthy();
    expect(document.querySelector('.app-sidebar__link span:not(.app-sidebar__ic)')).toBeNull();
  });
});

describe('AppSidebar badges', () => {
  it('keeps the open to-do count and the notes count, right after the label', () => {
    const base = normalizeData(null);
    workspace = {
      ...base,
      todoGroups: [{ id: 'g1', name: 'Inbox', createdAt: '2026-01-01T00:00:00.000Z' } as never],
      todoItems: [
        { id: 'a', groupId: 'g1', title: 'a', status: 'todo' } as never,
        { id: 'b', groupId: 'g1', title: 'b', status: 'done' } as never,
      ],
      notes: [{ id: 'n1', title: 'one', body: '' } as never, { id: 'n2', title: 'two', body: '' } as never],
    };
    mount();
    const todos = screen.getByRole('link', { name: /To-dos/ });
    expect(todos.querySelector('.app-sidebar__badge')?.textContent).toBe('1');
    expect(todos.getAttribute('title')).toBe('To-dos');
    expect(screen.getByRole('link', { name: /Notes/ }).querySelector('.app-sidebar__badge')?.textContent).toBe('2');
  });

  it('warns on the to-do badge when every list is archived', () => {
    workspace = {
      ...normalizeData(null),
      todoGroups: [{ id: 'g1', name: 'Old', createdAt: '2026-01-01T00:00:00.000Z', archived: true } as never],
      todoItems: [{ id: 'a', groupId: 'g1', title: 'a', status: 'todo' } as never],
    };
    mount();
    const badge = screen.getByRole('link', { name: /To-dos/ }).querySelector('.app-sidebar__badge');
    expect(badge?.className).toContain('app-sidebar__badge--warn');
  });

  it('explains the warning on the badge itself while the row keeps the plain name', () => {
    workspace = {
      ...normalizeData(null),
      todoGroups: [{ id: 'g1', name: 'Old', createdAt: '2026-01-01T00:00:00.000Z', archived: true } as never],
      todoItems: [{ id: 'a', groupId: 'g1', title: 'a', status: 'todo' } as never],
    };
    mount();
    const link = screen.getByRole('link', { name: /To-dos/ });
    const badge = link.querySelector('.app-sidebar__badge');
    expect(link.getAttribute('title')).toBe('To-dos');
    expect(badge?.getAttribute('title')).toBe('1 open todo hidden in 1 archived list');
    expect(badge?.getAttribute('aria-label')).toBe(badge?.getAttribute('title'));
  });

  it('gives a plain to-do badge no title of its own', () => {
    workspace = {
      ...normalizeData(null),
      todoGroups: [{ id: 'g1', name: 'Inbox', createdAt: '2026-01-01T00:00:00.000Z' } as never],
      todoItems: [{ id: 'a', groupId: 'g1', title: 'a', status: 'todo' } as never],
    };
    mount();
    const badge = screen.getByRole('link', { name: /To-dos/ }).querySelector('.app-sidebar__badge');
    expect(badge?.hasAttribute('title')).toBe(false);
  });

  it('uses singular and plural forms in the badge labels', () => {
    const todo = (id: string) => ({ id, groupId: 'g1', title: id, status: 'todo' }) as never;
    const note = (id: string, locked = false) => ({ id, title: id, body: '', locked }) as never;
    const group = (id: string, archived = false) => ({ id, name: id, createdAt: '2026-01-01T00:00:00.000Z', archived }) as never;
    const label = (name: RegExp) => screen.getByRole('link', { name }).querySelector('.app-sidebar__badge')?.getAttribute('aria-label');

    workspace = { ...normalizeData(null), todoGroups: [group('g1')], todoItems: [todo('a')], notes: [note('n1', true)] };
    mount();
    expect(label(/To-dos/)).toBe('1 open todo');
    expect(label(/Notes/)).toBe('1 note, 1 locked');
    cleanup();

    workspace = {
      ...normalizeData(null),
      todoGroups: [group('g1', true), group('g2', true)],
      todoItems: [todo('a'), todo('b')],
      notes: [note('n1', true), note('n2', true), note('n3')],
    };
    mount();
    expect(label(/To-dos/)).toBe('2 open todos hidden in 2 archived lists');
    expect(label(/Notes/)).toBe('3 notes, 2 locked');
  });
});

describe('AppSidebar tooltips', () => {
  const titles = () => Array.from(document.querySelectorAll('.app-sidebar__link')).map((a) => a.getAttribute('title'));

  it('shows only the destination name on every row, in the full sidebar and in the icon rail', () => {
    const expected = ['Home', 'Agenda', 'Planning', 'To-dos', 'Notes', 'Labels', 'Sketch', 'Document', 'JSON / YAML', 'Teams'];
    mount();
    expect(titles()).toEqual(expected);
    cleanup();
    mount('/agenda', true);
    expect(titles()).toEqual(expected);
  });

  it('keeps the Notes and To-dos tooltips to the name when they carry counts, and the counts stay in the badge text', () => {
    workspace = {
      ...normalizeData(null),
      todoGroups: [{ id: 'g1', name: 'Inbox', createdAt: '2026-01-01T00:00:00.000Z' } as never],
      todoItems: [{ id: 'a', groupId: 'g1', title: 'a', status: 'todo' } as never],
      notes: [
        { id: 'n1', title: 'one', body: '', locked: true } as never,
        { id: 'n2', title: 'two', body: '' } as never,
      ],
    };
    mount();
    const notes = screen.getByRole('link', { name: /Notes/ });
    expect(notes.getAttribute('title')).toBe('Notes');
    expect(notes.querySelector('.app-sidebar__badge')?.getAttribute('aria-label')).toBe('2 notes, 1 locked');
    expect(screen.getByRole('link', { name: /To-dos/ }).getAttribute('title')).toBe('To-dos');
  });

  it('keeps the archived warning on the to-do badge while the tooltip stays the name', () => {
    workspace = {
      ...normalizeData(null),
      todoGroups: [{ id: 'g1', name: 'Old', createdAt: '2026-01-01T00:00:00.000Z', archived: true } as never],
      todoItems: [{ id: 'a', groupId: 'g1', title: 'a', status: 'todo' } as never],
    };
    mount();
    const todos = screen.getByRole('link', { name: /To-dos/ });
    expect(todos.getAttribute('title')).toBe('To-dos');
    expect(todos.querySelector('.app-sidebar__badge')?.getAttribute('aria-label')).toBe('1 open todo hidden in 1 archived list');
  });

  it('names the team sub-rows by their visible label', () => {
    workspace = { ...normalizeData(null), teams: [{ id: 't1', name: 'Core' } as never] };
    mount('/teams/t1');
    const rows = Array.from(document.querySelectorAll('.app-sidebar__team .app-sidebar__link'));
    expect(rows.map((a) => a.textContent?.trim())).toEqual(['Overview', 'Me', 'My leader', 'Skip-level', 'Members']);
    for (const a of rows) expect(a.getAttribute('title')).toBe(a.textContent?.trim());
  });
});

describe('AppSidebar active state', () => {
  const active = () => Array.from(document.querySelectorAll('a[aria-current="page"]')).map((a) => a.textContent?.trim());

  it('marks the one row of the page being viewed', () => {
    mount('/utilities/tools/sketch');
    expect(active()).toEqual(['Sketch']);
    cleanup();
    mount('/utilities/structured');
    expect(active()).toEqual(['JSON / YAML']);
    cleanup();
    mount('/');
    expect(active()).toEqual(['Home']);
  });

  it('marks nothing on a page that now lives in the top bar', () => {
    mount('/analytics');
    expect(active()).toEqual([]);
    cleanup();
    mount('/utilities/tools/hash');
    expect(active()).toEqual([]);
  });

  it('shows the team links when a team is open', () => {
    workspace = { ...normalizeData(null), teams: [{ id: 't1', name: 'Platform' } as never] };
    mount('/teams/t1');
    expect(screen.getByRole('link', { name: 'Overview' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Members' })).toBeTruthy();
  });
});

describe('icon-only sidebar', () => {
  it('does not indent the team items, so their icons line up with the rest of the rail', async () => {
    const { readFileSync } = await import('node:fs');
    const css = readFileSync(`${process.cwd()}/src/styles/shell.css`, 'utf8');
    const rule = css.match(/\.app-shell--nav-collapsed \.app-sidebar__team\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(rule).toMatch(/margin:\s*4px 0 0\s*;/);
    expect(rule).toMatch(/padding-left:\s*0/);
    expect(rule).toMatch(/border-left:\s*0|border-left:\s*none/);
  });
});

describe('AppSidebar icon colours', () => {
  const TONES = ['amber', 'coral', 'orange', 'green', 'blue', 'pink', 'violet', 'teal', 'slate', 'ai'];

  it('gives every menu icon a colour tone, spread over several hues', () => {
    mount('/agenda');
    const icons = [...document.querySelectorAll('.app-sidebar__ic')];
    expect(icons).toHaveLength(10);
    const tones = icons.map((el) => el.getAttribute('data-tone'));
    for (const tone of tones) expect(TONES).toContain(tone);
    expect(new Set(tones).size).toBeGreaterThanOrEqual(6);
  });

  it('colours the same destination the same way wherever it appears', () => {
    mount();
    const toneOf = (name: string) => screen.getByRole('link', { name }).querySelector('.app-sidebar__ic')?.getAttribute('data-tone');
    expect(toneOf('To-dos')).toBe('green');
    expect(toneOf('Notes')).toBe('blue');
    expect(toneOf('Planning')).toBe('orange');
    expect(toneOf('Agenda')).not.toBe(toneOf('Notes'));
  });
});

describe('AppSidebar and the quick access strip', () => {
  // The strip lives in the top bar (TopBar.test.tsx). The sidebar neither draws it nor counts visits.
  const QA_KEY = 'cadence.sidebar.quickAccess.v1:u1';
  const today = () => {
    const d = new Date();
    return `${String(d.getFullYear()).padStart(4, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  it('does not draw the strip, expanded or as the rail, even with visits on record', () => {
    localStorage.setItem(QA_KEY, JSON.stringify({ notes: { [today()]: 9 }, todos: { [today()]: 3 } }));
    mount('/planning');
    expect(screen.queryByRole('navigation', { name: 'Quick access' })).toBeNull();
    cleanup();
    mount('/planning', true);
    expect(screen.queryByRole('navigation', { name: 'Quick access' })).toBeNull();
  });

  it('does not count a visit when the user clicks a sidebar link', () => {
    mount('/planning');
    fireEvent.click(screen.getByRole('link', { name: 'Agenda' }));
    expect(localStorage.getItem(QA_KEY)).toBeNull();
  });
});

describe('AppSidebar toggle', () => {
  const mountWith = (collapsed: boolean, onToggleNav?: () => void) =>
    render(
      <MemoryRouter initialEntries={['/agenda']}>
        <AppSidebar collapsed={collapsed} onToggleNav={onToggleNav} />
      </MemoryRouter>,
    );
  const toggle = () => screen.getByRole('button', { name: 'Toggle sidebar' });

  it('is one button, first in the sidebar, inside the brand row', () => {
    mountWith(false, () => {});
    expect(screen.getAllByRole('button', { name: 'Toggle sidebar' })).toHaveLength(1);
    const aside = screen.getByRole('complementary', { name: 'Main navigation' });
    expect(aside.querySelector('button, a')).toBe(toggle());
    expect(toggle().closest('.app-sidebar__brand')).not.toBeNull();
    expect(toggle().getAttribute('title')).toBe('Toggle sidebar');
  });

  it('says the sidebar is expanded while it is, and not once it is the rail', () => {
    const { rerender } = mountWith(false, () => {});
    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    rerender(
      <MemoryRouter initialEntries={['/agenda']}>
        <AppSidebar collapsed onToggleNav={() => {}} />
      </MemoryRouter>,
    );
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
  });

  it('is the same DOM node in both states, so focus survives the switch', () => {
    const { rerender } = mountWith(false, () => {});
    const before = toggle();
    before.focus();
    rerender(
      <MemoryRouter initialEntries={['/agenda']}>
        <AppSidebar collapsed onToggleNav={() => {}} />
      </MemoryRouter>,
    );
    expect(toggle()).toBe(before);
    expect(document.activeElement).toBe(before);
  });

  it('calls the handler once per click', () => {
    const onToggleNav = vi.fn();
    mountWith(false, onToggleNav);
    fireEvent.click(toggle());
    expect(onToggleNav).toHaveBeenCalledTimes(1);
  });

  it('is absent when the shell passes no handler (the phone drawer; the top bar owns the toggle there)', () => {
    mountWith(false);
    expect(screen.queryByRole('button', { name: 'Toggle sidebar' })).toBeNull();
  });
});
