import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let userId = 'u1';
vi.mock('../../AccountContext', () => ({ useAccount: () => ({ user: userId ? { id: userId } : null }) }));

import { SidebarSettingsSection } from './SidebarSettingsSection';
import { sidebarItemsKey } from '../sidebarPrefs';

const toggle = (label: string) => screen.getByRole('switch', { name: `Show ${label} in the sidebar` }) as HTMLInputElement;
const reset = () => screen.getByRole('button', { name: 'Reset to default' }) as HTMLButtonElement;
const stored = () => {
  const raw = localStorage.getItem(sidebarItemsKey('u1'));
  return raw === null ? null : (JSON.parse(raw) as Record<string, boolean>);
};

beforeEach(() => {
  userId = 'u1';
  localStorage.clear();
});
afterEach(cleanup);

describe('SidebarSettingsSection', () => {
  it('shows the four fixed places as always on and not changeable', () => {
    render(<SidebarSettingsSection />);
    for (const label of ['Home', 'Planning', 'To-dos', 'Notes']) {
      const sw = toggle(label);
      expect(sw.checked).toBe(true);
      expect(sw.disabled).toBe(true);
      fireEvent.click(sw);
      expect(sw.checked).toBe(true);
    }
    expect(stored()).toBeNull();
  });

  it('has a switch for each optional place with today’s defaults', () => {
    render(<SidebarSettingsSection />);
    const on = ['Agenda', 'Sketch', 'Document', 'JSON / YAML', 'Teams'];
    const off = ['Time', 'ER diagram'];
    for (const label of on) expect(toggle(label).checked).toBe(true);
    for (const label of off) expect(toggle(label).checked).toBe(false);
    expect(screen.queryByRole('switch', { name: /Utilities|Analytics|Games/ })).toBeNull();
    expect(reset().getAttribute('aria-disabled')).toBe('true');
  });

  it('applies a toggle at once and stores only the difference from the default', () => {
    render(<SidebarSettingsSection />);
    fireEvent.click(toggle('Agenda'));
    fireEvent.click(toggle('Time'));
    expect(toggle('Agenda').checked).toBe(false);
    expect(toggle('Time').checked).toBe(true);
    expect(stored()).toEqual({ agenda: false, time: true });
  });

  it('can be used with the keyboard: the switches are real checkboxes', () => {
    render(<SidebarSettingsSection />);
    const sw = toggle('Teams');
    sw.focus();
    expect(document.activeElement).toBe(sw);
    expect(sw.tagName).toBe('INPUT');
    expect(sw.type).toBe('checkbox');
  });

  it('resets to the default rows', () => {
    localStorage.setItem(sidebarItemsKey('u1'), JSON.stringify({ agenda: false, erd: true }));
    render(<SidebarSettingsSection />);
    expect(toggle('Agenda').checked).toBe(false);
    expect(reset().getAttribute('aria-disabled')).toBe('false');
    fireEvent.click(reset());
    expect(stored()).toBeNull();
    expect(toggle('Agenda').checked).toBe(true);
    expect(toggle('ER diagram').checked).toBe(false);
    expect(reset().getAttribute('aria-disabled')).toBe('true');
  });

  it('keeps keyboard focus on Reset after resetting', () => {
    localStorage.setItem(sidebarItemsKey('u1'), JSON.stringify({ agenda: false }));
    render(<SidebarSettingsSection />);
    const button = reset();
    button.focus();
    fireEvent.click(button);
    expect(stored()).toBeNull();
    expect(button.disabled).toBe(false);
    expect(document.activeElement).toBe(button);
    // Already the default: another click is a no-op and focus stays put.
    fireEvent.click(button);
    expect(stored()).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it('shows defaults for a corrupt stored value', () => {
    localStorage.setItem(sidebarItemsKey('u1'), '{oops');
    render(<SidebarSettingsSection />);
    expect(toggle('Agenda').checked).toBe(true);
    expect(toggle('Time').checked).toBe(false);
  });

  it('changes nothing without a signed-in user', () => {
    userId = '';
    render(<SidebarSettingsSection />);
    expect(toggle('Agenda').disabled).toBe(true);
    expect(localStorage.length).toBe(0);
  });
});
