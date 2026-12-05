import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let userId = 'u1';
let gamesOn = true;
vi.mock('../../providers/AccountContext', () => ({ useAccount: () => ({ user: userId ? { id: userId } : null }) }));
vi.mock('../../lib/features', () => ({ useFeatures: () => ({ features: { games: gamesOn }, loading: false }) }));

import { BreakReminderSetting } from './BreakReminderSetting';
import { readBreakReminderPrefs, setBreakReminderEnabled } from './breakReminderPrefs';

beforeEach(() => {
  localStorage.clear();
  userId = 'u1';
  gamesOn = true;
});
afterEach(cleanup);

describe('BreakReminderSetting', () => {
  it('is off by default with the 60 minute interval chosen', () => {
    render(<BreakReminderSetting />);
    const sw = screen.getByRole('switch', { name: 'Break reminder' }) as HTMLInputElement;
    expect(sw.checked).toBe(false);
    expect(screen.getByRole('button', { name: '60 min' }).getAttribute('aria-pressed')).toBe('true');
    expect((screen.getByRole('button', { name: '45 min' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('writes the switch and the interval to the per-user preference', () => {
    render(<BreakReminderSetting />);
    fireEvent.click(screen.getByRole('switch', { name: 'Break reminder' }));
    fireEvent.click(screen.getByRole('button', { name: '90 min' }));
    expect(readBreakReminderPrefs('u1')).toMatchObject({ enabled: true, intervalMin: 90 });
    expect(readBreakReminderPrefs('u2')).toMatchObject({ enabled: false, intervalMin: 60 });
    expect(screen.getByRole('button', { name: '90 min' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('two controls on screen stay in step', () => {
    render(
      <>
        <div data-testid="a">
          <BreakReminderSetting />
        </div>
        <div data-testid="b">
          <BreakReminderSetting />
        </div>
      </>,
    );
    fireEvent.click(screen.getAllByRole('switch', { name: 'Break reminder' })[0]!);
    for (const sw of screen.getAllByRole('switch', { name: 'Break reminder' })) {
      expect((sw as HTMLInputElement).checked).toBe(true);
    }
  });

  it('reflects a stored preference', () => {
    setBreakReminderEnabled('u1', true);
    render(<BreakReminderSetting />);
    expect((screen.getByRole('switch', { name: 'Break reminder' }) as HTMLInputElement).checked).toBe(true);
  });

  it('does not exist when games are off, even if enabled earlier', () => {
    setBreakReminderEnabled('u1', true);
    gamesOn = false;
    const { container } = render(<BreakReminderSetting />);
    expect(container.innerHTML).toBe('');
  });

  it('does not exist without a signed-in user', () => {
    userId = '';
    const { container } = render(<BreakReminderSetting />);
    expect(container.innerHTML).toBe('');
  });

  it('can be framed as its own card for the Games hub', () => {
    const { container } = render(<BreakReminderSetting framed />);
    expect(container.querySelector('section.card')).not.toBeNull();
  });
});
