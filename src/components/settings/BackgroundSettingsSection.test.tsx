import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BackgroundSettings } from '../../vite-env';

vi.mock('../ui/Toast', () => ({
  useToast: () => ({ showSuccess: vi.fn(), showError: vi.fn(), showWarning: vi.fn(), showInfo: vi.fn() }),
}));

import { BackgroundSettingsSection, backgroundSettingsPlatform } from './BackgroundSettingsSection';

const base: BackgroundSettings = {
  platform: 'darwin',
  supported: true,
  trayActive: true,
  keepRunningOnClose: true,
  launchAtLogin: false,
  dockMode: 'dockAndMenuBar',
  showFocusInMenu: true,
};

function setBridge(bridge: Record<string, unknown>) {
  (window as unknown as { cadence: unknown }).cadence = bridge;
}

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  delete (window as unknown as { cadence?: unknown }).cadence;
});

describe('backgroundSettingsPlatform', () => {
  it('is macOS only with the background bridge, Linux only with the reminder bridge, else none', () => {
    expect(backgroundSettingsPlatform()).toBeNull();
    setBridge({ windowChrome: { platform: 'darwin' } });
    expect(backgroundSettingsPlatform()).toBeNull();
    setBridge({ windowChrome: { platform: 'darwin' }, getBackgroundSettings: async () => base });
    expect(backgroundSettingsPlatform()).toBe('darwin');
    setBridge({
      windowChrome: { platform: 'linux' },
      reminderSyncStatus: async () => ({}),
      setReminderBackgroundSettings: async () => ({ ok: true }),
    });
    expect(backgroundSettingsPlatform()).toBe('linux');
    setBridge({ windowChrome: { platform: 'win32' }, getBackgroundSettings: async () => base });
    expect(backgroundSettingsPlatform()).toBeNull();
  });
});

describe('macOS rows', () => {
  it('shows the four rows and saves a Dock mode change', async () => {
    const set = vi.fn(async (patch: Partial<BackgroundSettings>) => ({ ...base, ...patch, ok: true }));
    setBridge({ getBackgroundSettings: async () => base, setBackgroundSettings: set });
    render(<BackgroundSettingsSection platform="darwin" />);
    expect(await screen.findByText('Keep running in the background when the window is closed')).toBeTruthy();
    expect(screen.getByText('Open Cadence at login')).toBeTruthy();
    expect(screen.getByText('Show today’s focus in the menu')).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Menu bar only' }));
    });
    expect(set).toHaveBeenCalledWith({ dockMode: 'menuBarOnly' });
    expect(screen.getByRole('button', { name: 'Menu bar only' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('saves a toggle and explains a login item waiting for approval', async () => {
    const set = vi.fn(async (patch: Partial<BackgroundSettings>) => ({ ...base, ...patch, ok: true }));
    setBridge({
      getBackgroundSettings: async () => ({ ...base, loginItemNeedsApproval: true }),
      setBackgroundSettings: set,
    });
    render(<BackgroundSettingsSection platform="darwin" />);
    expect(await screen.findByText(/waiting for your approval/)).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole('checkbox', { name: 'Open Cadence at login' }));
    });
    expect(set).toHaveBeenCalledWith({ launchAtLogin: true });
  });

  it('turns off the menu-only rows in Dock only mode', async () => {
    setBridge({ getBackgroundSettings: async () => ({ ...base, dockMode: 'dockOnly' }), setBackgroundSettings: vi.fn() });
    render(<BackgroundSettingsSection platform="darwin" />);
    const keep = await screen.findByRole('checkbox', { name: 'Keep running in the background when the window is closed' });
    expect((keep as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole('checkbox', { name: 'Show today’s focus in the menu' }) as HTMLInputElement).disabled).toBe(
      true,
    );
    expect((screen.getByRole('checkbox', { name: 'Open Cadence at login' }) as HTMLInputElement).disabled).toBe(false);
  });

  it('says so when this build cannot run in the background', async () => {
    setBridge({ getBackgroundSettings: async () => ({ ...base, supported: false }) });
    render(<BackgroundSettingsSection platform="darwin" />);
    expect(await screen.findByText(/not available in this build/)).toBeTruthy();
  });
});

describe('Linux rows (moved from Reminders)', () => {
  it('reads and saves through the reminder background bridge as before', async () => {
    const setReminderBackgroundSettings = vi.fn(async () => ({ ok: true }));
    setBridge({
      reminderSyncStatus: async () => ({
        osScheduling: false,
        platform: 'linux',
        pendingInApp: 0,
        pendingOs: 0,
        osError: null,
        launchAtLogin: false,
        hideToTrayOnClose: true,
      }),
      setReminderBackgroundSettings,
    });
    render(<BackgroundSettingsSection platform="linux" />);
    const login = await screen.findByRole('checkbox', { name: 'Launch Cadence at login' });
    const tray = screen.getByRole('checkbox', { name: /Minimize to tray when closing the window/ });
    expect((tray as HTMLInputElement).checked).toBe(true);
    await act(async () => {
      fireEvent.click(login);
    });
    expect(setReminderBackgroundSettings).toHaveBeenCalledWith({ launchAtLogin: true });
    await act(async () => {
      fireEvent.click(tray);
    });
    expect(setReminderBackgroundSettings).toHaveBeenCalledWith({ hideToTrayOnClose: false });
  });
});
