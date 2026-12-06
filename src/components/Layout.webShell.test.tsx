import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let width = 390;

function matches(query: string): boolean {
  const m = /max-width:\s*(\d+)px/.exec(query);
  return m ? width <= Number(m[1]) : false;
}

const persist = vi.hoisted(() => ({
  lastSaveError: null,
  dataLossSuspicion: null,
  saving: false,
  hasPendingSave: false,
  clearSaveError: () => {},
}));

vi.mock('../AccountContext', () => ({ useAccount: () => ({ user: { id: 'u1' } }) }));
vi.mock('../AppDataContext', () => ({
  useAppDataActions: () => ({ flushPendingSave: () => Promise.resolve() }),
  usePersistStatus: () => persist,
}));
vi.mock('./TopBar', () => ({
  TopBar: ({ onToggleNav, mobile }: { onToggleNav: () => void; mobile?: boolean }) => (
    <header>
      {mobile ? (
        <button type="button" onClick={onToggleNav}>
          menu
        </button>
      ) : null}
    </header>
  ),
}));
vi.mock('./AppSidebar', () => ({
  AppSidebar: ({ allDestinations }: { allDestinations?: boolean }) => (
    <aside className="app-sidebar" data-testid="sidebar" data-all={String(!!allDestinations)}>
      <a href="/agenda">Agenda</a>
      <a href="/analytics">Analytics</a>
    </aside>
  ),
}));
vi.mock('./BackToTopFab', () => ({ BackToTopFab: () => null }));

import { Layout } from './Layout';

const shell = () => document.querySelector('.app-shell') as HTMLElement;
const drawerOpen = () => shell().classList.contains('app-shell--drawer-open');

function mount(path = '/todos') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/todos" element={<button type="button">page button</button>} />
          <Route path="/settings" element={<div>settings</div>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

function pressEscape() {
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  });
}

function setElectron(on: boolean) {
  const w = window as unknown as { cadence?: unknown };
  if (on) w.cadence = { saveData: () => Promise.resolve({ ok: true }) };
  else delete w.cadence;
}

beforeEach(() => {
  width = 390;
  setElectron(false);
  document.title = 'Cadence';
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return matches(query);
    },
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});
afterEach(() => {
  cleanup();
  setElectron(false);
  vi.unstubAllGlobals();
});

describe('phone drawer on the web', () => {
  it('asks the sidebar for every destination', () => {
    mount();
    expect(screen.getByTestId('sidebar').dataset.all).toBe('true');
  });

  it('moves focus into the drawer on open, closes on Escape and gives focus back to More', () => {
    mount();
    const more = screen.getByRole('button', { name: 'More' });
    more.focus();
    fireEvent.click(more);
    expect(drawerOpen()).toBe(true);
    expect(document.activeElement).toBe(within(screen.getByTestId('sidebar')).getByRole('link', { name: 'Agenda' }));

    pressEscape();
    expect(drawerOpen()).toBe(false);
    expect(document.activeElement).toBe(more);
  });

  it('gives focus back to the top-bar menu button when that opened the drawer', () => {
    mount();
    const menu = screen.getByRole('button', { name: 'menu' });
    menu.focus();
    fireEvent.click(menu);
    expect(drawerOpen()).toBe(true);
    pressEscape();
    expect(document.activeElement).toBe(menu);
  });
});

describe('phone drawer in the desktop app (unchanged)', () => {
  it('keeps the sidebar list and ignores Escape', () => {
    setElectron(true);
    mount();
    expect(screen.getByTestId('sidebar').dataset.all).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    expect(drawerOpen()).toBe(true);
    pressEscape();
    expect(drawerOpen()).toBe(true);
  });
});

describe('skip link', () => {
  it('is the first focusable element of the shell and moves focus to the page content', () => {
    width = 1440;
    mount();
    const first = shell().querySelector<HTMLElement>('a[href], button, input, select, textarea, [tabindex]');
    expect(first?.textContent).toBe('Skip to content');
    fireEvent.click(first!);
    const main = document.getElementById('main-content');
    expect(document.activeElement).toBe(main);
    // The tabindex exists only while focus is on <main>.
    act(() => screen.getByRole('button', { name: 'page button' }).focus());
    expect(main?.hasAttribute('tabindex')).toBe(false);
  });
});

describe('tab title', () => {
  it('follows the page on the web', () => {
    width = 1440;
    mount('/todos');
    expect(document.title).toBe('To-dos · Cadence');
    cleanup();
    mount('/settings');
    expect(document.title).toBe('Settings · Cadence');
  });

  it('stays exactly as it was in the desktop app', () => {
    width = 1440;
    setElectron(true);
    document.title = 'Cadence — desktop window';
    mount('/todos');
    expect(document.title).toBe('Cadence — desktop window');
  });
});
