import { isElectronApp } from '../runtime';

/** The browser's notification permission, or 'unsupported' when this browser has no Notification API. */
export type BrowserNotificationState = NotificationPermission | 'unsupported';

export function browserNotificationState(): BrowserNotificationState {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  return Notification.permission;
}

/**
 * Browser only: asks for notification permission. Call it from the click that sets a reminder or
 * turns reminders on: Safari refuses a request that is not part of a user gesture, and other
 * browsers may quietly block sites that prompt on load. Desktop reminders go through the Electron
 * bridge and never use the browser permission. Resolves once the browser has answered (or at once
 * when there is nothing to ask); never rejects.
 */
export async function requestNotificationPermissionFromGesture(): Promise<void> {
  if (typeof window === 'undefined') return;
  if (isElectronApp() || window.cadence?.syncReminders) return;
  if (!('Notification' in window) || Notification.permission !== 'default') return;
  try {
    // Older Safari only has the callback form and returns undefined.
    const pending: Promise<NotificationPermission> | undefined = Notification.requestPermission();
    await pending;
  } catch {
    /* the reminder is saved either way; Settings explains how to allow notifications */
  }
}
