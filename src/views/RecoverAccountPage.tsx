import { FormEvent, useEffect, useId, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { AuthLocalFirstNotice } from '../components/AuthLocalFirstNotice';
import { AuthBrandHeader } from '../components/AuthBrandHeader';
import { usePageTitle } from '../components/pageTitle';
import { Button } from '../components/ui/Button';
import { useAccount } from '../providers/AccountContext';
import { RecoveryCodesFields } from '../components/RecoveryCodesFields';
import { RECOVERY_CODE_COUNT, normalizeRecoveryCodes } from '../lib/accountRecovery';
import { t, tx } from '../lib/i18n';

export function RecoverAccountPage() {
  const { user, loading, recoverWithCodes, recoverWithKeptCodes } = useAccount();
  usePageTitle(t('Recover account'));
  const navigate = useNavigate();
  // From the PIN lock screen the account is signed in; it still needs this page when the password is forgotten.
  const fromLock = new URLSearchParams(useLocation().search).get('from') === 'lock';

  const [typedEmail, setEmail] = useState('');
  // From the lock screen only the open account can be recovered. Another one would replace a session that may
  // still hold unsaved File mode text; that takes a sign-out, which asks about it.
  const lockedEmail = fromLock && user ? user.email : null;
  const email = lockedEmail ?? typedEmail;
  const [codes, setCodes] = useState<string[]>(() => Array(RECOVERY_CODE_COUNT).fill(''));
  const [newPassword, setNewPassword] = useState('');
  const [newPassword2, setNewPassword2] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const pwdId = useId();
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  /** Codes kept on this Mac: null while there are none, else whether to use them instead of typing. */
  const [useKept, setUseKept] = useState<boolean | null>(null);

  useEffect(() => {
    let gone = false;
    window.cadence?.accountHasKeptCodes?.().then(
      (r) => {
        if (!gone && r?.kept) setUseKept((v) => v ?? true);
      },
      () => undefined,
    );
    return () => {
      gone = true;
    };
  }, []);

  if (!loading && user && !fromLock) {
    return <Navigate to="/" replace />;
  }

  if (loading) {
    return (
      <div className="boot">
        <div className="boot__card">{t('Loading…')}</div>
      </div>
    );
  }

  return (
    <div className="auth-screen">
      <AuthBrandHeader />
      <div className="auth-card auth-card--wide">
        <h1 className="auth-card__title">{t('Recover account')}</h1>
        <AuthLocalFirstNotice variant="recover" />
        <form
          className="auth-form"
          onSubmit={async (e: FormEvent) => {
            e.preventDefault();
            setErr('');
            if (newPassword.length < 8) {
              setErr(t('New password must be at least 8 characters.'));
              return;
            }
            if (newPassword !== newPassword2) {
              setErr(t('Passwords do not match.'));
              return;
            }
            const normalized = normalizeRecoveryCodes(codes);
            if (!useKept && normalized.length !== RECOVERY_CODE_COUNT) {
              setErr(t('Each recovery code field must be filled in.'));
              return;
            }
            setBusy(true);
            const r = useKept
              ? await recoverWithKeptCodes({ email, newPassword })
              : await recoverWithCodes({ email, codes, newPassword });
            setBusy(false);
            if (!r.ok) {
              setErr(r.error ?? t('Recovery failed.'));
              return;
            }
            if (r.needsRecoverySetup) {
              navigate('/settings', {
                replace: true,
                state: { recoverySetupRequired: true },
              });
              return;
            }
            navigate('/', { replace: true });
          }}
        >
          <label className="field">
            <span>{t('Email')}</span>
            <input
              className="input"
              type="email"
              inputMode="email"
              autoComplete="email"
              value={email}
              readOnly={lockedEmail !== null}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </label>
          {useKept !== null ? (
            <p className="small muted">
              {useKept ? t('Uses the recovery codes kept on this Mac. macOS asks for Touch ID or your Mac password.') + ' ' : null}
              <button type="button" className="auth-link auth-link--inline" onClick={() => setUseKept(!useKept)}>
                {useKept ? t('Type the codes instead') : t('Use the codes kept on this Mac')}
              </button>
            </p>
          ) : null}
          {useKept ? null : (
            <RecoveryCodesFields codes={codes} onChange={setCodes} />
          )}
          {/* Not a wrapping <label>: the Show button inside it would take the label's name from the input. */}
          <div className="field">
            <span>
              <label htmlFor={pwdId}>{t('New password')}</label>
              <button
                type="button"
                className="auth-link auth-link--inline"
                aria-controls={pwdId}
                onClick={() => setShowPwd((v) => !v)}
              >
                {showPwd ? t('Hide') : t('Show')}
              </button>
            </span>
            <input
              id={pwdId}
              className="input"
              type={showPwd ? 'text' : 'password'}
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              required
            />
          </div>
          <label className="field">
            <span>{t('Confirm new password')}</span>
            <input
              className="input"
              type={showPwd ? 'text' : 'password'}
              autoComplete="new-password"
              value={newPassword2}
              onChange={(e) => setNewPassword2(e.target.value)}
              required
            />
          </label>
          {err ? <p className="auth-err">{err}</p> : null}
          <Button type="submit" variant="primary" className="auth-form__submit" disabled={busy}>
            {busy ? (useKept ? t('Waiting for macOS…') : t('Recovering…')) : t('Reset password')}
          </Button>
        </form>
        <p className="muted small" style={{ marginTop: 16 }}>
          {fromLock ? (
            tx('Afterwards, use the new password on the lock screen to remove the PIN. <link>Back to the lock screen</link>', {
              link: (c) => <Link to="/">{c}</Link>,
            })
          ) : (
            tx('Remember your password? <link>Sign in</link>', { link: (c) => <Link to="/login">{c}</Link> })
          )}
        </p>
      </div>
    </div>
  );
}
