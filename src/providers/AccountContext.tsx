import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';
import { flushPendingSaveGlobal, sealWorkspaceForSignOut, unsealWorkspace } from '../lib/pendingSaveFlush';
import { blockInputForSignOut, releaseInputBlockForSignOut } from '../lib/signOutInputBlock';
import { STORAGE_PREFIX } from '../lib/appBranding';
import { primeRichTextAttachmentUserId, clearRichTextAttachmentUserIdCache } from '../lib/richTextAttachmentUser';
import { pbkdf2HashPassword, pbkdf2VerifyPassword } from '../lib/passwordPbkdf2';
import {
  RECOVERY_CODE_COUNT,
  generateRecoveryCodes,
  isRecoveryEnvelope,
  randomRecoveryProofSecret,
  unwrapRecoverySecret,
  wrapRecoverySecret,
  type RecoveryEnvelope,
} from '../lib/accountRecovery';
import {
  clearPendingRecoveryEnvelope,
  readPendingRecoveryEnvelope,
  stashPendingRecoveryEnvelope,
} from '../lib/pendingRecoveryEnvelope';
import { t } from '../lib/i18n';

export type AccountUser = { id: string; email: string; displayName?: string };

/**
 * Surfaces a session-resume that could not derive the data key. The renderer
 * routes the user to /login with the email pre-filled instead of dropping
 * them into an empty workspace (which is what happened before — and was the
 * single root cause behind "PIN açtım, restart yaptım, bütün datam gitti").
 */
export type PendingReauth = { email: string; displayName?: string };

type Ctx = {
  user: AccountUser | null;
  loading: boolean;
  pendingReauth: PendingReauth | null;
  /** The accounts on this computer could not be read just now (desktop): nobody was signed out, `refresh` tries again. */
  accountsUnreadable: boolean;
  clearPendingReauth: () => void;
  refresh: () => Promise<void>;
  login: (email: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  register: (opts: {
    email: string;
    password: string;
    displayName: string;
    migrateLegacy?: boolean;
  }) => Promise<{ ok: boolean; error?: string; warn?: string; recoveryCodes?: string[] }>;
  /** Resolves false when the user cancelled (unsaved File mode text), true once signed out. */
  logout: () => Promise<boolean>;
  changePassword: (opts: {
    oldPassword: string;
    newPassword: string;
  }) => Promise<{ ok: boolean; error?: string; recoveryInvalidated?: boolean }>;
  /** Verify the *current* account password without performing any state change. */
  verifyPassword: (password: string) => Promise<{ ok: boolean; error?: string }>;
  recoverWithCodes: (opts: {
    email: string;
    codes: string[];
    newPassword: string;
  }) => Promise<{ ok: boolean; error?: string; needsRecoverySetup?: boolean }>;
  /** The same reset with the codes kept on this Mac; macOS asks for Touch ID or the Mac password. */
  recoverWithKeptCodes: (opts: {
    email: string;
    newPassword: string;
  }) => Promise<{ ok: boolean; error?: string; needsRecoverySetup?: boolean }>;
  setupRecovery: (password: string) => Promise<{ ok: boolean; error?: string; recoveryCodes?: string[] }>;
  /** Persist recovery envelope after the user confirms they saved the codes. */
  confirmRecoverySetup: () => Promise<{ ok: boolean; error?: string; keepFailed?: boolean; outdated?: boolean }>;
  getRecoveryStatus: () => Promise<{ configured: boolean; configuredAt?: string; keptOnThisMac?: boolean }>;
  hasElectronAccounts: boolean;
  hasLegacyData: boolean;
  refreshLegacyHint: () => Promise<void>;
};

const AccountCtx = createContext<Ctx | null>(null);

/**
 * Asked before sign-out with the signed-in account's id. `false` keeps the session (the user chose Cancel,
 * or text that lives outside the workspace, like a file open in File mode, could not be saved).
 */
/**
 * A guard's answer: no, yes, or yes with what to do once the account is signed out. `onSignedOut` runs only
 * after the sign-out itself succeeded, so a sign-out that fails later changes nothing the guard guards.
 */
export type SignOutAnswer = boolean | { onSignedOut: () => void };
export type SignOutGuard = (accountId: string) => Promise<SignOutAnswer>;

const signOutGuards = new Set<SignOutGuard>();

/** Registers a sign-out question; returns the unregister function. */
export function registerSignOutGuard(guard: SignOutGuard): () => void {
  signOutGuards.add(guard);
  return () => {
    signOutGuards.delete(guard);
  };
}

/** Called when a sign-out the guards let through did not happen after all (a guard refused, or a step threw). */
const signOutAbortedListeners = new Set<() => void>();

/**
 * A guard that already acted for the sign-out (File mode ends its files) hears here that the account is
 * still signed in, so it can stop waiting for the shell to go. Returns the unregister function.
 */
export function registerSignOutAbortedListener(listener: () => void): () => void {
  signOutAbortedListeners.add(listener);
  return () => {
    signOutAbortedListeners.delete(listener);
  };
}

/**
 * The logout that is running, from before the guards are asked until it returned or threw; null otherwise.
 * Single-flight: a second `logout()` meanwhile gets this same run (guards asked once, one flush, one IPC).
 */
let runningLogout: Promise<boolean> | null = null;

/**
 * A logout is running. File mode keeps its sign-out hold while this is true even when the shell mounts again
 * (lock, unlock): only the logout's own end (signed out, or `signOutAborted`) may lift it.
 */
export function logoutInProgress(): boolean {
  return runningLogout !== null;
}

function signOutAborted(): void {
  for (const listener of [...signOutAbortedListeners]) listener();
}

/** null when a guard says no; else what the guards do once the sign-out happened. */
async function signOutAllowed(accountId: string): Promise<(() => void)[] | null> {
  const afterwards: (() => void)[] = [];
  for (const guard of [...signOutGuards]) {
    const answer = await guard(accountId);
    if (answer === false) return null;
    if (answer !== true) afterwards.push(answer.onSignedOut);
  }
  return afterwards;
}

const DEV_ACCOUNTS_KEY = `${STORAGE_PREFIX}-browser-accounts`;
const DEV_SESSION_KEY = `${STORAGE_PREFIX}-browser-session`;

type StoredUser = AccountUser & {
  saltB64: string;
  hashB64: string;
  createdAt: string;
  recoveryEnvelope?: RecoveryEnvelope;
  recoveryConfiguredAt?: string;
};

function useElectronAccount(): boolean {
  return typeof window !== 'undefined' && !!window.cadence?.accountSession;
}

async function readDevAccounts(): Promise<{ users: StoredUser[] }> {
  try {
    const raw = localStorage.getItem(DEV_ACCOUNTS_KEY);
    if (!raw) return { users: [] };
    const o = JSON.parse(raw) as { users?: StoredUser[] };
    return { users: Array.isArray(o.users) ? o.users : [] };
  } catch {
    return { users: [] };
  }
}

function writeDevAccounts(users: StoredUser[]) {
  localStorage.setItem(DEV_ACCOUNTS_KEY, JSON.stringify({ users }));
}

function readDevSessionUserId(): string | null {
  try {
    const raw = localStorage.getItem(DEV_SESSION_KEY);
    if (!raw) return null;
    const o = JSON.parse(raw) as { userId?: string };
    return typeof o.userId === 'string' && o.userId ? o.userId : null;
  } catch {
    return null;
  }
}

function writeDevSession(userId: string | null) {
  if (!userId) localStorage.removeItem(DEV_SESSION_KEY);
  else localStorage.setItem(DEV_SESSION_KEY, JSON.stringify({ userId }));
}

export function AccountProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AccountUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [hasLegacyData, setHasLegacyData] = useState(false);
  const [pendingReauth, setPendingReauth] = useState<PendingReauth | null>(null);
  const [accountsUnreadable, setAccountsUnreadable] = useState(false);
  const electron = useElectronAccount();

  const clearPendingReauth = useCallback(() => setPendingReauth(null), []);

  const refreshLegacyHint = useCallback(async () => {
    if (window.cadence?.accountHasLegacyData) {
      const r = await window.cadence.accountHasLegacyData();
      setHasLegacyData(!!r?.has);
    } else {
      setHasLegacyData(false);
    }
  }, []);

  const refresh = useCallback(async () => {
    if (window.cadence?.accountSession) {
      const r = await window.cadence.accountSession();
      // `requiresAuth` means: a session ID is on disk but the account is
      // encrypted and we have no key in memory. We MUST NOT pretend the
      // user is signed in (that's the bug that made every restart look
      // like data loss). Surface the email so /login can pre-fill it.
      if (!r?.user && r?.requiresAuth && typeof r.email === 'string' && r.email) {
        setPendingReauth({ email: r.email, displayName: r.displayName });
      } else {
        setPendingReauth(null);
      }
      setAccountsUnreadable(!!r?.accountsUnreadable);
      setUser(r?.user ?? null);
      primeRichTextAttachmentUserId(r?.user?.id);
      setLoading(false);
      await refreshLegacyHint();
      return;
    }
    const uid = readDevSessionUserId();
    if (!uid) {
      setUser(null);
      setLoading(false);
      return;
    }
    const { users } = await readDevAccounts();
    const u = users.find((x) => x.id === uid);
    if (!u) {
      writeDevSession(null);
      setUser(null);
    } else {
      setUser({ id: u.id, email: u.email, displayName: u.displayName });
      primeRichTextAttachmentUserId(u.id);
    }
    setLoading(false);
  }, [refreshLegacyHint]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const login = useCallback(
    async (email: string, password: string) => {
      const em = email.trim().toLowerCase();
      if (window.cadence?.accountLogin) {
        const r = await window.cadence.accountLogin({ email: em, password });
        if (r?.ok && r.user) {
          setUser(r.user);
          primeRichTextAttachmentUserId(r.user.id);
          return { ok: true as const };
        }
        return { ok: false as const, error: r?.error ?? t('Sign-in failed.') };
      }
      const { users } = await readDevAccounts();
      const u = users.find((x) => x.email === em);
      if (!u) {
        // Distinct messages help diagnose mobile Safari localStorage / autofill
        // issues. Counts only: e-mail addresses never go to the console.
        console.warn('[cadence] login: no account for the typed address; stored accounts:', users.length);
        return {
          ok: false as const,
          error: t(
            'No account is registered for {email} on this device. Did you create the account in another browser, or in private/incognito mode?',
            { email: em },
          ),
        };
      }
      const ok = await pbkdf2VerifyPassword(password, u.saltB64, u.hashB64);
      if (!ok) {
        console.warn('[cadence] login: password mismatch (stored hash length:', u.hashB64.length, ')');
        return { ok: false as const, error: t('Incorrect password for this account.') };
      }
      writeDevSession(u.id);
      setUser({ id: u.id, email: u.email, displayName: u.displayName });
      primeRichTextAttachmentUserId(u.id);
      return { ok: true as const };
    },
    [],
  );

  const register = useCallback(
    async (opts: { email: string; password: string; displayName: string; migrateLegacy?: boolean }) => {
      const em = opts.email.trim().toLowerCase();
      const displayName = opts.displayName.trim();
      if (opts.password.length < 8) return { ok: false as const, error: t('Password must be at least 8 characters.') };
      if (!em.includes('@')) return { ok: false as const, error: t('Please enter a valid email.') };

      if (window.cadence?.accountRegister) {
        const r = await window.cadence.accountRegister({
          email: em,
          password: opts.password,
          displayName,
          migrateLegacy: opts.migrateLegacy,
        });
        if (r?.ok && r.user) {
          setUser(r.user);
          primeRichTextAttachmentUserId(r.user.id);
          return { ok: true as const, warn: r.warn, recoveryCodes: r.recoveryCodes };
        }
        return { ok: false as const, error: r?.error ?? t('Sign-up failed.') };
      }

      const { users } = await readDevAccounts();
      if (users.some((u) => u.email === em)) return { ok: false as const, error: t('An account already exists for this email.') };
      const { saltB64, hashB64 } = await pbkdf2HashPassword(opts.password);
      const id = crypto.randomUUID();
      let recoveryCodes: string[] | undefined;
      let recoveryEnvelope: RecoveryEnvelope | undefined;
      let recoveryConfiguredAt: string | undefined;
      try {
        const codes = generateRecoveryCodes();
        const proof = randomRecoveryProofSecret();
        recoveryEnvelope = await wrapRecoverySecret(proof, codes);
        recoveryCodes = codes;
        recoveryConfiguredAt = new Date().toISOString();
      } catch {
        /* recovery is best-effort; account creation must still succeed */
      }
      const row: StoredUser = {
        id,
        email: em,
        displayName: displayName || undefined,
        saltB64,
        hashB64,
        createdAt: new Date().toISOString(),
        recoveryEnvelope,
        recoveryConfiguredAt,
      };
      try {
        writeDevAccounts([...users, row]);
        writeDevSession(id);
      } catch (err) {
        // localStorage can throw on iOS Safari (private mode, quota, ITP
        // eviction). Surface this rather than silently leaving the user in
        // an "I registered but can't log in" loop.
        return {
          ok: false as const,
          error: t(
            'Could not store the new account on this device ({error}). Make sure you are not in private/incognito mode and try again.',
            { error: String((err as Error)?.message ?? err) },
          ),
        };
      }
      // Sanity-check: read back what we wrote so a bug here surfaces at
      // registration time, not three steps later when the user is locked out.
      const verify = await readDevAccounts();
      if (!verify.users.some((u) => u.email === em)) {
        return {
          ok: false as const,
          error: t(
            'The browser did not persist the new account (this can happen in private mode or with strict storage settings).',
          ),
        };
      }
      setUser({ id, email: em, displayName: displayName || undefined });
      primeRichTextAttachmentUserId(id);
      return { ok: true as const, recoveryCodes };
    },
    [],
  );

  /** The body of `logout`; `logout` runs it at most once at a time (`logoutInProgress`). */
  const logoutSteps = useCallback(async (): Promise<boolean> => {
    // Unsaved text outside the workspace (File mode) is asked about first: Save / Don't save / Cancel.
    // Cancel keeps the session exactly as it is.
    let afterwards: (() => void)[] | null;
    try {
      afterwards = user ? await signOutAllowed(user.id) : [];
    } catch (err) {
      // A guard failed instead of answering: an earlier yes (and its hold) must not outlive this sign-out.
      signOutAborted();
      throw err;
    }
    if (afterwards === null) {
      signOutAborted();
      return false;
    }
    try {
      // From here no input may reach the app until the sign-out ends or fails: the workspace is about to be
      // written for the last time and sealed, so anything typed later could not be saved. Inside the `try`:
      // whatever fails from here on, the guards still hear that the sign-out did not happen.
      blockInputForSignOut();
      // Writes until nothing is left unsaved, then refuses further edits, so the session ends holding
      // every edit (a single flush could miss one made while its write was in flight).
      await sealWorkspaceForSignOut();
      if (window.cadence?.accountLogout) {
        await window.cadence.accountLogout();
      } else {
        writeDevSession(null);
      }
    } catch (err) {
      // Still signed in: edits work again, then tell the guards and fail exactly as before.
      try {
        unsealWorkspace();
        releaseInputBlockForSignOut();
      } finally {
        signOutAborted();
      }
      throw err;
    }
    // Signed out: now the guards' answers take effect (File mode ends its files, drops what was let go).
    for (const step of afterwards) {
      try {
        step();
      } catch {
        // The account is signed out already; the shell must still go.
        console.warn('[cadence] logout: a sign-out step failed');
      }
    }
    // Commit now so the signed-in shell (its editors included) is gone before input comes back.
    // The session has ended whatever the render does: the account's caches go in any case.
    try {
      flushSync(() => setUser(null));
    } finally {
      releaseInputBlockForSignOut();
      clearRichTextAttachmentUserIdCache();
      clearPendingRecoveryEnvelope();
    }
    return true;
  }, [user]);

  const logout = useCallback((): Promise<boolean> => {
    // A second sign-out while one runs (a second click during File mode's hold) must not ask the guards
    // again: its Save would write text the user already answered "Don't save" for.
    if (runningLogout) return runningLogout;
    // The steps start one microtask later, so the first guard already sees `logoutInProgress()`; `finally`
    // runs after `runningLogout = run` below on every exit, so the run can never stay set.
    const run = Promise.resolve()
      .then(logoutSteps)
      .finally(() => {
        if (runningLogout === run) runningLogout = null;
      });
    runningLogout = run;
    return run;
  }, [logoutSteps]);

  const changePassword = useCallback(
    async ({ oldPassword, newPassword }: { oldPassword: string; newPassword: string }) => {
      if (typeof newPassword !== 'string' || newPassword.length < 8) {
        return { ok: false as const, error: t('New password must be at least 8 characters.') };
      }
      if (oldPassword === newPassword) {
        return { ok: false as const, error: t('New password must be different from the current one.') };
      }
      try {
        await flushPendingSaveGlobal();
      } catch {
        // Re-keying the workspace must not start over edits that are not on disk.
        return {
          ok: false as const,
          error: t('Your latest changes could not be saved, so the password was not changed. Try again.'),
        };
      }
      if (window.cadence?.accountChangePassword) {
        const r = await window.cadence.accountChangePassword({ oldPassword, newPassword });
        return r?.ok
          ? { ok: true as const, recoveryInvalidated: true }
          : { ok: false as const, error: r?.error ?? t('Could not change password.') };
      }
      // Browser dev fallback: verify against stored PBKDF2 hash, then rotate.
      if (!user) return { ok: false as const, error: t('Not signed in.') };
      const { users } = await readDevAccounts();
      const u = users.find((x) => x.id === user.id);
      if (!u) return { ok: false as const, error: t('Account not found.') };
      const ok = await pbkdf2VerifyPassword(oldPassword, u.saltB64, u.hashB64);
      if (!ok) return { ok: false as const, error: t('Current password is incorrect.') };
      const { saltB64, hashB64 } = await pbkdf2HashPassword(newPassword);
      const hadRecovery = isRecoveryEnvelope(u.recoveryEnvelope);
      const next: StoredUser = { ...u, saltB64, hashB64 };
      delete next.recoveryEnvelope;
      delete next.recoveryConfiguredAt;
      writeDevAccounts(users.map((x) => (x.id === u.id ? next : x)));
      return { ok: true as const, recoveryInvalidated: hadRecovery };
    },
    [user],
  );

  const recoverWithCodes = useCallback(
    async ({ email, codes, newPassword }: { email: string; codes: string[]; newPassword: string }) => {
      const em = email.trim().toLowerCase();
      if (!em.includes('@')) return { ok: false as const, error: t('Please enter a valid email.') };
      if (!Array.isArray(codes) || codes.length !== RECOVERY_CODE_COUNT) {
        return { ok: false as const, error: t('Enter all {count} recovery codes.', { count: RECOVERY_CODE_COUNT }) };
      }
      const normalized = codes.map((c) => c.trim()).filter(Boolean);
      if (normalized.length !== RECOVERY_CODE_COUNT) {
        return { ok: false as const, error: t('Each recovery code field must be filled in.') };
      }
      if (typeof newPassword !== 'string' || newPassword.length < 8) {
        return { ok: false as const, error: t('New password must be at least 8 characters.') };
      }

      if (window.cadence?.accountRecoverWithCodes) {
        try {
          await flushPendingSaveGlobal();
        } catch {
          return {
            ok: false as const,
            error: t('Your latest changes could not be saved, so recovery was not started. Try again.'),
          };
        }
        const r = await window.cadence.accountRecoverWithCodes({ email: em, codes, newPassword });
        if (r?.ok && r.user) {
          setUser(r.user);
          primeRichTextAttachmentUserId(r.user.id);
          return { ok: true as const, needsRecoverySetup: r.needsRecoverySetup };
        }
        return { ok: false as const, error: r?.error ?? t('Recovery failed.') };
      }

      const { users } = await readDevAccounts();
      const u = users.find((x) => x.email === em);
      if (!u || !isRecoveryEnvelope(u.recoveryEnvelope)) {
        return { ok: false as const, error: t('Recovery is not available for this account on this device.') };
      }
      const proof = await unwrapRecoverySecret(u.recoveryEnvelope, codes);
      if (!proof) return { ok: false as const, error: t('Recovery codes are incorrect.') };

      const { saltB64, hashB64 } = await pbkdf2HashPassword(newPassword);
      const next: StoredUser = { ...u, saltB64, hashB64 };
      delete next.recoveryEnvelope;
      delete next.recoveryConfiguredAt;
      writeDevAccounts(users.map((x) => (x.id === u.id ? next : x)));
      writeDevSession(u.id);
      setUser({ id: u.id, email: u.email, displayName: u.displayName });
      primeRichTextAttachmentUserId(u.id);
      return { ok: true as const, needsRecoverySetup: true };
    },
    [],
  );

  const recoverWithKeptCodes = useCallback(async ({ email, newPassword }: { email: string; newPassword: string }) => {
    if (!window.cadence?.accountRecoverWithKeptCodes) {
      return { ok: false as const, error: t('This device keeps no recovery codes.') };
    }
    try {
      await flushPendingSaveGlobal();
    } catch {
      return {
            ok: false as const,
            error: t('Your latest changes could not be saved, so recovery was not started. Try again.'),
          };
    }
    const r = await window.cadence.accountRecoverWithKeptCodes({ email, newPassword });
    if (!r?.ok || !r.user) return { ok: false as const, error: r?.error ?? t('Recovery failed.') };
    setUser(r.user);
    primeRichTextAttachmentUserId(r.user.id);
    return { ok: true as const, needsRecoverySetup: r.needsRecoverySetup };
  }, []);

  const setupRecovery = useCallback(
    async (password: string) => {
      if (typeof password !== 'string' || !password) {
        return { ok: false as const, error: t('Account password is required.') };
      }
      if (window.cadence?.accountSetupRecovery) {
        const r = await window.cadence.accountSetupRecovery({ password });
        return r?.ok && r.recoveryCodes
          ? { ok: true as const, recoveryCodes: r.recoveryCodes }
          : { ok: false as const, error: r?.error ?? t('Could not create recovery codes.') };
      }
      if (!user) return { ok: false as const, error: t('Not signed in.') };
      const { users } = await readDevAccounts();
      const u = users.find((x) => x.id === user.id);
      if (!u) return { ok: false as const, error: t('Account not found.') };
      const ok = await pbkdf2VerifyPassword(password, u.saltB64, u.hashB64);
      if (!ok) return { ok: false as const, error: t('Incorrect account password.') };
      try {
        const codes = generateRecoveryCodes();
        const proof = randomRecoveryProofSecret();
        const envelope = await wrapRecoverySecret(proof, codes);
        stashPendingRecoveryEnvelope(envelope);
        return { ok: true as const, recoveryCodes: codes };
      } catch (err) {
        return {
          ok: false as const,
          error: err instanceof Error ? err.message : t('Could not create recovery codes.'),
        };
      }
    },
    [user],
  );

  const confirmRecoverySetup = useCallback(async () => {
    if (window.cadence?.accountConfirmRecoverySetup) {
      const r = await window.cadence.accountConfirmRecoverySetup();
      return r?.ok
        ? { ok: true as const, keepFailed: !!r.keepFailed }
        : { ok: false as const, error: r?.error ?? t('Could not save recovery codes.'), outdated: r?.outdated };
    }
    if (!user) return { ok: false as const, error: t('Not signed in.') };
    const envelope = readPendingRecoveryEnvelope();
    if (!envelope) {
      return { ok: false as const, error: t('No pending recovery setup. Generate codes again.') };
    }
    const { users } = await readDevAccounts();
    const u = users.find((x) => x.id === user.id);
    if (!u) return { ok: false as const, error: t('Account not found.') };
    const next: StoredUser = {
      ...u,
      recoveryEnvelope: envelope,
      recoveryConfiguredAt: new Date().toISOString(),
    };
    writeDevAccounts(users.map((x) => (x.id === u.id ? next : x)));
    clearPendingRecoveryEnvelope();
    return { ok: true as const };
  }, [user]);

  const getRecoveryStatus = useCallback(async () => {
    if (window.cadence?.accountGetRecoveryStatus) {
      const r = await window.cadence.accountGetRecoveryStatus();
      return {
        configured: !!r?.configured,
        configuredAt: typeof r?.configuredAt === 'string' ? r.configuredAt : undefined,
        keptOnThisMac: !!r?.keptOnThisMac,
      };
    }
    if (!user) return { configured: false };
    const { users } = await readDevAccounts();
    const u = users.find((x) => x.id === user.id);
    if (!u) return { configured: false };
    return {
      configured: isRecoveryEnvelope(u.recoveryEnvelope),
      configuredAt: u.recoveryConfiguredAt,
    };
  }, [user]);

  const verifyPassword = useCallback(
    async (password: string) => {
      if (typeof password !== 'string' || !password) {
        return { ok: false as const, error: t('Account password is required.') };
      }
      if (window.cadence?.accountVerifyPassword) {
        const r = await window.cadence.accountVerifyPassword({ password });
        return r?.ok
          ? { ok: true as const }
          : { ok: false as const, error: r?.error ?? t('Could not verify account password.') };
      }
      // Browser dev fallback: verify against stored PBKDF2 hash for the
      // currently signed-in user.
      if (!user) return { ok: false as const, error: t('Not signed in.') };
      const { users } = await readDevAccounts();
      const u = users.find((x) => x.id === user.id);
      if (!u) return { ok: false as const, error: t('Account not found.') };
      const ok = await pbkdf2VerifyPassword(password, u.saltB64, u.hashB64);
      return ok
        ? { ok: true as const }
        : { ok: false as const, error: t('Incorrect account password.') };
    },
    [user],
  );

  // Once the user actually signs in, the pending re-auth banner is moot —
  // clear it so the login screen and any consumers don't flash stale state.
  useEffect(() => {
    if (user && pendingReauth) setPendingReauth(null);
  }, [user, pendingReauth]);

  const v = useMemo(
    () => ({
      user,
      loading,
      pendingReauth,
      accountsUnreadable: accountsUnreadable && !user,
      clearPendingReauth,
      refresh,
      login,
      register,
      logout,
      changePassword,
      verifyPassword,
      recoverWithCodes,
      recoverWithKeptCodes,
      setupRecovery,
      confirmRecoverySetup,
      getRecoveryStatus,
      hasElectronAccounts: electron,
      hasLegacyData,
      refreshLegacyHint,
    }),
    [user, loading, pendingReauth, accountsUnreadable, clearPendingReauth, refresh, login, register, logout, changePassword, verifyPassword, recoverWithCodes, setupRecovery, confirmRecoverySetup, getRecoveryStatus, electron, hasLegacyData, refreshLegacyHint],
  );

  return <AccountCtx.Provider value={v}>{children}</AccountCtx.Provider>;
}

export function useAccount(): Ctx {
  const x = useContext(AccountCtx);
  if (!x) throw new Error('useAccount outside AccountProvider');
  return x;
}
