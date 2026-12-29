import { IcLock, IcUnlock } from '../../components/icons';
import type { PendingIntent } from './noteLockTypes';
import { t } from '../../lib/i18n';

export type NotesLockedViewProps = {
  busy: boolean;
  onRequestAction: (intent: PendingIntent) => void;
};

export function NotesLockedView({ busy, onRequestAction }: NotesLockedViewProps) {
  return (
    <div className="notes-page__locked">
      <div className="notes-page__locked-badge" aria-hidden>
        <IcLock size={28} />
      </div>
      <h3>{t('This note is locked')}</h3>
      {busy ? (
        <p>{t('Decrypting…')}</p>
      ) : (
        <>
          <p>
            {t(
              'Enter your Notes passphrase to view this note. The body is encrypted at rest and will only be readable while you keep it unlocked.',
            )}
          </p>
          <button type="button" className="btn btn--primary" onClick={() => onRequestAction('view')}>
            <IcUnlock size={14} />
            <span style={{ marginLeft: 6 }}>{t('Unlock to view')}</span>
          </button>
        </>
      )}
    </div>
  );
}
