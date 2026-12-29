import { t } from '../../lib/i18n';

/** Time-of-day greeting for dashboard headers. */
export function homeGreeting(date = new Date()): string {
  const hour = date.getHours();
  if (hour < 12) return t('Good morning');
  if (hour < 17) return t('Good afternoon');
  return t('Good evening');
}
