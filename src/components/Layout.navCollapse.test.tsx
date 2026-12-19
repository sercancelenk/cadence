import { readdirSync, readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let width = 1440;
const listeners = new Set<{ query: string; cb: (e: MediaQueryListEvent) => void }>();

/** Minimal matchMedia over `width`, supporting `(max-width: Npx)` and change events. */
function matches(query: string): boolean {
  const m = /max-width:\s*(\d+)px/.exec(query);
  return m ? width <= Number(m[1]) : false;
}
function setWidth(next: number) {
  width = next;
  for (const l of listeners) l.cb({ matches: matches(l.query) } as MediaQueryListEvent);
}

const persist = vi.hoisted(() => ({
  lastSaveError: null as { reason?: string; error?: string } | null,
  dataLossSuspicion: null,
  clearSaveError: () => {},
}));

vi.mock('../AccountContext', () => ({ useAccount: () => ({ user: { id: 'u1' } }) }));
vi.mock('../AppDataContext', () => ({
  useAppDataActions: () => ({ flushPendingSave: () => Promise.resolve() }),
  usePersistStatus: () => persist,
}));
// The real layout puts the one toggle in the sidebar on desktop and in the top bar on a phone; the mocks
// mirror that so the tests click whichever one the layout exposes.
vi.mock('./TopBar', () => ({
  TopBar: ({ onToggleNav, navCollapsed, mobile }: { onToggleNav: () => void; navCollapsed: boolean; mobile?: boolean }) => (
    <header data-testid="topbar" data-collapsed={String(navCollapsed)} data-mobile={String(!!mobile)}>
      {mobile ? (
        <button type="button" onClick={onToggleNav}>
          toggle
        </button>
      ) : null}
    </header>
  ),
}));
vi.mock('./AppSidebar', () => ({
  AppSidebar: ({ collapsed, onToggleNav, userId }: { collapsed: boolean; onToggleNav?: () => void; userId?: string }) => (
    <aside data-testid="sidebar" data-collapsed={String(collapsed)} data-user-id={userId ?? ''}>
      {onToggleNav ? (
        <button type="button" onClick={onToggleNav}>
          toggle
        </button>
      ) : null}
    </aside>
  ),
}));
vi.mock('./MobileTabBar', () => ({ MobileTabBar: () => null }));
vi.mock('./BackToTopFab', () => ({ BackToTopFab: () => null }));

import { Layout } from './Layout';

const KEY = 'cadence.sidebar.collapsed.v1:u1';
const shell = () => document.querySelector('.app-shell') as HTMLElement;
const collapsed = () => shell().classList.contains('app-shell--nav-collapsed');

function mount() {
  return render(
    <MemoryRouter initialEntries={['/todos']}>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/todos" element={<div>page</div>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  localStorage.clear();
  listeners.clear();
  width = 1440;
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return matches(query);
    },
    media: query,
    addEventListener: (_: string, cb: (e: MediaQueryListEvent) => void) => listeners.add({ query, cb }),
    removeEventListener: (_: string, cb: (e: MediaQueryListEvent) => void) => {
      for (const l of listeners) if (l.cb === cb) listeners.delete(l);
    },
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  persist.lastSaveError = null;
});

describe('Layout sidebar default', () => {
  it('gives the sidebar the signed-in user, whose sidebar choices pick its rows', () => {
    mount();
    expect(screen.getByTestId('sidebar').getAttribute('data-user-id')).toBe('u1');
  });

  it('starts expanded on a wide window', () => {
    mount();
    expect(collapsed()).toBe(false);
  });

  it('starts as the rail below 1000px when the user never chose', () => {
    width = 999;
    mount();
    expect(collapsed()).toBe(true);
  });

  it('keeps the full sidebar at exactly 1000px', () => {
    width = 1000;
    mount();
    expect(collapsed()).toBe(false);
  });

  it('follows the width across 1000px while there is no explicit choice', () => {
    mount();
    act(() => setWidth(900));
    expect(collapsed()).toBe(true);
    act(() => setWidth(1200));
    expect(collapsed()).toBe(false);
  });

  it('lets an explicit expand win on a narrow window, and remembers it', () => {
    width = 900;
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'toggle' }));
    expect(collapsed()).toBe(false);
    expect(localStorage.getItem(KEY)).toBe('false');
    act(() => setWidth(1200));
    act(() => setWidth(900));
    expect(collapsed()).toBe(false);
  });

  it('lets an explicit collapse win on a wide window, and remembers it', () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'toggle' }));
    expect(collapsed()).toBe(true);
    expect(localStorage.getItem(KEY)).toBe('true');
    act(() => setWidth(1600));
    expect(collapsed()).toBe(true);
  });

  it('applies a remembered choice on the next start', () => {
    localStorage.setItem(KEY, 'false');
    width = 800;
    mount();
    expect(collapsed()).toBe(false);
  });
});

describe('Layout phone mode', () => {
  it('keeps the drawer closed on start and ignores the saved desktop choice', () => {
    localStorage.setItem(KEY, 'false');
    width = 600;
    mount();
    expect(shell().classList.contains('app-shell--mobile')).toBe(true);
    expect(shell().classList.contains('app-shell--drawer-open')).toBe(false);
  });

  it('opens the drawer from the toggle without touching the saved choice', () => {
    width = 600;
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'toggle' }));
    expect(shell().classList.contains('app-shell--drawer-open')).toBe(true);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('tells the top bar it is in the phone layout only below the phone breakpoint', () => {
    mount();
    expect(screen.getByTestId('topbar').getAttribute('data-mobile')).toBe('false');
    act(() => setWidth(600));
    expect(screen.getByTestId('topbar').getAttribute('data-mobile')).toBe('true');
  });

  it('hands the toggle to the sidebar on desktop and to the top bar on a phone, never both', () => {
    mount();
    expect(within(screen.getByTestId('sidebar')).getAllByRole('button', { name: 'toggle' })).toHaveLength(1);
    expect(within(screen.getByTestId('topbar')).queryByRole('button', { name: 'toggle' })).toBeNull();
    act(() => setWidth(600));
    expect(within(screen.getByTestId('sidebar')).queryByRole('button', { name: 'toggle' })).toBeNull();
    expect(within(screen.getByTestId('topbar')).getAllByRole('button', { name: 'toggle' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'toggle' })).toHaveLength(1);
  });
});

/**
 * The desktop top bar no longer carries the save status, so the banner is the one save-failure
 * signal outside the sidebar. It must show in every shell mode: expanded, rail, phone drawer shut
 * and open.
 */
describe('Layout save failure banner', () => {
  const banner = () => screen.queryByRole('alert');

  it('shows in the expanded, rail and phone layouts, with the drawer shut and open', () => {
    persist.lastSaveError = { reason: 'io', error: 'disk full' };
    mount();
    expect(collapsed()).toBe(false);
    expect(banner()?.textContent).toMatch(/Autosave failed/);
    fireEvent.click(screen.getByRole('button', { name: 'toggle' }));
    expect(collapsed()).toBe(true);
    expect(banner()?.textContent).toMatch(/disk full/);
    act(() => setWidth(600));
    expect(shell().classList.contains('app-shell--drawer-open')).toBe(false);
    expect(banner()).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'toggle' }));
    expect(shell().classList.contains('app-shell--drawer-open')).toBe(true);
    expect(banner()).not.toBeNull();
  });

  it('names a full browser storage in plain words, without a reason code', () => {
    persist.lastSaveError = {
      reason: 'storage-full',
      error: "This browser's storage for Cadence is full. Your latest changes are not saved here yet. Export a backup now, then free space.",
    };
    mount();
    expect(banner()?.textContent).toMatch(/Browser storage is full/);
    expect(banner()?.textContent).toMatch(/Export a backup now, then free space/);
    expect(banner()?.textContent).not.toMatch(/reason:|Autosave failed/);
  });

  it('is absent while saves succeed', () => {
    mount();
    expect(banner()).toBeNull();
  });

  it('is not hidden by any stylesheet, at any width', () => {
    const hiding: string[] = [];
    for (const file of readdirSync('src/styles').filter((f) => f.endsWith('.css'))) {
      const css = readFileSync(`src/styles/${file}`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      for (const m of css.matchAll(/([^{}]*\.save-error-banner(?![\w-])[^{}]*)\{([^}]*)\}/g)) {
        if (/display:\s*none|visibility:\s*hidden|opacity:\s*0(\.0+)?\s*(;|$)/.test(m[2] ?? '')) hiding.push(`${file}: ${m[1]!.trim()}`);
      }
    }
    expect(hiding).toEqual([]);
  });

  it('is pinned above the fullscreen Sketch board, which would otherwise cover it', () => {
    const sketch = readFileSync('src/styles/sketch.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const board = /\.sketch-workspace--fullscreen\s*\{[^}]*z-index:\s*(\d+)/.exec(sketch);
    const pinned = /body:has\(\.sketch-workspace--fullscreen\) \.save-error-banner\s*\{([^}]*)\}/.exec(sketch);
    expect(board).not.toBeNull();
    expect(pinned).not.toBeNull();
    expect(pinned![1]).toMatch(/position:\s*fixed/);
    expect(Number(/z-index:\s*(\d+)/.exec(pinned![1]!)![1])).toBeGreaterThan(Number(board![1]));
  });
});
