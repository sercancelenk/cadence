import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useAccount } from '../AccountContext';
import { RECOVERY_CODE_COUNT, normalizeRecoveryCodes } from '../lib/accountRecovery';
import { STORAGE_PREFIX } from '../lib/appBranding';
import { RecoveryCodesFields } from './RecoveryCodesFields';
import { IcLock } from './icons';
import { AppModal } from './ui/AppModal';
import { Button } from './ui/Button';
import { CollapsibleCard } from './ui/CollapsibleCard';
import { useToast } from './ui/Toast';
import { t, tn, tx } from '../lib/i18n';

/**
 * Desktop only, and only for someone who went back to 2026.10.82 to 2026.10.84, changed the password there and came back:
 * those versions leave images, attached files and versions closed under the earlier password. Asks for it once and
 * opens them for good (electron/earlierPassword.cjs). A banner in the app and a card in Settings; nobody else sees either.
 */
type Counts = { images: number; files: number; versions: number };
type Closed = Counts & { codes: boolean };

/** After the first screen and the other start-up work: finding out may mean reading every image once. */
const FIRST_LOOK_MS = 15_000;
const LATER_MS = 14 * 24 * 60 * 60 * 1000;
const CHANGED = 'cadence:earlier-password-changed';
const laterKey = (userId: string) => `${STORAGE_PREFIX}.earlierPassword.laterUntil.${userId}`;

/** Two weeks the first time, for good the second: someone who does not know that password can do nothing about it. */
function putOffNow(userId: string): void {
  try {
    const again = localStorage.getItem(laterKey(userId)) !== null;
    localStorage.setItem(laterKey(userId), again ? 'always' : String(Date.now() + LATER_MS));
  } catch {
    /* no storage: it comes back next time */
  }
}

function putOff(userId: string): boolean {
  try {
    const value = localStorage.getItem(laterKey(userId));
    if (value === 'always') return true;
    const until = Number(value);
    // A date further away than that can only come from a changed clock.
    return until > Date.now() && until <= Date.now() + LATER_MS;
  } catch {
    return false;
  }
}

export function countWords({ images, files, versions }: Counts): string {
  const parts = [
    images === 0 ? null : tn(images, '{n} image', '{n} images'),
    files === 0 ? null : tn(files, '{n} attached file', '{n} attached files'),
    versions === 0 ? null : tn(versions, '{n} earlier note version', '{n} earlier note versions'),
  ].filter(Boolean);
  return parts.length > 1
    ? t('{list} and {last}', { list: parts.slice(0, -1).join(', '), last: parts.at(-1) ?? '' })
    : (parts[0] ?? t('Nothing'));
}

function useClosed(delay: number, wanted = true): Closed | null {
  const { user } = useAccount();
  const userId = user?.id;
  const [closed, setClosed] = useState<Closed | null>(null);
  useEffect(() => {
    setClosed(null);
    const ask = window.cadence?.accountEarlierPassword;
    if (!userId || !ask || !wanted) return undefined;
    let gone = false;
    const look = () =>
      void ask().then(
        (r) => {
          if (!gone) setClosed(r?.closed ?? null);
        },
        () => undefined,
      );
    const timer = window.setTimeout(look, delay);
    window.addEventListener(CHANGED, look);
    return () => {
      gone = true;
      window.clearTimeout(timer);
      window.removeEventListener(CHANGED, look);
    };
  }, [userId, delay, wanted]);
  return closed;
}

export function EarlierPasswordBanner() {
  const { user } = useAccount();
  const userId = user?.id ?? '';
  const [, setPutOffs] = useState(0);
  const waits = putOff(userId);
  const closed = useClosed(FIRST_LOOK_MS, !waits);
  const [asking, setAsking] = useState(false);
  if (!closed || waits) return null;
  return (
    <>
      <div role="status" className="data-integrity-banner">
        <span className="data-integrity-banner__icon" aria-hidden>
          <IcLock size={16} />
        </span>
        <div className="data-integrity-banner__text">
          <strong>{t('Your earlier password is needed for {what}.', { what: countWords(closed) })}</strong>{' '}
          <span className="data-integrity-banner__detail">
            {t(
              'It is still on this computer. This happens when the password is changed while going back to an older version of Cadence.',
            )}
          </span>
        </div>
        <div className="data-integrity-banner__actions">
          <button type="button" className="data-integrity-banner__btn data-integrity-banner__btn--primary" onClick={() => setAsking(true)}>
            {t('Open them')}
          </button>
          <button
            type="button"
            className="data-integrity-banner__btn"
            title={t('You also find this in Settings, under Account')}
            onClick={() => {
              putOffNow(userId);
              setPutOffs((n) => n + 1);
            }}
          >
            {t('Later')}
          </button>
        </div>
      </div>
      {asking ? <EarlierPasswordDialog closed={closed} onClose={() => setAsking(false)} /> : null}
    </>
  );
}

/** In Settings, also after "Later". */
export function EarlierPasswordCard() {
  const closed = useClosed(0);
  const [asking, setAsking] = useState(false);
  if (!closed) return null;
  return (
    <CollapsibleCard id="earlier-password" title={t('Earlier password needed')} badge={t('Action needed')} defaultOpen>
      <p className="muted">
        {t(
          'Closed under an earlier password: {what}. This happens when the password is changed while going back to an older version of Cadence. It stays on this computer until you open it.',
          { what: countWords(closed) },
        )}
      </p>
      <Button type="button" variant="secondary" icon={<IcLock size={17} />} onClick={() => setAsking(true)}>
        {t('Open them')}
      </Button>
      {asking ? <EarlierPasswordDialog closed={closed} onClose={() => setAsking(false)} /> : null}
    </CollapsibleCard>
  );
}

function EarlierPasswordDialog({ closed, onClose }: { closed: Closed; onClose: () => void }) {
  const toast = useToast();
  const formId = useId();
  const errId = useId();
  const [withCodes, setWithCodes] = useState(false);
  const [password, setPassword] = useState('');
  const [codes, setCodes] = useState<string[]>(() => Array(RECOVERY_CODE_COUNT).fill(''));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const passwordRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // After the dialog took the focus for itself.
    const frame = requestAnimationFrame(() => passwordRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [withCodes]);
  // Closing it does not stop the work, and a half-finished run goes on by itself later; it only must not look idle.
  const close = useCallback(() => {
    if (!busy) onClose();
  }, [busy, onClose]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (withCodes && normalizeRecoveryCodes(codes).length !== RECOVERY_CODE_COUNT) {
      setErr(t('Each recovery code field must be filled in.'));
      return;
    }
    setErr('');
    setBusy(true);
    const r = await window.cadence!.accountOpenWithEarlierPassword!(withCodes ? { codes } : { password }).catch(() => null);
    setBusy(false);
    if (!r?.ok || !r.opened) {
      setErr(r?.error ?? t('That did not work. Nothing was lost; please try again.'));
      return;
    }
    const left = r.left ?? { images: 0, files: 0, versions: 0 };
    const opened = r.opened.images + r.opened.files + r.opened.versions > 0;
    if (opened) {
      toast.showSuccess(
        t('Opened: {what}', { what: countWords(r.opened) }),
        t('They use your current password from now on. Open a note again to see its images.'),
      );
    }
    window.dispatchEvent(new Event(CHANGED));
    if (r.failed) {
      setErr(t('Some could not be saved on this computer. Nothing was lost; Cadence tries them again at the next start.'));
    } else if (left.images + left.files + left.versions > 0 && r.more) {
      setPassword('');
      setCodes(Array(RECOVERY_CODE_COUNT).fill(''));
      setErr(t('Still closed, under yet another password: {what}. If you know that one, enter it here.', { what: countWords(left) }));
    } else {
      if (left.images + left.files + left.versions > 0) {
        toast.showError(
          t('Could not be opened: {what}', { what: countWords(left) }),
          t('Cadence has no other earlier password to try for them. They stay on this computer, and a backup may still have them.'),
        );
      }
      onClose();
    }
  };

  return (
    <AppModal
      onClose={close}
      closeOnBackdrop={false}
      title={withCodes ? t('Open with your earlier recovery codes') : t('Open with your earlier password')}
      icon={<IcLock size={18} />}
      size="md"
      layout="flex"
      panelClassName="earlier-password-dialog"
      description={
        withCodes
          ? tx(
              'For {what}. Enter the recovery codes you had <b>before</b> you changed or reset it in the older version. Your current password stays as it is.',
              { what: countWords(closed), b: (c) => <strong>{c}</strong> },
            )
          : tx(
              'For {what}. Enter the password you had <b>before</b> you changed or reset it in the older version. Your current password stays as it is.',
              { what: countWords(closed), b: (c) => <strong>{c}</strong> },
            )
      }
      footer={
        <>
          {/* Here and not under the fields, where eight codes can push it out of sight. */}
          <p id={errId} className="auth-err" role="alert" hidden={!err}>
            {err}
          </p>
          <div className="app-modal__actions">
            <button type="button" className="app-modal__btn-cancel" onClick={close} disabled={busy}>
              {t('Not now')}
            </button>
            <button type="submit" form={formId} className="app-modal__btn-confirm" disabled={busy || (!withCodes && !password)}>
              {busy ? t('Opening…') : t('Open them')}
            </button>
          </div>
        </>
      }
    >
      <form id={formId} className="auth-form" onSubmit={(e) => void submit(e)}>
        {withCodes ? (
          <RecoveryCodesFields codes={codes} onChange={setCodes} />
        ) : (
          <label className="field">
            <span>{t('Earlier password')}</span>
            <input
              className="input"
              type="password"
              // Not the current one: a password manager must neither fill that in nor save this one over it.
              autoComplete="off"
              ref={passwordRef}
              value={password}
              aria-describedby={err ? errId : undefined}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
        )}
        {closed.codes ? (
          <button
            type="button"
            className="auth-link auth-link--inline"
            disabled={busy}
            onClick={() => {
              setWithCodes((v) => !v);
              setErr('');
            }}
          >
            {withCodes ? t('Use the earlier password instead') : t('I only have the recovery codes from then')}
          </button>
        ) : null}
        <p className="muted small">
          {t('If you know neither, choose Not now. Nothing is deleted, and your notes and tasks are not affected.')}
        </p>
      </form>
    </AppModal>
  );
}
