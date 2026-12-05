import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

let gamesOn = true;
vi.mock('../../providers/AccountContext', () => ({ useAccount: () => ({ user: { id: 'u1' } }) }));
vi.mock('../../lib/features', () => ({ useFeatures: () => ({ features: { games: gamesOn }, loading: false }) }));

import { ThemeProvider } from '../../providers/ThemeContext';
import { AppearanceSettingsSection } from './AppearanceSettingsSection';

const mount = () =>
  render(
    <ThemeProvider>
      <AppearanceSettingsSection />
    </ThemeProvider>,
  );

afterEach(() => {
  cleanup();
  gamesOn = true;
});

describe('AppearanceSettingsSection break reminder', () => {
  it('offers the break reminder control when games are on', () => {
    mount();
    expect(screen.getByRole('switch', { name: 'Break reminder' })).toBeTruthy();
  });

  it('has no break reminder control when games are off', () => {
    gamesOn = false;
    mount();
    expect(screen.queryByRole('switch', { name: 'Break reminder' })).toBeNull();
    expect(screen.queryByText('Break reminder')).toBeNull();
  });
});
