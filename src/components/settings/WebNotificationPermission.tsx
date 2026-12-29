import { useState } from 'react';
import { Button } from '../ui/Button';
import { t } from '../../lib/i18n';
import {
  browserNotificationState,
  requestNotificationPermissionFromGesture,
  type BrowserNotificationState,
} from '../../lib/reminderDelivery/notificationPermission';

/**
 * Web only (Settings → Integrations → Reminders): the browser's notification permission and, while the
 * user has not decided, the button that asks for it. The button is the user gesture Safari requires.
 */
export function WebNotificationPermission() {
  const [state, setState] = useState<BrowserNotificationState>(browserNotificationState);

  if (state === 'unsupported') {
    return (
      <p className="muted" style={{ marginTop: 8 }} data-testid="web-notification-state">
        {t(
          'This browser cannot show notifications, so reminders cannot notify you here. They still appear in your to-dos and agenda.',
        )}
      </p>
    );
  }
  if (state === 'granted') {
    return (
      <p className="muted" style={{ marginTop: 8 }} data-testid="web-notification-state">
        {t('Notifications are allowed in this browser.')}
      </p>
    );
  }
  if (state === 'denied') {
    return (
      <p className="muted" style={{ marginTop: 8 }} data-testid="web-notification-state">
        {t(
          'Notifications are blocked for this site. To get reminders, allow notifications for this site in the browser\'s site settings (usually the icon left of the address), then reload.',
        )}
      </p>
    );
  }
  return (
    <div className="row" style={{ marginTop: 12, gap: 10, alignItems: 'center' }}>
      <span className="muted" data-testid="web-notification-state">
        {t('This browser has not been allowed to show reminder notifications yet.')}
      </span>
      <Button
        type="button"
        variant="secondary"
        onClick={() => {
          void requestNotificationPermissionFromGesture().then(() => setState(browserNotificationState()));
        }}
      >
        {t('Allow notifications')}
      </Button>
    </div>
  );
}
