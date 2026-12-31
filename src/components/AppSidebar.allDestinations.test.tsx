import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeData } from '../model';

let mobileWeb = true;
let gamesOn = false;

vi.mock('../lib/runtime', () => ({ useMobileWeb: () => mobileWeb }));
vi.mock('../lib/features', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/features')>()),
  useFeatures: () => ({ features: { ai: false, aiPeople: true, aiFocusNote: true, games: gamesOn } }),
}));
vi.mock('../lib/appBranding', () => ({ brandIconUrl: () => 'logo.png' }));
vi.mock('../AccountContext', () => ({ useAccount: () => ({ user: { id: 'u1' } }) }));
vi.mock('../AppDataContext', () => ({
  useAppDataSelector: (select: (d: ReturnType<typeof normalizeData>) => unknown) => select(normalizeData(null)),
}));
vi.mock('./AppSidebarFooter', () => ({ AppSidebarFooter: () => null }));

import { AppSidebar } from './AppSidebar';

const DESKTOP_PLACES = ['Home', 'Agenda', 'Planning', 'To-dos', 'Notes', 'Labels', 'Sketch', 'Document', 'JSON / YAML', 'Teams'];
const TOP_BAR_PLACES = ['Utilities', 'Analytics'];

function linkNames(allDestinations: boolean) {
  render(
    <MemoryRouter initialEntries={['/agenda']}>
      <AppSidebar collapsed={false} allDestinations={allDestinations} />
    </MemoryRouter>,
  );
  return screen.getAllByRole('link').map((a) => a.getAttribute('title'));
}

beforeEach(() => {
  mobileWeb = true;
  gamesOn = false;
});
afterEach(cleanup);

describe('AppSidebar as the web phone drawer', () => {
  it('lists every place the desktop sidebar and top-bar buttons offer', () => {
    expect(linkNames(true)).toEqual([...DESKTOP_PLACES, ...TOP_BAR_PLACES]);
  });

  it('lists Games only when its feature flag is on', () => {
    gamesOn = true;
    expect(linkNames(true)).toEqual([...DESKTOP_PLACES, ...TOP_BAR_PLACES, 'Games']);
  });

  it('never lists page-only tools (Time, ER diagram)', () => {
    gamesOn = true;
    const names = linkNames(true);
    expect(names).not.toContain('Time');
    expect(names).not.toContain('ER diagram');
  });

  it('keeps the sidebar list unchanged when the shell does not ask for every destination', () => {
    mobileWeb = false;
    gamesOn = true;
    expect(linkNames(false)).toEqual(DESKTOP_PLACES);
  });
});
