import { useCallback, useEffect, useState } from 'react';
import { AppModal } from '../../components/ui/AppModal';
import { useToast } from '../../components/ui/Toast';
import { copyText } from '../../lib/clipboard';
import {
  listExternalFileBackups,
  readExternalFileBackup,
  saveExternalFileBackupAs,
  type ExternalFileBackupEntry,
} from './externalFileBridge';
import { backupKindLabel, backupTimeLabel, fileErrorText } from './fileModeText';
import './fileModeBackups.css';
import { t } from '../../lib/i18n';

type ListState =
  | { status: 'loading' }
  | { status: 'ready'; backups: ExternalFileBackupEntry[] }
  | { status: 'error'; error: string };

type Selected = { backup: ExternalFileBackupEntry; text: string };

/**
 * File mode › Backups: the copies main took of this file (before each save: "original"; the editor text
 * kept when the disk version was loaded: "recovered"). A backup is shown read-only; it can be copied or
 * saved as a new file through main's safe "save as" (the open file and its backups never change here).
 */
export function FileBackupsDialog({ id, fileName, onClose }: { id: string; fileName: string; onClose: () => void }) {
  const toast = useToast();
  const [list, setList] = useState<ListState>({ status: 'loading' });
  const [selected, setSelected] = useState<Selected | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    void listExternalFileBackups(id).then((res) => {
      if (!alive) return;
      setList(res.ok ? { status: 'ready', backups: res.backups } : { status: 'error', error: res.error });
    });
    return () => {
      alive = false;
    };
  }, [id]);

  const open = useCallback(
    async (backup: ExternalFileBackupEntry) => {
      setBusy(true);
      try {
        const res = await readExternalFileBackup(id, backup.backupId);
        if (res.ok) setSelected({ backup: res.backup, text: res.text });
        else toast.showError(t('Could not open this backup'), fileErrorText(res.error));
      } finally {
        setBusy(false);
      }
    },
    [id, toast],
  );

  const onCopy = useCallback(async () => {
    if (!selected) return;
    if (await copyText(selected.text)) toast.showSuccess(t('Backup copied'));
    else toast.showError(t('Could not copy the backup'));
  }, [selected, toast]);

  const onSaveAs = useCallback(async () => {
    if (!selected) return;
    setBusy(true);
    try {
      const res = await saveExternalFileBackupAs(id, selected.backup.backupId);
      if (res.ok) toast.showSuccess(t('Backup saved as a new file'), res.name || undefined);
      else if (!res.canceled) toast.showError(t('Backup not saved'), fileErrorText(res.error));
    } finally {
      setBusy(false);
    }
  }, [id, selected, toast]);

  return (
    <AppModal
      title={t('Backups of {name}', { name: fileName })}
      description={t(
        'Cadence keeps a copy before each save, and keeps your text when you load the disk version. Backups are read-only.',
      )}
      onClose={onClose}
      size="xl"
      showCloseButton
      className="file-mode-backups"
    >
      {list.status === 'loading' ? (
        <p className="muted" role="status">
          {t('Loading backups…')}
        </p>
      ) : list.status === 'error' ? (
        <p className="file-mode-backups__error" role="alert">
          {fileErrorText(list.error)}
        </p>
      ) : list.backups.length === 0 ? (
        <p className="muted">{t('No backups of this file yet.')}</p>
      ) : (
        <div className="file-mode-backups__layout">
          <ul className="file-mode-backups__list" aria-label={t('Backups')}>
            {list.backups.map((b) => (
              <li key={b.backupId}>
                <button
                  type="button"
                  className="file-mode-backups__item"
                  aria-pressed={selected?.backup.backupId === b.backupId}
                  disabled={busy}
                  onClick={() => void open(b)}
                >
                  <span className="file-mode-backups__time">{backupTimeLabel(b.createdAt)}</span>
                  <span className="file-mode-backups__kind muted">{backupKindLabel(b.kind)}</span>
                </button>
              </li>
            ))}
          </ul>
          <div className="file-mode-backups__view">
            {selected ? (
              <>
                <div className="file-mode-backups__view-actions">
                  <button type="button" className="btn btn--secondary btn--small" onClick={() => void onCopy()}>
                    {t('Copy')}
                  </button>
                  <button type="button" className="btn btn--secondary btn--small" disabled={busy} onClick={() => void onSaveAs()}>
                    {t('Save as new file…')}
                  </button>
                </div>
                <textarea
                  className="file-mode__editor file-mode-backups__text"
                  aria-label={t('Backup from {time}', { time: backupTimeLabel(selected.backup.createdAt) })}
                  value={selected.text}
                  readOnly
                  spellCheck={false}
                />
              </>
            ) : (
              <p className="muted">{t('Choose a backup to see its text.')}</p>
            )}
          </div>
        </div>
      )}
    </AppModal>
  );
}
