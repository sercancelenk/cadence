import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { QuickAccessStrip } from './QuickAccessStrip';
import { sidebarDestination, type SidebarDestinationId } from './sidebarDestinations';

afterEach(cleanup);

function Where() {
  return <div data-testid="where">{useLocation().pathname}</div>;
}
const items = (...ids: SidebarDestinationId[]) => ids.map(sidebarDestination);

function mount(ids: SidebarDestinationId[], path = '/agenda') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <QuickAccessStrip items={items(...ids)} pathname={path} />
      <Where />
    </MemoryRouter>,
  );
}

describe('QuickAccessStrip', () => {
  it('renders nothing without items', () => {
    const { container } = mount([]);
    expect(container.querySelector('nav')).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Quick access' })).toBeNull();
  });

  it('is a labelled navigation with one icon link per destination, in the order it is given', () => {
    mount(['agenda', 'todos', 'notes']);
    const nav = screen.getByRole('navigation', { name: 'Quick access' });
    const links = within(nav).getAllByRole('link');
    expect(links.map((a) => a.getAttribute('aria-label'))).toEqual(['Agenda', 'To-dos', 'Notes']);
    expect(links.map((a) => a.getAttribute('title'))).toEqual(['Agenda', 'To-dos', 'Notes']);
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/agenda', '/todos', '/notes']);
    // Icon only: no visible text.
    for (const a of links) expect(a.textContent).toBe('');
  });

  it('uses the sidebar entry tone for each icon', () => {
    mount(['agenda', 'todos', 'notes']);
    const tone = (name: string) => screen.getByRole('link', { name }).getAttribute('data-tone');
    expect(tone('Agenda')).toBe(sidebarDestination('agenda').tone);
    expect(tone('To-dos')).toBe(sidebarDestination('todos').tone);
    expect(tone('Notes')).toBe(sidebarDestination('notes').tone);
  });

  it('marks the current destination, also on one of its sub-routes', () => {
    mount(['agenda', 'todos', 'notes'], '/todos');
    expect(screen.getByRole('link', { name: 'To-dos' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: 'Agenda' }).getAttribute('aria-current')).toBeNull();
    cleanup();
    mount(['agenda', 'analytics', 'notes'], '/analytics/activity');
    expect(screen.getByRole('link', { name: 'Analytics' }).getAttribute('aria-current')).toBe('page');
  });

  it('navigates on click', () => {
    mount(['agenda', 'todos', 'notes']);
    fireEvent.click(screen.getByRole('link', { name: 'Notes' }));
    expect(screen.getByTestId('where').textContent).toBe('/notes');
  });
});
