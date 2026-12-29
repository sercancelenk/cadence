import { useEffect, useState } from 'react';
import { useAppDataActions, usePersistStatus } from '../AppDataContext';
import { isServiceWorkerUpdateReady, onServiceWorkerUpdate } from '../pwa';
import { isElectronApp } from '../lib/runtime';
import { IcX } from './icons';
import { t } from '../lib/i18n';

type Phase = 'idle' | 'saving' | 'save-failed';

/**
 * Web only: a small, non-blocking notice once a new service worker has taken over this page. The
 * page never reloads by itself. "Reload" always flushes first (the editor may hold typing that the
 * persist status does not show yet); when that write fails, or autosave is paused, the notice says so
 * and the user has to choose "Reload anyway".
 */
export function UpdateReadyNotice({ reload = () => window.location.reload() }: { reload?: () => void }) {
  const [ready, setReady] = useState(isServiceWorkerUpdateReady);
  const [dismissed, setDismissed] = useState(false);
  const [phase, setPhase] = useState<Phase>('idle');
  const { saving, hasPendingSave, lastSaveError, dataLossSuspicion } = usePersistStatus();
  const { flushPendingSave } = useAppDataActions();

  useEffect(() => {
    if (ready) return undefined;
    return onServiceWorkerUpdate(() => setReady(true));
  }, [ready]);

  if (isElectronApp() || !ready || dismissed) return null;

  const paused = !!dataLossSuspicion;
  const unsaved = saving || hasPendingSave || !!lastSaveError;
  const mustConfirm = phase === 'save-failed' || paused;

  const onReload = async () => {
    if (mustConfirm) {
      reload();
      return;
    }
    // Always flush, even when nothing looks pending: the editor holds the last keystrokes in its own
    // debounce (a before-flush hook) and `hasPendingSave` does not see them yet.
    setPhase('saving');
    try {
      await flushPendingSave();
    } catch {
      setPhase('save-failed');
      return;
    }
    setPhase('idle');
    reload();
  };

  let detail = t('Reload when it suits you.');
  if (phase === 'saving') detail = t('Saving your changes before reloading…');
  else if (phase === 'save-failed') detail = t('Your latest changes could not be saved. Reloading now would lose them.');
  else if (paused) detail = t('Autosave is paused. Reloading now would lose changes made since it paused.');
  else if (unsaved) detail = t('Your latest changes will be saved first.');

  return (
    <div className="update-notice" role="status" aria-live="polite">
      <div className="update-notice__body">
        <div className="update-notice__title">{t('A new version of Cadence is ready.')}</div>
        <div className="update-notice__desc">{detail}</div>
      </div>
      <button
        type="button"
        className="update-notice__reload"
        disabled={phase === 'saving'}
        onClick={() => {
          void onReload();
        }}
      >
        {mustConfirm ? t('Reload anyway') : t('Reload')}
      </button>
      <button
        type="button"
        className="update-notice__close"
        aria-label={t('Dismiss update notice')}
        title={t('Dismiss')}
        onClick={() => setDismissed(true)}
      >
        <IcX size={14} />
      </button>
    </div>
  );
}
