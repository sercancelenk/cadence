import { useCallback, useEffect, useState } from 'react';
import { useConfirm } from '../ui/ConfirmProvider';
import { useToast } from '../ui/Toast';
import { t, tn } from '../../lib/i18n';
import {
  BACKUP_RETENTION_CHANGED_EVENT,
  describeRetentionLoss,
  mirrorKeepLabel,
  snapshotKeepLabel,
} from '../../lib/backupRetentionText';
import type { BackupRetentionRequest, BackupRetentionState } from '../../vite-env';

const DEFAULT_MIRROR_KEEP = 30;
const DEFAULT_SNAPSHOT_KEEP = 50;

function isSupported(): boolean {
  return typeof window !== 'undefined' && !!window.cadence?.backupRetentionGet;
}

/**
 * How many daily backup folders and in-app snapshots to keep (desktop only).
 *
 * Lowering a value trims the backups that already exist, so the main process
 * answers with the counts first and nothing is deleted until the user agrees.
 * A cancelled change leaves the setting and every file as they were.
 */
export function BackupRetentionSettings() {
  const toast = useToast();
  const { confirm } = useConfirm();
  const [state, setState] = useState<BackupRetentionState | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!isSupported()) return;
    try {
      const r = await window.cadence!.backupRetentionGet!();
      if (r.ok) setState(r.state);
    } catch (err) {
      console.warn('[cadence] backupRetentionGet failed', err);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const apply = async (request: BackupRetentionRequest) => {
    setBusy(true);
    try {
      let r = await window.cadence!.backupRetentionSet!(request);
      // Asked again if more would go than the user agreed to (a snapshot landed in between).
      for (let ask = 0; !r.ok && r.needsConfirm && ask < 2; ask += 1) {
        const accepted = await confirm({
          title: t('Delete older backups?'),
          description: describeRetentionLoss(r.willDelete, request),
          confirmLabel: t('Delete and apply'),
          danger: true,
        });
        if (!accepted) return;
        r = await window.cadence!.backupRetentionSet!({ ...request, confirmed: true, expectedWillDelete: r.willDelete });
      }
      if (!r.ok) {
        toast.showError(t('Backup retention'), r.needsConfirm ? t('Please try again.') : r.error);
        return;
      }
      setState(r.state);
      window.dispatchEvent(new Event(BACKUP_RETENTION_CHANGED_EVENT));
      const removed = r.deleted.mirrorFolders + r.deleted.snapshotSets;
      toast.showSuccess(
        t('Backup retention saved'),
        removed > 0
          ? tn(removed, 'Removed {n} older backup.', 'Removed {n} older backups.')
          : r.mirrorDeferred
            ? t('The daily backup folder is not available right now; older folders are trimmed on the next daily backup.')
            : t('No existing backups were removed.'),
      );
    } catch (err) {
      toast.showError(t('Backup retention'), err instanceof Error ? err.message : t('Could not save the setting.'));
    } finally {
      setBusy(false);
      void load();
    }
  };

  if (!isSupported() || !state) return null;

  return (
    <div className="backup-daily-mirror backup-retention">
      <h3 className="backup-daily-mirror__title">{t('How many backups to keep')}</h3>
      <p className="muted small backup-daily-mirror__lead">
        {t('Lowering a value deletes the older backups beyond it, after you confirm. The newest backup is always kept.')}
      </p>

      <label className="backup-retention__row">
        <span>{t('Daily backup folder')}</span>
        <select
          className="backup-snapshots__select"
          value={state.mirrorKeep}
          disabled={busy}
          aria-label={t('Daily backup folders to keep')}
          onChange={(e) => void apply({ mirrorKeep: Number(e.target.value) })}
        >
          {state.mirrorKeepChoices.map((n) => (
            <option key={n} value={n}>
              {mirrorKeepLabel(n, n === (state.mirrorKeepDefault ?? DEFAULT_MIRROR_KEEP))}
            </option>
          ))}
        </select>
      </label>
      <p className="muted small backup-retention__hint">
        {!state.mirrorDirConfigured
          ? t(
              'Each daily folder holds a full copy of your notes and images, so this is the setting that decides how much disk space it takes. It applies once you choose a daily backup folder.',
            )
          : !state.mirrorDirAvailable
            ? t(
                'Each daily folder holds a full copy of your notes and images, so this is the setting that decides how much disk space it takes. The chosen folder is not available right now (drive unplugged?); nothing is trimmed until it is back.',
              )
            : t(
                'Each daily folder holds a full copy of your notes and images, so this is the setting that decides how much disk space it takes.',
              )}
      </p>

      <label className="backup-retention__row">
        <span>{t('In-app snapshots')}</span>
        <select
          className="backup-snapshots__select"
          value={state.snapshotRoutineKeep}
          disabled={busy}
          aria-label={t('Routine in-app snapshots to keep')}
          onChange={(e) => void apply({ snapshotRoutineKeep: Number(e.target.value) })}
        >
          {state.snapshotRoutineKeepChoices.map((n) => (
            <option key={n} value={n}>
              {snapshotKeepLabel(n, n === DEFAULT_SNAPSHOT_KEEP)}
            </option>
          ))}
        </select>
      </label>
      <p className="muted small backup-retention__hint">
        {t(
          'Images are shared between snapshots, so they take little extra space. Safety copies made before an import, restore, password change or account recovery are kept separately (the newest {n}) and are not pushed out by routine snapshots.',
          { n: state.snapshotLifecycleKeep },
        )}
      </p>
    </div>
  );
}
