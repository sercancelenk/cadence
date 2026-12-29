import { FormEvent, useEffect, useId, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { IcLogIn } from '../components/icons';
import { AuthLocalFirstNotice } from '../components/AuthLocalFirstNotice';
import { AuthBrandHeader } from '../components/AuthBrandHeader';
import { usePageTitle } from '../components/pageTitle';
import { Button } from '../components/ui/Button';
import { useAccount } from '../AccountContext';
import { AuthLanguageLink } from '../components/auth/AuthLanguageLink';
import { t, tx } from '../lib/i18n';

export function LoginPage() {
  const { user, loading, login, pendingReauth, accountsUnreadable, refresh } = useAccount();
  usePageTitle(t('Sign in'));
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: { pathname: string } } | null)?.from?.pathname ?? '/';

  const [email, setEmail] = useState(pendingReauth?.email ?? '');
  const [password, setPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const pwdId = useId();
  const [err, setErr] = useState('');

  // When the session resume detects a missing data key (e.g. process
  // restart after a PIN-protected boot), pre-fill the email so the user
  // doesn't have to remember which address they registered with.
  useEffect(() => {
    if (pendingReauth?.email && !email) setEmail(pendingReauth.email);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingReauth?.email]);

  if (!loading && user) {
    return <Navigate to={from === '/login' ? '/' : from} replace />;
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
        <h1 className="auth-card__title">{t('Sign in')}</h1>
        <AuthLocalFirstNotice variant="login" />
        {accountsUnreadable ? (
          <div className="auth-banner" role="alert">
            {t(
              'The accounts on this computer could not be read just now. Your data was not changed, and there is no need to create a new account. If this keeps happening, restore the file {file} from a backup of your computer.',
              { file: 'cadence-accounts.json' },
            )}{' '}
            <button type="button" className="auth-link auth-link--inline" onClick={() => void refresh()}>
              {t('Try again')}
            </button>
          </div>
        ) : null}
        {pendingReauth ? (
          <div className="auth-banner" role="status" aria-live="polite">
            {pendingReauth.displayName
              ? t(
                  'Welcome back, {name}. Your workspace is encrypted at rest, so we need your account password once per app launch to unlock it. Your notes and todos are safe on disk — they will appear as soon as you sign in.',
                  { name: pendingReauth.displayName },
                )
              : t(
                  'Welcome back. Your workspace is encrypted at rest, so we need your account password once per app launch to unlock it. Your notes and todos are safe on disk — they will appear as soon as you sign in.',
                )}
          </div>
        ) : null}
        <form
          className="auth-form"
          onSubmit={async (e: FormEvent) => {
            e.preventDefault();
            setErr('');
            const r = await login(email, password);
            if (r.ok) navigate(from, { replace: true });
            else setErr(r.error ?? t('Sign-in failed.'));
          }}
        >
          <label className="field">
            <span>{t('Email')}</span>
            <input
              className="input"
              type="email"
              inputMode="email"
              autoComplete="email"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </label>
          {/* Not a wrapping <label>: the Show button inside it would take the label's name from the input. */}
          <div className="field">
            <span>
              <label htmlFor={pwdId}>{t('Password')}</label>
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
              autoComplete="current-password"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>
          {err ? <p className="auth-err">{err}</p> : null}
          <Button type="submit" variant="primary" className="auth-form__submit" icon={<IcLogIn size={18} />}>
            {t('Sign in')}
          </Button>
        </form>
        <p className="muted small" style={{ marginTop: 16 }}>
          {tx("Don't have an account? <create>Create one</create> · <recover>Recover with codes</recover>", {
            create: (c) => <Link to="/register">{c}</Link>,
            recover: (c) => <Link to="/recover">{c}</Link>,
          })}
        </p>
        <AuthLanguageLink />
      </div>
    </div>
  );
}
