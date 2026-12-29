import { t } from '../i18n';

/**
 * The name to draw for a person the app created itself. "Me", "My leader" and "Skip-level leader" are stored in the
 * workspace (and compared there), so the stored value stays; only the screen shows them in the interface language.
 * A name the user typed is returned as it is. Never save the result, and never use it to fill a name field.
 */
export function shownPersonName(name: string): string {
  switch (name) {
    case 'Me':
      return t('Me');
    case 'My leader':
      return t('My leader');
    case 'Skip-level leader':
      return t('Skip-level leader');
    default:
      return name;
  }
}
