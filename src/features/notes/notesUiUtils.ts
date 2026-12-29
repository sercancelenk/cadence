import type { PendingIntent } from './noteLockTypes';
import { t } from '../../lib/i18n';

/** Inclusive clamp — kept inline (not in lib/) because we currently only
 *  need it for the sidebar resize math; promoting it can wait until a
 *  second caller shows up. */
export function clamp(n: number, min: number, max: number): number {
  return Math.min(Math.max(n, min), max);
}

/**
 * Intent-aware copy for the passphrase prompt. When the workspace already
 * has a passphrase set, the user needs to enter it ONCE per session before
 * any encryption / decryption can happen — including locking a brand-new
 * note. The button they tap to get here ("Lock", "Unlock", "Remove lock",
 * or simply selecting a locked note) tells us what they're trying to do,
 * and the dialog should mirror that so they aren't shown "to view locked
 * notes" copy while they're really just trying to lock the current note.
 */
export function unlockDialogTitle(intent: PendingIntent | null): string {
  switch (intent) {
    case 'lock':
      return t('Enter Notes passphrase to lock');
    case 'unlock-selected':
      return t('Enter Notes passphrase to unlock');
    case 'disable-locking':
      return t('Enter Notes passphrase to remove lock');
    case 'view':
    default:
      return t('Unlock notes');
  }
}

export function unlockDialogBody(intent: PendingIntent | null): string {
  switch (intent) {
    case 'lock':
      return t('This workspace already has a Notes passphrase. Enter it once to encrypt this note (and any other locked notes) for the rest of this session.');
    case 'unlock-selected':
      return t('Enter your Notes passphrase to remove the lock from this note. It stays unlocked, also after this session, until you lock it again.');
    case 'disable-locking':
      return t('Enter your Notes passphrase. We need to decrypt every locked note before removing the workspace passphrase.');
    case 'view':
    default:
      return t('Enter your Notes passphrase to view locked notes in this session.');
  }
}

export function unlockDialogButton(intent: PendingIntent | null): string {
  switch (intent) {
    case 'lock':
      return t('Unlock & lock');
    case 'unlock-selected':
      return t('Unlock');
    case 'disable-locking':
      return t('Unlock & continue');
    case 'view':
    default:
      return t('Unlock');
  }
}
