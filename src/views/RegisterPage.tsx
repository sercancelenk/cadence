import { FormEvent, useEffect, useId, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { IcPlus } from '../components/icons';
import { AuthLocalFirstNotice } from '../components/AuthLocalFirstNotice';
import { AuthBrandHeader } from '../components/AuthBrandHeader';
import { usePageTitle } from '../components/pageTitle';
import { Button } from '../components/ui/Button';
import { useToast } from '../components/ui/Toast';
import { useAccount } from '../AccountContext';
import { STORAGE_PREFIX } from '../lib/appBranding';
import { stashPendingRecoveryCodes } from '../lib/pendingRecoveryCodes';
import { AuthLanguageLink } from '../components/auth/AuthLanguageLink';
import { t, tx } from '../lib/i18n';

export function RegisterPage() {
  const { user, loading, register, hasLegacyData, refreshLegacyHint } = useAccount();
  usePageTitle(t('Create account'));
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const pwdId = useId();
  const [displayName, setDisplayName] = useState('');
  const [migrateLegacy, setMigrateLegacy] = useState(false);
  const [err, setErr] = useState('');
  const toast = useToast();

  useEffect(() => {
    void refreshLegacyHint();
  }, [refreshLegacyHint]);

  if (!loading && user) {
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
        <h1 className="auth-card__title">{t('Create account')}</h1>
        <AuthLocalFirstNotice variant="register" />
        <form
          className="auth-form"
          onSubmit={async (e: FormEvent) => {
            e.preventDefault();
            setErr('');
            if (password.length < 8) {
              setErr(t('Password must be at least 8 characters.'));
              return;
            }
            if (password !== password2) {
              setErr(t('Passwords do not match.'));
              return;
            }
            const r = await register({ email, password, displayName, migrateLegacy: hasLegacyData ? migrateLegacy : false });
            if (r.ok) {
              if (displayName.trim()) sessionStorage.setItem(`${STORAGE_PREFIX}-profile-seed`, displayName.trim());
              if (r.recoveryCodes?.length) stashPendingRecoveryCodes(r.recoveryCodes);
              navigate('/', { replace: true });
              if (r.warn) toast.showWarning(t('Account created with a caveat'), r.warn);
            } else setErr(r.error ?? t('Sign-up failed.'));
          }}
        >
          <label className="field">
            <span>{t('Display name')}</span>
            <input
              className="input"
              placeholder={t('e.g. Jane Doe')}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
            />
          </label>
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
              <label htmlFor={pwdId}>{t('Password (8+ characters)')}</label>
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
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>
          <label className="field">
            <span>{t('Confirm password')}</span>
            <input
              className="input"
              type={showPwd ? 'text' : 'password'}
              autoComplete="new-password"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={password2}
              onChange={(e) => setPassword2(e.target.value)}
              required
            />
          </label>
          {hasLegacyData ? (
            <label className="row" style={{ gap: 8, marginTop: 4 }}>
              <input type="checkbox" checked={migrateLegacy} onChange={(e) => setMigrateLegacy(e.target.checked)} />
              <span className="small">
                {t('Import legacy single-file data (leeadman-data.json from the pre-rename build) into this account')}
              </span>
            </label>
          ) : null}
          {err ? <p className="auth-err">{err}</p> : null}
          <Button type="submit" variant="primary" className="auth-form__submit" icon={<IcPlus size={18} />}>
            {t('Create account')}
          </Button>
        </form>
        <p className="muted small" style={{ marginTop: 16 }}>
          {tx('Already have an account? <link>Sign in</link>', { link: (c) => <Link to="/login">{c}</Link> })}
        </p>
        <AuthLanguageLink />
      </div>
    </div>
  );
}
