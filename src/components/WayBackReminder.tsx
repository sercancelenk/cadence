import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAccount } from '../AccountContext';
import { useAppDataSelector, usePersistStatus } from '../AppDataContext';
import { registerSignOutGuard } from '../providers/AccountContext';
import { useFeatures } from '../lib/features';
import { PATH_SETTINGS } from '../lib/routes';
import { readWayBack, snoozeWayBack, wayBackSnoozed, wayBackSupported, type WayBack } from '../lib/wayBack';
import { useConfirm } from './ui/ConfirmProvider';
import { IcAlertTriangle } from './icons';

/** Not in the first seconds: the day's automatic backup may be about to settle it. */
const FIRST_CHECK_MS = 8_000;

/**
 * Desktop only. Tells someone whose notes could not be opened again without the password, while that can still be
 * fixed: a banner in the app, and a question at sign-out, which deletes the last key kept on this computer.
 * Shows for an account that has any notes, tasks or people, no saved recovery codes and no recent copy outside Cadence.
 */
export function WayBackReminder() {
  return wayBackSupported() ? <Reminder /> : null;
}

function Reminder() {
  const { user } = useAccount();
  const userId = user?.id ?? '';
  const hasContent = useAppDataSelector((d) => [d.notes, d.todoItems, d.items, d.people, d.teams, d.utilityDocumentTabs].some((list) => !!list?.length));
  const { lastSaveError, dataLossSuspicion } = usePersistStatus();
  const { features } = useFeatures();
  const { confirm } = useConfirm();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [state, setState] = useState<WayBack | null>(null);
  const [settled, setSettled] = useState(false);
  const [, setSnoozes] = useState(0);

  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(true), FIRST_CHECK_MS);
    return () => window.clearTimeout(timer);
  }, []);

  // Looked up again after every page change and whenever the window comes back, so it goes away by itself.
  useEffect(() => {
    if (!settled || !userId) return undefined;
    let gone = false;
    const check = () => {
      void readWayBack().then((next) => {
        if (!gone) setState(next);
      });
    };
    check();
    window.addEventListener('focus', check);
    return () => {
      gone = true;
      window.removeEventListener('focus', check);
    };
  }, [settled, userId, pathname]);

  const canExport = features.dataExport;
  const hasContentRef = useRef(hasContent);
  hasContentRef.current = hasContent;
  const askBeforeSignOut = useCallback(async () => {
    const now = hasContentRef.current ? await readWayBack() : null;
    if (!now?.atRisk) return true;
    return confirm({
      title: 'Are you sure of your password?',
      description:
        'After you sign out, only your password opens your notes. You have no saved recovery codes and no recent backup, and nobody can reset the password for you. ' +
        (canExport
          ? 'If you are not sure, cancel and export a backup from Settings first.'
          : 'If you are not sure, cancel and stay signed in.'),
      confirmLabel: 'I know it, sign out',
      cancelLabel: 'Cancel',
    });
  }, [confirm, canExport]);
  useEffect(() => registerSignOutGuard(askBeforeSignOut), [askBeforeSignOut]);

  if (!state?.atRisk || !hasContent || wayBackSnoozed(userId)) return null;
  // Settings is where this gets fixed, and a workspace in trouble has its own, more urgent banner.
  if (pathname.startsWith(PATH_SETTINGS) || lastSaveError || dataLossSuspicion) return null;

  return (
    <div role="status" className="data-integrity-banner">
      <span className="data-integrity-banner__icon" aria-hidden>
        <IcAlertTriangle size={16} />
      </span>
      <div className="data-integrity-banner__text">
        <strong>If you forget your password, your notes cannot be opened again.</strong>{' '}
        <span className="data-integrity-banner__detail">{explain(state, canExport)}</span>
      </div>
      <div className="data-integrity-banner__actions">
        <button
          type="button"
          className="data-integrity-banner__btn data-integrity-banner__btn--primary"
          onClick={() => navigate(`${PATH_SETTINGS}#recovery-codes`)}
        >
          Create recovery codes
        </button>
        {canExport ? (
          <button type="button" className="data-integrity-banner__btn" onClick={() => navigate(`${PATH_SETTINGS}#backups`)}>
            Back up
          </button>
        ) : null}
        <button
          type="button"
          className="data-integrity-banner__btn"
          title="Remind me again in two weeks"
          onClick={() => {
            snoozeWayBack(userId);
            setSnoozes((n) => n + 1);
          }}
        >
          Later
        </button>
      </div>
    </div>
  );
}

function explain({ codes, lastCopyAt }: WayBack, canExport: boolean): string {
  const why =
    codes === 'unconfirmed'
      ? 'You have not confirmed that you saved the recovery codes from sign-up'
      : 'You have no recovery codes';
  const copy = lastCopyAt
    ? `your last backup outside Cadence is from ${new Date(lastCopyAt).toLocaleDateString()}`
    : 'no backup outside Cadence';
  const fix = canExport ? 'Create codes or export a backup while you are signed in.' : 'Create codes while you are signed in.';
  return `${why}, and ${copy}. ${fix}`;
}
