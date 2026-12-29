import type { BackupRetentionDeleteCounts, BackupRetentionRequest } from '../vite-env';
import { t, tc, tn } from './i18n';

/** Label for one choice in the daily-folder select. */
export function mirrorKeepLabel(keep: number, isDefault: boolean): string {
  if (keep === 2) {
    return isDefault
      ? t('Today and yesterday (newest 2 daily folders) (default)')
      : t('Today and yesterday (newest 2 daily folders)');
  }
  return isDefault ? t('Newest {keep} daily folders (default)', { keep }) : t('Newest {keep} daily folders', { keep });
}

/** Label for one choice in the in-app snapshot select. */
export function snapshotKeepLabel(keep: number, isDefault: boolean): string {
  return isDefault
    ? t('Newest {keep} routine snapshots (default)', { keep })
    : t('Newest {keep} routine snapshots', { keep });
}

/**
 * The confirmation text for a retention change that deletes existing backups.
 * Says exactly what goes and what stays, so "OK" is an informed answer.
 */
export function describeRetentionLoss(
  willDelete: BackupRetentionDeleteCounts,
  request: BackupRetentionRequest,
): string {
  const parts: string[] = [];
  if (willDelete.mirrorFolders > 0) {
    const n = willDelete.mirrorFolders;
    parts.push(
      request.mirrorKeep
        ? tn(
            n,
            '{n} older daily backup folder (the newest {keep} stay)',
            '{n} older daily backup folders (the newest {keep} stay)',
            { keep: request.mirrorKeep },
          )
        : tn(n, '{n} older daily backup folder', '{n} older daily backup folders'),
    );
  }
  if (willDelete.snapshotSets > 0) {
    const n = willDelete.snapshotSets;
    parts.push(
      request.snapshotRoutineKeep
        ? tn(
            n,
            '{n} older in-app snapshot (the newest {keep} stay)',
            '{n} older in-app snapshots (the newest {keep} stay)',
            { keep: request.snapshotRoutineKeep },
          )
        : tn(n, '{n} older in-app snapshot', '{n} older in-app snapshots'),
    );
  }
  const items = parts.length === 2 ? tc('backup-retention', '{first} and {second}', { first: parts[0], second: parts[1] }) : parts.join(' and ');
  return t('This permanently deletes {items}. The newest backup is always kept. This cannot be undone.', { items });
}

/** The size of the in-app snapshot safety net: the user's choice, or the long-standing 50 until it is known. */
export function snapshotSafetyNetText(keep: number | null | undefined): string {
  const n = typeof keep === 'number' && keep > 0 ? keep : 50;
  return t('routine copies, newest {n} kept', { n });
}

/** Fired on `window` after the retention setting was saved, so text elsewhere on the page shows the new size. */
export const BACKUP_RETENTION_CHANGED_EVENT = 'cadence:backup-retention-changed';
