import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { Breadcrumb } from './Breadcrumb';

afterEach(cleanup);

const mount = (crumbs: Parameters<typeof Breadcrumb>[0]['crumbs']) =>
  render(
    <MemoryRouter>
      <Breadcrumb crumbs={crumbs} />
    </MemoryRouter>,
  );

describe('Breadcrumb', () => {
  it('is a navigation named "Breadcrumb"', () => {
    mount([{ label: 'Home' }]);
    expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toBeTruthy();
  });

  it('links segments that have a route and keeps the last one plain, marked as the current page', () => {
    mount([{ label: 'Utilities' }, { label: 'Tools', to: '/utilities/tools' }, { label: 'Encode' }]);
    const nav = screen.getByRole('navigation', { name: 'Breadcrumb' });
    const links = within(nav).getAllByRole('link');
    expect(links.map((a) => a.textContent)).toEqual(['Tools']);
    expect(links[0]!.getAttribute('href')).toBe('/utilities/tools');
    const current = nav.querySelector('[aria-current="page"]')!;
    expect(current.textContent).toBe('Encode');
    expect(current.tagName).toBe('SPAN');
    // "Utilities" has no route: plain text, no link, not current.
    expect(within(nav).queryByRole('link', { name: 'Utilities' })).toBeNull();
    expect(nav.querySelectorAll('[aria-current]')).toHaveLength(1);
  });

  it('never links the last segment even when it carries a route', () => {
    mount([{ label: 'Teams', to: '/teams' }, { label: 'Platform', to: '/teams/t1' }]);
    const nav = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(within(nav).getAllByRole('link').map((a) => a.textContent)).toEqual(['Teams']);
    expect(nav.querySelector('[aria-current="page"]')?.textContent).toBe('Platform');
  });

  it('exposes the whole path as a tooltip, for when the labels are cut short', () => {
    mount([{ label: 'Teams', to: '/teams' }, { label: 'Platform' }]);
    expect(screen.getByRole('navigation', { name: 'Breadcrumb' }).getAttribute('title')).toBe('Teams · Platform');
  });
});
