import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeData } from '../model';

let mobileWeb = false;
let aiOn = true;
let gamesOn = true;
const openAiTool = vi.hoisted(() => vi.fn());
let workspace = normalizeData(null);

vi.mock('../lib/runtime', () => ({ useMobileWeb: () => mobileWeb }));
vi.mock('../lib/ai/launcher', () => ({ openAiTool }));
vi.mock('../lib/features', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/features')>()),
  useFeatures: () => ({ features: { ai: aiOn, aiPeople: true, aiFocusNote: true, games: gamesOn } }),
}));
vi.mock('../AppDataContext', () => ({
  useAppDataSelector: (select: (d: ReturnType<typeof normalizeData>) => unknown) => select(workspace),
}));

import { TopBarShortcuts } from './TopBarShortcuts';

const connected = { provider: 'openai', apiKey: 'sk-test-key-12345', model: 'm' } as never;

function Where() {
  const l = useLocation();
  return <output data-testid="where">{l.pathname}{l.hash}</output>;
}
function mount(path = '/agenda') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <TopBarShortcuts />
      <Where />
    </MemoryRouter>,
  );
}
const where = () => screen.getByTestId('where').textContent;
const aiButton = () => screen.getByRole('button', { name: 'AI' });

beforeEach(() => {
  mobileWeb = false;
  aiOn = true;
  gamesOn = true;
  openAiTool.mockClear();
  workspace = { ...normalizeData(null), aiSettings: connected };
});
afterEach(cleanup);

describe('TopBarShortcuts links', () => {
  it('lists Utilities, Analytics, Games and AI, in that order, each with a label and a tooltip', () => {
    mount();
    const group = screen.getByRole('group', { name: 'Shortcuts' });
    const controls = Array.from(group.querySelectorAll('a, button')).map((el) => el.getAttribute('aria-label'));
    expect(controls).toEqual(['Utilities', 'Analytics', 'Games', 'AI']);
    // The tooltip is the name, nothing longer.
    for (const el of Array.from(group.querySelectorAll('a, button'))) expect(el.getAttribute('title')).toBe(el.getAttribute('aria-label'));
  });

  it('gives each button its own tone, with Analytics and Games side by side in different colours', () => {
    mount();
    const group = screen.getByRole('group', { name: 'Shortcuts' });
    const tones = Array.from(group.querySelectorAll('a, button')).map((el) => [el.getAttribute('aria-label'), el.getAttribute('data-tone')]);
    expect(tones).toEqual([
      ['Utilities', 'slate'],
      ['Analytics', 'pink'],
      ['Games', 'teal'],
      ['AI', 'ai'],
    ]);
  });

  it('opens the tools page, analytics and games directly', () => {
    mount();
    const href = (name: string) => screen.getByRole('link', { name }).getAttribute('href');
    expect(href('Utilities')).toBe('/utilities/tools');
    expect(href('Analytics')).toBe('/analytics');
    expect(href('Games')).toBe('/games');
    fireEvent.click(screen.getByRole('link', { name: 'Analytics' }));
    expect(where()).toBe('/analytics');
  });

  it('marks the button of the page being viewed', () => {
    const current = () => Array.from(document.querySelectorAll('a[aria-current="page"]')).map((a) => a.getAttribute('aria-label'));
    mount('/analytics/activity');
    expect(current()).toEqual(['Analytics']);
    cleanup();
    mount('/games/2048');
    expect(current()).toEqual(['Games']);
    cleanup();
    mount('/utilities/tools/hash');
    expect(current()).toEqual(['Utilities']);
    cleanup();
    mount('/agenda');
    expect(current()).toEqual([]);
  });

  it('keeps Utilities current on the Time and ER diagram pages, which are reached from it', () => {
    mount('/utilities/tools/time');
    expect(screen.getByRole('link', { name: 'Utilities' }).getAttribute('aria-current')).toBe('page');
    cleanup();
    mount('/utilities/tools/erd');
    expect(screen.getByRole('link', { name: 'Utilities' }).getAttribute('aria-current')).toBe('page');
    cleanup();
    // Sketch has its own sidebar row.
    mount('/utilities/tools/sketch');
    expect(screen.getByRole('link', { name: 'Utilities' }).getAttribute('aria-current')).toBeNull();
  });

  it('follows the user’s sidebar rows: Utilities is current on a tool page only while it has no row', () => {
    localStorage.setItem('cadence.sidebar.items.v1:u1', JSON.stringify({ sketch: false, time: true }));
    const at = (path: string) => {
      cleanup();
      render(
        <MemoryRouter initialEntries={[path]}>
          <TopBarShortcuts userId="u1" />
        </MemoryRouter>,
      );
      return screen.getByRole('link', { name: 'Utilities' }).getAttribute('aria-current');
    };
    try {
      // Sketch's row is hidden: its page is reached from the Utilities hub, so the button is current.
      expect(at('/utilities/tools/sketch')).toBe('page');
      // Time has a row now: the row is the current place, not the button.
      expect(at('/utilities/tools/time')).toBeNull();
      expect(at('/utilities/tools/erd')).toBe('page');
      // Pages outside the hub never make it current, row or not.
      expect(at('/agenda')).toBeNull();
    } finally {
      localStorage.clear();
    }
  });

  it('has no Games button when the feature is off', () => {
    gamesOn = false;
    mount();
    expect(screen.queryByRole('link', { name: 'Games' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Analytics' })).toBeTruthy();
  });

  it('has no AI button when the feature is off', () => {
    aiOn = false;
    mount();
    expect(screen.queryByRole('button', { name: 'AI' })).toBeNull();
  });

  it('hides Utilities, Analytics and Games on the lite mobile-web layout, keeping AI', () => {
    mobileWeb = true;
    mount();
    expect(screen.queryByRole('link', { name: 'Utilities' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Analytics' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Games' })).toBeNull();
    expect(aiButton()).toBeTruthy();
  });
});

describe('TopBarShortcuts AI menu', () => {
  it('is a closed menu button until opened', () => {
    mount();
    expect(aiButton().getAttribute('aria-haspopup')).toBe('menu');
    expect(aiButton().getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('opens the four tools that need no selection, with the labels the sidebar used', () => {
    mount();
    fireEvent.click(aiButton());
    expect(aiButton().getAttribute('aria-expanded')).toBe('true');
    expect(screen.getAllByRole('menuitem').map((i) => i.getAttribute('aria-label'))).toEqual([
      'Ask your workspace',
      'Weekly digest',
      'Diagram from a screenshot',
      'Draw from a description',
    ]);
    // Items show their label as text, so they carry no tooltip.
    for (const item of screen.getAllByRole('menuitem')) expect(item.hasAttribute('title')).toBe(false);
  });

  it('starts each tool with the same id as before and closes the menu', () => {
    mount();
    const pick = (name: string) => {
      fireEvent.click(aiButton());
      fireEvent.click(screen.getByRole('menuitem', { name }));
    };
    pick('Ask your workspace');
    pick('Weekly digest');
    pick('Diagram from a screenshot');
    pick('Draw from a description');
    expect(openAiTool.mock.calls).toEqual([['ask-workspace'], ['weekly-digest'], ['screenshot-to-diagram'], ['draw-from-description']]);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('offers only "Set up AI", a link to Settings, until a provider is connected', () => {
    workspace = normalizeData(null);
    mount();
    fireEvent.click(aiButton());
    const items = screen.getAllByRole('menuitem');
    expect(items).toHaveLength(1);
    expect(items[0]!.textContent).toBe('Set up AI');
    expect(items[0]!.getAttribute('href')).toBe('/settings#ai');
    fireEvent.click(items[0]!);
    expect(where()).toBe('/settings#ai');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(openAiTool).not.toHaveBeenCalled();
  });

  it('opens with Enter, Space or ArrowDown on the button and focuses the first item', () => {
    mount();
    // A real browser turns Enter and Space on a button into a click; ArrowDown is handled by the component.
    fireEvent.keyDown(aiButton(), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Ask your workspace' }));
    cleanup();
    mount();
    aiButton().focus();
    fireEvent.click(aiButton());
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Ask your workspace' }));
  });

  it('moves with the arrow keys, wrapping, and with Home and End', () => {
    mount();
    fireEvent.click(aiButton());
    const menu = screen.getByRole('menu');
    const focused = () => (document.activeElement as HTMLElement).getAttribute('aria-label');
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(focused()).toBe('Weekly digest');
    fireEvent.keyDown(menu, { key: 'End' });
    expect(focused()).toBe('Draw from a description');
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(focused()).toBe('Ask your workspace');
    fireEvent.keyDown(menu, { key: 'ArrowUp' });
    expect(focused()).toBe('Draw from a description');
    fireEvent.keyDown(menu, { key: 'Home' });
    expect(focused()).toBe('Ask your workspace');
  });

  it('closes on Escape and returns focus to the button', () => {
    mount();
    fireEvent.click(aiButton());
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(aiButton());
  });

  it('closes on a click outside, when focus leaves, and when the route changes', () => {
    mount();
    fireEvent.click(aiButton());
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(aiButton());
    fireEvent.blur(screen.getAllByRole('menuitem')[0]!, { relatedTarget: document.body });
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(aiButton());
    fireEvent.click(screen.getByRole('link', { name: 'Games' }));
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('keeps the menu open while focus moves between its items', () => {
    mount();
    fireEvent.click(aiButton());
    const [first, second] = screen.getAllByRole('menuitem');
    fireEvent.blur(first!, { relatedTarget: second });
    expect(screen.getByRole('menu')).toBeTruthy();
  });
});
