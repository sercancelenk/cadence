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

export function RegisterPage() {
  const { user, loading, register, hasLegacyData, refreshLegacyHint } = useAccount();
  usePageTitle('Create account');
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
        <div className="boot__card">Loading…</div>
      </div>
    );
  }

  return (
    <div className="auth-screen">
      <AuthBrandHeader />
      <div className="auth-card auth-card--wide">
        <h1 className="auth-card__title">Create account</h1>
        <AuthLocalFirstNotice variant="register" />
        <form
          className="auth-form"
          onSubmit={async (e: FormEvent) => {
            e.preventDefault();
            setErr('');
            if (password.length < 8) {
              setErr('Password must be at least 8 characters.');
              return;
            }
            if (password !== password2) {
              setErr('Passwords do not match.');
              return;
            }
            const r = await register({ email, password, displayName, migrateLegacy: hasLegacyData ? migrateLegacy : false });
            if (r.ok) {
              if (displayName.trim()) sessionStorage.setItem(`${STORAGE_PREFIX}-profile-seed`, displayName.trim());
              if (r.recoveryCodes?.length) stashPendingRecoveryCodes(r.recoveryCodes);
              navigate('/', { replace: true });
              if (r.warn) toast.showWarning('Account created with a caveat', r.warn);
            } else setErr(r.error ?? 'Sign-up failed.');
          }}
        >
          <label className="field">
            <span>Display name</span>
            <input className="input" placeholder="e.g. Jane Doe" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
          </label>
          <label className="field">
            <span>Email</span>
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
              <label htmlFor={pwdId}>Password (8+ characters)</label>
              <button
                type="button"
                className="auth-link auth-link--inline"
                aria-controls={pwdId}
                onClick={() => setShowPwd((v) => !v)}
              >
                {showPwd ? 'Hide' : 'Show'}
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
            <span>Confirm password</span>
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
              <span className="small">Import legacy single-file data (leeadman-data.json from the pre-rename build) into this account</span>
            </label>
          ) : null}
          {err ? <p className="auth-err">{err}</p> : null}
          <Button type="submit" variant="primary" className="auth-form__submit" icon={<IcPlus size={18} />}>
            Create account
          </Button>
        </form>
        <p className="muted small" style={{ marginTop: 16 }}>
          Already have an account? <Link to="/login">Sign in</Link>
        </p>
      </div>
    </div>
  );
}
