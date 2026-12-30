import { describe, expect, it } from 'vitest';
import { SIDEBAR_DESTINATIONS, destinationForPath, quickAccessCandidates, visibleDestinations } from './sidebarDestinations';

const ids = (list: readonly { id: string }[]) => list.map((d) => d.id);

describe('destination placement', () => {
  it('puts the ten daily places in the sidebar, in the agreed order', () => {
    expect(ids(visibleDestinations({ mobileWeb: false, gamesEnabled: true, placement: 'sidebar' }))).toEqual([
      'home',
      'agenda',
      'planning',
      'todos',
      'notes',
      'labels',
      'sketch',
      'document',
      'structured',
      'teams',
    ]);
  });

  it('gives the tools hub, analytics and games a top-bar button', () => {
    expect(ids(visibleDestinations({ mobileWeb: false, gamesEnabled: true, placement: 'topbar' }))).toEqual([
      'others',
      'analytics',
      'games',
    ]);
  });

  it('keeps Time and ER diagram as page-only destinations', () => {
    expect(ids(visibleDestinations({ mobileWeb: false, gamesEnabled: true, placement: 'page' }))).toEqual(['time', 'erd']);
  });

  it('lists every destination once, whatever its placement', () => {
    expect(new Set(ids(SIDEBAR_DESTINATIONS)).size).toBe(SIDEBAR_DESTINATIONS.length);
    expect(ids(visibleDestinations({ mobileWeb: false, gamesEnabled: true }))).toEqual(ids(SIDEBAR_DESTINATIONS));
  });

  it('still hides Games when its flag is off and desktop-only items on mobile web', () => {
    expect(ids(visibleDestinations({ mobileWeb: false, gamesEnabled: false, placement: 'topbar' }))).toEqual(['others', 'analytics']);
    expect(ids(visibleDestinations({ mobileWeb: true, gamesEnabled: true, placement: 'sidebar' }))).toEqual([
      'agenda',
      'planning',
      'todos',
      'notes',
      'labels',
    ]);
  });

  it('shows the tools hub as "Utilities" and keeps resolving tool pages for breadcrumbs', () => {
    expect(SIDEBAR_DESTINATIONS.find((d) => d.id === 'others')?.label).toBe('Utilities');
    expect(destinationForPath('/utilities/tools')?.id).toBe('others');
    expect(destinationForPath('/utilities/tools/hash')?.id).toBe('others');
    expect(destinationForPath('/utilities/tools/time')?.id).toBe('time');
    expect(destinationForPath('/utilities/tools/erd')?.id).toBe('erd');
    expect(destinationForPath('/utilities/tools/sketch')?.id).toBe('sketch');
  });
});

describe('quick-access candidates', () => {
  it('leave out the destinations that have a top-bar button, and keep Time and ER diagram', () => {
    expect(ids(quickAccessCandidates({ mobileWeb: false, gamesEnabled: true }))).toEqual([
      'home',
      'agenda',
      'planning',
      'todos',
      'notes',
      'labels',
      'sketch',
      'document',
      'structured',
      'teams',
      'time',
      'erd',
    ]);
  });

  it('follow the lite mobile-web menu', () => {
    expect(ids(quickAccessCandidates({ mobileWeb: true, gamesEnabled: true }))).toEqual(['agenda', 'planning', 'todos', 'notes', 'labels']);
  });
});

describe('destination names', () => {
  it('has a single name per destination: the label, with no separate tooltip text', () => {
    for (const d of SIDEBAR_DESTINATIONS) expect(Object.keys(d)).not.toContain('title');
  });
});
