/**
 * Settings → Reminders: on the web it shows the browser's notification permission and, while it is
 * undecided, an "Allow notifications" button; the desktop app keeps its own permission button.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../components/ui/Toast', () => ({
  useToast: () => ({ showSuccess: vi.fn(), showError: vi.fn(), showWarning: vi.fn(), showInfo: vi.fn() }),
}));

import { RemindersSettingsSection } from './Settings';

let permission: NotificationPermission = 'default';
const requestPermission = vi.fn(async () => {
  permission = 'granted';
  return permission;
});

function stubNotification() {
  vi.stubGlobal('Notification', {
    get permission() {
      return permission;
    },
    requestPermission,
  });
}

beforeEach(() => {
  permission = 'default';
  requestPermission.mockClear();
  delete (window as unknown as { cadence?: unknown }).cadence;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  delete (window as unknown as { cadence?: unknown }).cadence;
});

describe('web notification permission in Settings', () => {
  it('default: offers "Allow notifications" and asks the browser on click', async () => {
    stubNotification();
    render(<RemindersSettingsSection />);
    const allow = screen.getByRole('button', { name: 'Allow notifications' });
    await act(async () => {
      fireEvent.click(allow);
    });
    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('web-notification-state').textContent).toMatch(/allowed in this browser/i);
    expect(screen.queryByRole('button', { name: 'Allow notifications' })).toBeNull();
  });

  it('granted: a plain confirmation, no button', () => {
    permission = 'granted';
    stubNotification();
    render(<RemindersSettingsSection />);
    expect(screen.getByTestId('web-notification-state').textContent).toMatch(/allowed in this browser/i);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('denied: explains how to unblock it in the site settings', () => {
    permission = 'denied';
    stubNotification();
    render(<RemindersSettingsSection />);
    expect(screen.getByTestId('web-notification-state').textContent).toMatch(/blocked.*site settings/i);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('no Notification API: says reminders cannot notify in this browser', () => {
    vi.stubGlobal('Notification', undefined);
    delete (window as unknown as { Notification?: unknown }).Notification;
    render(<RemindersSettingsSection />);
    expect(screen.getByTestId('web-notification-state').textContent).toMatch(/cannot show notifications/i);
  });
});

describe('desktop app', () => {
  it('keeps its own permission button and shows none of the web states', () => {
    stubNotification();
    (window as unknown as { cadence: unknown }).cadence = {
      saveData: vi.fn(),
      reminderSyncStatus: vi.fn(async () => null),
      requestReminderPermission: vi.fn(async () => ({ granted: true })),
    };
    render(<RemindersSettingsSection />);
    expect(screen.getByRole('button', { name: 'Request notification permission' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Allow notifications' })).toBeNull();
    expect(screen.queryByTestId('web-notification-state')).toBeNull();
  });
});
