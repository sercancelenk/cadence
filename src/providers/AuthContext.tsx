import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';

import { IcLock } from '../components/icons';
import { Button } from '../components/ui/Button';
import { flushPendingSaveGlobal } from '../lib/pendingSaveFlush';
import { t, tn, tx } from '../lib/i18n';

export type AuthPhase = 'loading' | 'open' | 'locked';

/** `lockedOut` means too many wrong tries: the PIN was not even checked, and `error` says how long to wait. */
export type PinUnlockResult = { ok: boolean; lockedOut?: boolean; error?: string };

type LockNotice = 'needs-account-password' | 'pin-file-changed' | null;

type Ctx = {
  phase: AuthPhase;
  pinEnabled: boolean;
  /** Why the lock screen may not accept the PIN the user expects. */
  lockNotice: LockNotice;
  /** Re-read the on-disk PIN status. Does NOT change phase after the first boot — see comment below. */
  refresh: () => Promise<void>;
  unlockWithPin: (pin: string) => Promise<PinUnlockResult>;
  /** Leave the lock screen without a PIN, after the PIN was removed. */
  openSession: () => void;
  lockSession: () => void;
};

const SessionCtx = createContext<Ctx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<AuthPhase>('loading');
  const [pinEnabled, setPinEnabled] = useState(false);
  const [lockNotice, setLockNotice] = useState<LockNotice>(null);
  // `bootSettled` flips true after the very first authStatus check completes.
  // Subsequent refresh() calls (e.g. after the user creates/removes a PIN in
  // Settings) only update the `pinEnabled` flag; they must NEVER toggle
  // `phase`, because doing so would either re-lock an already-unlocked user
  // (which is what happened on every Settings re-mount before this fix) or
  // race with an in-flight unlockWithPin() and drop a successful unlock.
  const bootSettled = useRef(false);

  const refresh = useCallback(async () => {
    const api = window.cadence;
    if (!api?.authStatus) {
      setPinEnabled(false);
      if (!bootSettled.current) {
        setPhase('open');
        bootSettled.current = true;
      }
      return;
    }
    try {
      const s = await api.authStatus();
      const en = !!s?.enabled;
      setPinEnabled(en);
      setLockNotice(s?.needsAccountPassword ? 'needs-account-password' : s?.pinFileChanged ? 'pin-file-changed' : null);
      if (!bootSettled.current) {
        setPhase(en ? 'locked' : 'open');
        bootSettled.current = true;
      }
    } catch {
      // No answer is not "no PIN". Locked is safe for someone without a PIN too: main then accepts any entry.
      if (!bootSettled.current) {
        setPinEnabled(true);
        setPhase('locked');
        bootSettled.current = true;
      }
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Main keeps its own lock gate for content it shows outside this window (menu bar focus rows,
  // quick capture). The renderer may only lower it: main opens the gate itself after a verified
  // unlock, so 'open' is never reported from here.
  useEffect(() => {
    if (phase === 'locked') window.cadence?.reportLocked?.();
  }, [phase]);

  const unlockWithPin = useCallback(async (pin: string) => {
    const r = await window.cadence?.authVerify?.({ pin });
    if (r?.ok) {
      setLockNotice(null);
      setPhase('open');
      return { ok: true };
    }
    return { ok: false, lockedOut: r?.lockedOut === true, error: r?.error };
  }, []);

  const openSession = useCallback(() => setPhase('open'), []);

  const lockSession = useCallback(() => {
    if (pinEnabled) setPhase('locked');
  }, [pinEnabled]);

  const v = useMemo(
    () => ({ phase, pinEnabled, lockNotice, refresh, unlockWithPin, openSession, lockSession }),
    [phase, pinEnabled, lockNotice, refresh, unlockWithPin, openSession, lockSession],
  );

  return <SessionCtx.Provider value={v}>{children}</SessionCtx.Provider>;
}

export function useSession(): Ctx {
  const x = useContext(SessionCtx);
  if (!x) throw new Error('useSession outside AuthProvider');
  return x;
}

/**
 * Whether an assistant asked while Cadence was locked (electron/agentAccess/index.cjs). Main says only that, never who
 * or what, and forgets it at the unlock.
 */
function useAssistantWaiting(locked: boolean): boolean {
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    setWaiting(false);
    const api = window.cadence?.agentAccess;
    if (!locked || !api?.onWaiting) return;
    let current = true;
    const off = api.onWaiting((next) => setWaiting(next));
    void api.waiting?.().then(
      (r) => current && setWaiting(r.waiting === true),
      () => undefined,
    );
    return () => {
      current = false;
      off();
    };
  }, [locked]);
  return waiting;
}

export function AuthGate({ children }: { children: ReactNode }) {
  const { phase, lockNotice, unlockWithPin, openSession, refresh } = useSession();
  const assistantWaiting = useAssistantWaiting(phase === 'locked');
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  const [attempts, setAttempts] = useState(0);
  const [recoveringByChoice, setRecovering] = useState(false);
  const pinUnusable = lockNotice === 'needs-account-password';
  const recovering = recoveringByChoice || pinUnusable;
  const [recoveryPwd, setRecoveryPwd] = useState('');
  const [recoveryErr, setRecoveryErr] = useState('');
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [showDiag, setShowDiag] = useState(false);
  const [diag, setDiag] = useState<string>('');

  const loadDiag = useCallback(async () => {
    const api = window.cadence;
    const lines: string[] = [];
    try {
      const s = await api?.authStatus?.();
      lines.push(`authStatus.enabled: ${s?.enabled ?? '—'}`);
      const userPath = await api?.userDataPath?.();
      lines.push(`userDataPath: ${userPath ?? '—'}`);
      const v = await api?.getAppVersion?.();
      lines.push(`appVersion: ${v ?? '—'}`);
    } catch (e) {
      lines.push(`diag error: ${(e as Error)?.message ?? e}`);
    }
    setDiag(lines.join('\n'));
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    const result = await unlockWithPin(pin);
    if (result.ok) {
      setPin('');
      setAttempts(0);
      return;
    }
    if (result.lockedOut) {
      // Not a wrong guess: the lock did not look at the PIN, so it does not count toward opening the reset form.
      setErr(result.error || t('Too many attempts. Try again in a little while.'));
      return;
    }
    const next = attempts + 1;
    setAttempts(next);
    if (next === 3) {
      // After 3 failed attempts, surface recovery upfront once — typing the wrong PIN three times
      // almost always means the user has forgotten it. Later tries stay on the PIN form (the
      // "Forgot PIN?" link below is always there), so someone who does know it can keep trying
      // and, in the end, sees the lockout message instead of being sent away each time.
      setErr(t('Incorrect PIN. Reset it with your account password below.'));
      setRecovering(true);
    } else if (next < 3) {
      setErr(
        tn(
          3 - next,
          'Incorrect PIN. {n} more attempt before recovery opens.',
          'Incorrect PIN. {n} more attempts before recovery opens.',
        ),
      );
    } else {
      setErr(t('Incorrect PIN. Forgot it? Use “Forgot PIN?” below to reset it with your account password.'));
    }
  };

  // The recovery page replaces the open workspace, so anything not yet on disk goes there first.
  const openCodeRecovery = async () => {
    setRecoveryErr('');
    try {
      await flushPendingSaveGlobal();
    } catch {
      setRecoveryErr(t('Your latest changes could not be saved yet, so this screen stays open. Try again in a moment.'));
      return;
    }
    // The desktop app routes by hash, and this gate needs no router of its own.
    window.location.hash = '#/recover?from=lock';
  };

  const submitRecovery = async (e: FormEvent) => {
    e.preventDefault();
    setRecoveryErr('');
    setRecoveryBusy(true);
    try {
      const r = await window.cadence?.authResetWithAccountPassword?.({ password: recoveryPwd });
      if (!r) {
        setRecoveryErr(t('Recovery is only available in the desktop app.'));
        return;
      }
      if (r.ok) {
        setRecoveryPwd('');
        setRecovering(false);
        await refresh();
        // The PIN is gone, so there is nothing left to unlock. `refresh` never changes the phase after
        // boot, so without this the lock screen stays up and accepts anything.
        openSession();
      } else {
        setRecoveryErr(r.error || t('Could not reset PIN.'));
      }
    } finally {
      setRecoveryBusy(false);
    }
  };

  if (phase === 'loading') {
    return (
      <div className="boot">
        <div className="boot__card">{t('Checking lock status…')}</div>
      </div>
    );
  }

  if (phase === 'locked') {
    return (
      <div className="auth-screen">
        <div className="auth-card">
          <h1 className="auth-card__title">Cadence</h1>
          {!recovering ? (
            <>
              <p className="muted">{t('PIN protection is enabled on this device. Enter your PIN to continue.')}</p>
              {assistantWaiting ? (
                <p className="muted small" role="status">
                  {t('An assistant is waiting. It can go on once you unlock Cadence.')}
                </p>
              ) : null}
              {lockNotice === 'pin-file-changed' ? (
                <p className="muted small" role="status">
                  {t(
                    'The PIN file on this device was changed or removed outside this version of Cadence. Use the PIN you last set in this version, or reset it with your account password.',
                  )}
                </p>
              ) : null}
              <form onSubmit={submit}>
                <input
                  className="input"
                  style={{ width: '100%', marginTop: 12 }}
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  placeholder="PIN"
                  value={pin}
                  autoFocus
                  onChange={(e) => setPin(e.target.value)}
                />
                {err ? <p className="auth-err">{err}</p> : null}
                <Button variant="primary" className="auth-form__submit auth-unlock-submit" type="submit" icon={<IcLock size={18} />}>
                  {t('Unlock')}
                </Button>
              </form>
              <button
                type="button"
                className="auth-link"
                onClick={() => { setErr(''); setRecovering(true); }}
              >
                {t('Forgot PIN? Reset with account password')}
              </button>
              <button
                type="button"
                className="auth-link auth-link--muted"
                onClick={() => {
                  setShowDiag((v) => !v);
                  if (!showDiag) void loadDiag();
                }}
              >
                {showDiag ? t('Hide diagnostics') : t('Diagnostics')}
              </button>
              {showDiag ? (
                <pre className="auth-diag" aria-live="polite">{diag || t('Loading…')}</pre>
              ) : null}
            </>
          ) : (
            <>
              {pinUnusable ? (
                <p className="muted" role="status">{t("The PIN saved on this device can't be read.")}</p>
              ) : null}
              <p className="muted">
                {tx(
                  "Enter your <b>account password</b> to remove the PIN. Your data is already encrypted with this password, so resetting the PIN doesn't grant any new access.",
                  { b: (c) => <strong>{c}</strong> },
                )}
              </p>
              <form onSubmit={submitRecovery}>
                <input
                  className="input"
                  style={{ width: '100%', marginTop: 12 }}
                  type="password"
                  autoComplete="current-password"
                  placeholder={t('Account password')}
                  value={recoveryPwd}
                  onChange={(e) => setRecoveryPwd(e.target.value)}
                  disabled={recoveryBusy}
                />
                {recoveryErr ? <p className="auth-err">{recoveryErr}</p> : null}
                <Button
                  variant="primary"
                  className="auth-form__submit auth-unlock-submit"
                  type="submit"
                  icon={<IcLock size={18} />}
                  disabled={recoveryBusy}
                >
                  {recoveryBusy ? t('Resetting…') : t('Remove PIN')}
                </Button>
              </form>
              <button type="button" className="auth-link" onClick={() => void openCodeRecovery()}>
                {t('Forgot the password too? Set a new one with your recovery codes')}
              </button>
              {pinUnusable ? null : (
                <button
                  type="button"
                  className="auth-link"
                  onClick={() => { setRecoveryErr(''); setRecovering(false); }}
                >
                  {t('Back to PIN entry')}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
