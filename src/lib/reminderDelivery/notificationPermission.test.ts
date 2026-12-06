import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { requestNotificationPermissionFromGesture } from './notificationPermission';

let permission: NotificationPermission = 'default';
const requestPermission = vi.fn(() => Promise.resolve<NotificationPermission>('granted'));

beforeEach(() => {
  permission = 'default';
  requestPermission.mockClear();
  vi.stubGlobal('Notification', {
    get permission() {
      return permission;
    },
    requestPermission,
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete (window as unknown as { cadence?: unknown }).cadence;
});

describe('requestNotificationPermissionFromGesture', () => {
  it('asks the browser while the choice is still open', () => {
    requestNotificationPermissionFromGesture();
    expect(requestPermission).toHaveBeenCalledTimes(1);
  });

  it('does not ask again once the user decided', () => {
    permission = 'denied';
    requestNotificationPermissionFromGesture();
    permission = 'granted';
    requestNotificationPermissionFromGesture();
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it('never asks in the desktop app, whose reminders use the Electron bridge', () => {
    (window as unknown as { cadence?: unknown }).cadence = { saveData: () => undefined, syncReminders: () => undefined };
    requestNotificationPermissionFromGesture();
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it('survives the callback-only Safari API', async () => {
    requestPermission.mockImplementationOnce(() => undefined as unknown as Promise<NotificationPermission>);
    await expect(requestNotificationPermissionFromGesture()).resolves.toBeUndefined();
  });
});
