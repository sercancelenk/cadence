import { t } from './i18n';
/**
 * What the app says when an export or a manual backup is asked for while the workspace could not be opened.
 * In that state the workspace in memory is an empty scaffold; writing it out would produce a backup that
 * looks real. Says what happened to the data first (nothing was exported, the file on disk is untouched),
 * then where to go (BACKUP-RECOVERY-STANDARD B10).
 */
export const WORKSPACE_UNREADABLE_TITLE = t('Nothing was exported');

export const WORKSPACE_UNREADABLE_DETAIL = t(
  'Your workspace could not be opened, so there is nothing real to export or back up. Your data file on disk was not changed. Open Settings → Backup & recovery to restore a snapshot.',
);
