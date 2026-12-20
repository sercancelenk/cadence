/**
 * Regression tests for the session-resume bug that caused "PIN açtım, restart
 * yaptım, bütün datam gitti".
 *
 * Root cause history (May 2026):
 *   1. The Electron main process only puts the per-user data key into
 *      memory inside `account:login` / `account:register`. Process restart
 *      drops that map — there's nowhere safe to persist a password-derived
 *      key without prompting the user again.
 *   2. Before this fix, `account:session` happily returned the resumed user
 *      anyway. The renderer treated it as a normal sign-in, the next
 *      `data:load` failed with `no-key`, and the UI booted into an empty
 *      workspace. Worse, the first save fell through `writeUserData` with
 *      no key in memory and silently wrote PLAINTEXT, overwriting the
 *      encrypted file.
 *   3. The fix is to make `account:session` return `requiresAuth: true`
 *      (and a hint email) instead of pretending the resume succeeded.
 *      The renderer routes the user to /login pre-filled, derives the key
 *      via `account:login`, and the encrypted file is reachable again.
 *
 * These tests pin both halves of the contract:
 *   - `refresh()` exposes `pendingReauth` (not `user`) when the IPC says
 *     a re-auth is required.
 *   - A successful follow-up `login()` clears `pendingReauth` so banners
 *     and pre-fill state don't linger.
 */

import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AccountProvider,
  logoutInProgress,
  registerSignOutAbortedListener,
  registerSignOutGuard,
  useAccount,
} from './AccountContext';
import { registerFlushPendingSave, unregisterFlushPendingSave } from '../lib/pendingSaveFlush';
import { STORAGE_PREFIX } from '../lib/appBranding';

type SessionResp = {
  user: { id: string; email: string; displayName?: string } | null;
  requiresAuth?: boolean;
  email?: string;
  displayName?: string;
};

function setupCadence(opts: {
  session: SessionResp;
  login?: (
    payload: { email: string; password: string },
  ) => { ok: boolean; user?: SessionResp['user']; error?: string };
}) {
  const cadence = {
    accountSession: vi.fn(async () => opts.session),
    accountLogin: vi.fn(async (payload: { email: string; password: string }) =>
      opts.login ? opts.login(payload) : { ok: true, user: { id: 'u1', email: payload.email } },
    ),
    accountRegister: vi.fn(),
    accountLogout: vi.fn(async () => ({ ok: true })),
    accountChangePassword: vi.fn(),
    accountVerifyPassword: vi.fn(),
    accountHasLegacyData: vi.fn(async () => ({ has: false })),
  };
  // The renderer code only checks `window.cadence?.accountSession`; the rest
  // of the surface is irrelevant to this test, so we cast to the partial we
  // care about.
  (window as unknown as { cadence: typeof cadence }).cadence = cadence;
  return cadence;
}

function Probe() {
  const a = useAccount();
  return (
    <div>
      <div data-testid="loading">{a.loading ? '1' : '0'}</div>
      <div data-testid="user">{a.user ? a.user.email : ''}</div>
      <div data-testid="reauth">{a.pendingReauth ? a.pendingReauth.email : ''}</div>
      <div data-testid="reauthName">{a.pendingReauth?.displayName ?? ''}</div>
      <button
        type="button"
        data-testid="signin"
        onClick={() => {
          void a.login('pin@cadence.app', 'correct-horse-battery');
        }}
      >
        sign in
      </button>
    </div>
  );
}

beforeEach(() => {
  // Clean slate per test — leaking `window.cadence` across tests was the
  // single biggest source of flake when this file was first added.
  delete (window as unknown as { cadence?: unknown }).cadence;
});

afterEach(() => {
  // Vitest doesn't auto-run testing-library's cleanup unless `globals: true`
  // is set, and we keep that off so other tests don't accidentally rely on
  // jest-like ambient globals. Tear the DOM down explicitly between tests
  // to avoid "Found multiple elements" errors when the same testid renders
  // in back-to-back Probes.
  cleanup();
  delete (window as unknown as { cadence?: unknown }).cadence;
});

describe('AccountContext / session-resume re-auth flow', () => {
  it('returns no user but exposes pendingReauth when IPC reports requiresAuth', async () => {
    setupCadence({
      session: { user: null, requiresAuth: true, email: 'pin@cadence.app', displayName: 'Sercan' },
    });

    render(
      <AccountProvider>
        <Probe />
      </AccountProvider>,
    );

    await waitFor(() => expect(screen.getByTestId('loading').textContent).toBe('0'));
    expect(screen.getByTestId('user').textContent).toBe('');
    expect(screen.getByTestId('reauth').textContent).toBe('pin@cadence.app');
    expect(screen.getByTestId('reauthName').textContent).toBe('Sercan');
  });

  it('treats a missing-but-not-requiresAuth response as a clean signed-out state', async () => {
    setupCadence({ session: { user: null } });

    render(
      <AccountProvider>
        <Probe />
      </AccountProvider>,
    );

    await waitFor(() => expect(screen.getByTestId('loading').textContent).toBe('0'));
    expect(screen.getByTestId('reauth').textContent).toBe('');
    expect(screen.getByTestId('user').textContent).toBe('');
  });

  it('routes a fully-resumed session straight into the workspace', async () => {
    setupCadence({
      session: { user: { id: 'u1', email: 'ok@cadence.app', displayName: 'Plain' } },
    });

    render(
      <AccountProvider>
        <Probe />
      </AccountProvider>,
    );

    await waitFor(() => expect(screen.getByTestId('user').textContent).toBe('ok@cadence.app'));
    expect(screen.getByTestId('reauth').textContent).toBe('');
  });

  it('clears pendingReauth as soon as login succeeds', async () => {
    setupCadence({
      session: { user: null, requiresAuth: true, email: 'pin@cadence.app' },
      login: ({ email }) => ({ ok: true, user: { id: 'u1', email } }),
    });

    render(
      <AccountProvider>
        <Probe />
      </AccountProvider>,
    );

    await waitFor(() => expect(screen.getByTestId('reauth').textContent).toBe('pin@cadence.app'));

    await act(async () => {
      screen.getByTestId('signin').click();
    });

    await waitFor(() => expect(screen.getByTestId('user').textContent).toBe('pin@cadence.app'));
    await waitFor(() => expect(screen.getByTestId('reauth').textContent).toBe(''));
  });
});

describe('AccountContext / browser sign-in diagnostics', () => {
  it('never writes an e-mail address to the console', async () => {
    localStorage.setItem(
      `${STORAGE_PREFIX}-browser-accounts`,
      JSON.stringify({
        users: [{ id: 'u-stored', email: 'stored.person@example.com', saltB64: 'AAAAAAAAAAAAAAAAAAAAAA==', hashB64: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', createdAt: '2026-01-01T00:00:00.000Z' }],
      }),
    );
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => undefined),
    );
    let api: ReturnType<typeof useAccount> | null = null;
    function Capture() {
      api = useAccount();
      return null;
    }
    render(
      <AccountProvider>
        <Capture />
      </AccountProvider>,
    );
    await waitFor(() => expect(api?.loading).toBe(false));
    let unknown: { ok: boolean } | undefined;
    let wrong: { ok: boolean } | undefined;
    await act(async () => {
      unknown = await api!.login('typed.person@example.com', 'whatever-password');
      wrong = await api!.login('stored.person@example.com', 'not-the-password');
    });
    expect(unknown?.ok).toBe(false);
    expect(wrong?.ok).toBe(false);
    const printed = spies.flatMap((s) => s.mock.calls).map((args) => JSON.stringify(args)).join('\n');
    expect(printed).not.toMatch(/@/);
    spies.forEach((s) => s.mockRestore());
    localStorage.clear();
  });
});

describe('AccountContext / sign-out guard (unsaved text outside the workspace)', () => {
  function SignOutProbe() {
    const a = useAccount();
    return (
      <div>
        <div data-testid="user">{a.user ? a.user.email : ''}</div>
        <button type="button" data-testid="signout" onClick={() => void a.logout()}>
          sign out
        </button>
      </div>
    );
  }

  it('asks every guard with the account id; a "no" keeps the session and calls no logout', async () => {
    const cadence = setupCadence({ session: { user: { id: 'u1', email: 'ok@cadence.app' } } });
    let answer = false;
    const seen: string[] = [];
    const off = registerSignOutGuard(async (id) => {
      seen.push(id);
      return answer;
    });
    try {
      render(
        <AccountProvider>
          <SignOutProbe />
        </AccountProvider>,
      );
      await waitFor(() => expect(screen.getByTestId('user').textContent).toBe('ok@cadence.app'));
      await act(async () => {
        screen.getByTestId('signout').click();
      });
      expect(seen).toEqual(['u1']);
      expect(cadence.accountLogout).not.toHaveBeenCalled();
      expect(screen.getByTestId('user').textContent).toBe('ok@cadence.app');

      answer = true;
      await act(async () => {
        screen.getByTestId('signout').click();
      });
      expect(cadence.accountLogout).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(screen.getByTestId('user').textContent).toBe(''));
    } finally {
      off();
    }
  });

  it('tells the aborted-listeners when a let-through sign-out does not happen (a guard says no, or logout throws)', async () => {
    const cadence = setupCadence({ session: { user: { id: 'u1', email: 'ok@cadence.app' } } });
    let answer = false;
    const offGuard = registerSignOutGuard(async () => answer);
    const aborted = vi.fn();
    const offAborted = registerSignOutAbortedListener(aborted);
    let api: ReturnType<typeof useAccount> | null = null;
    function Probe() {
      api = useAccount();
      return <div data-testid="user">{api.user ? api.user.email : ''}</div>;
    }
    try {
      render(
        <AccountProvider>
          <Probe />
        </AccountProvider>,
      );
      await waitFor(() => expect(screen.getByTestId('user').textContent).toBe('ok@cadence.app'));
      await act(async () => {
        expect(await api!.logout()).toBe(false);
      });
      expect(aborted).toHaveBeenCalledTimes(1);

      answer = true;
      cadence.accountLogout.mockRejectedValueOnce(new Error('ipc down'));
      await act(async () => {
        await expect(api!.logout()).rejects.toThrow('ipc down');
      });
      expect(aborted).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('user').textContent).toBe('ok@cadence.app');

      await act(async () => {
        expect(await api!.logout()).toBe(true);
      });
      expect(aborted).toHaveBeenCalledTimes(2);
    } finally {
      offGuard();
      offAborted();
    }
  });

  it('a yes with a step runs that step only after the account logout, and a failing step still signs out', async () => {
    const cadence = setupCadence({ session: { user: { id: 'u1', email: 'ok@cadence.app' } } });
    const order: string[] = [];
    cadence.accountLogout.mockImplementation(async () => {
      order.push('logout');
      return { ok: true };
    });
    const offA = registerSignOutGuard(async () => ({ onSignedOut: () => order.push('step a') }));
    const offB = registerSignOutGuard(async () => ({
      onSignedOut: () => {
        throw new Error('step failed');
      },
    }));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let api: ReturnType<typeof useAccount> | null = null;
    function Probe() {
      api = useAccount();
      return <div data-testid="user">{api.user ? api.user.email : ''}</div>;
    }
    try {
      render(
        <AccountProvider>
          <Probe />
        </AccountProvider>,
      );
      await waitFor(() => expect(screen.getByTestId('user').textContent).toBe('ok@cadence.app'));
      await act(async () => {
        expect(await api!.logout()).toBe(true);
      });
      expect(order).toEqual(['logout', 'step a']);
      expect(screen.getByTestId('user').textContent).toBe('');
    } finally {
      offA();
      offB();
      warn.mockRestore();
    }
  });

  async function renderSignedIn() {
    const cadence = setupCadence({ session: { user: { id: 'u1', email: 'ok@cadence.app' } } });
    let api: ReturnType<typeof useAccount> | null = null;
    function Probe() {
      api = useAccount();
      return <div data-testid="user">{api.user ? api.user.email : ''}</div>;
    }
    render(
      <AccountProvider>
        <Probe />
      </AccountProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('user').textContent).toBe('ok@cadence.app'));
    return { cadence, logout: () => api!.logout() };
  }

  it('a later guard saying no: the step of an earlier yes never runs, and the aborted-listeners hear it once', async () => {
    const step = vi.fn();
    const aborted = vi.fn();
    const offs = [
      registerSignOutGuard(async () => ({ onSignedOut: step })),
      registerSignOutGuard(async () => false),
      registerSignOutAbortedListener(aborted),
    ];
    try {
      const { cadence, logout } = await renderSignedIn();
      await act(async () => {
        expect(await logout()).toBe(false);
      });
      expect(step).not.toHaveBeenCalled();
      expect(aborted).toHaveBeenCalledTimes(1);
      expect(cadence.accountLogout).not.toHaveBeenCalled();
      expect(screen.getByTestId('user').textContent).toBe('ok@cadence.app');
    } finally {
      offs.forEach((off) => off());
    }
  });

  it('a guard that throws: the aborted-listeners hear it, the error goes to the caller, nothing is signed out', async () => {
    const step = vi.fn();
    const aborted = vi.fn();
    const offs = [
      registerSignOutGuard(async () => ({ onSignedOut: step })),
      registerSignOutGuard(async () => {
        throw new Error('guard broke');
      }),
      registerSignOutAbortedListener(aborted),
    ];
    try {
      const { cadence, logout } = await renderSignedIn();
      await act(async () => {
        await expect(logout()).rejects.toThrow('guard broke');
      });
      expect(aborted).toHaveBeenCalledTimes(1);
      expect(step).not.toHaveBeenCalled();
      expect(cadence.accountLogout).not.toHaveBeenCalled();
      expect(screen.getByTestId('user').textContent).toBe('ok@cadence.app');
    } finally {
      offs.forEach((off) => off());
    }
  });
});

describe('logout: "a logout is running" (File mode keeps its sign-out hold through a lock/unlock)', () => {
  async function renderSignedIn() {
    const cadence = setupCadence({ session: { user: { id: 'u1', email: 'ok@cadence.app' } } });
    let api: ReturnType<typeof useAccount> | null = null;
    function Probe() {
      api = useAccount();
      return <div data-testid="user">{api.user ? api.user.email : ''}</div>;
    }
    render(
      <AccountProvider>
        <Probe />
      </AccountProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('user').textContent).toBe('ok@cadence.app'));
    return { cadence, logout: () => api!.logout() };
  }

  it('is on from the guards to the end, and off after a successful logout', async () => {
    const seen: boolean[] = [];
    const offs = [
      registerSignOutGuard(async () => {
        seen.push(logoutInProgress());
        return { onSignedOut: () => seen.push(logoutInProgress()) };
      }),
    ];
    try {
      const { cadence, logout } = await renderSignedIn();
      cadence.accountLogout.mockImplementation(async () => {
        seen.push(logoutInProgress());
        return { ok: true };
      });
      expect(logoutInProgress()).toBe(false);
      await act(async () => {
        expect(await logout()).toBe(true);
      });
      expect(seen).toEqual([true, true, true]);
      expect(logoutInProgress()).toBe(false);
    } finally {
      offs.forEach((off) => off());
    }
  });

  it('is off after a guard says no', async () => {
    const offs = [registerSignOutGuard(async () => false)];
    try {
      const { logout } = await renderSignedIn();
      await act(async () => {
        expect(await logout()).toBe(false);
      });
      expect(logoutInProgress()).toBe(false);
    } finally {
      offs.forEach((off) => off());
    }
  });

  it('is off after a guard throws', async () => {
    const offs = [
      registerSignOutGuard(async () => {
        throw new Error('guard broke');
      }),
    ];
    try {
      const { logout } = await renderSignedIn();
      await act(async () => {
        await expect(logout()).rejects.toThrow('guard broke');
      });
      expect(logoutInProgress()).toBe(false);
    } finally {
      offs.forEach((off) => off());
    }
  });

  it('is off after the flush throws, and after the account logout throws', async () => {
    const { cadence, logout } = await renderSignedIn();
    registerFlushPendingSave(async () => {
      throw new Error('flush failed');
    });
    try {
      await act(async () => {
        await expect(logout()).rejects.toThrow('flush failed');
      });
      expect(logoutInProgress()).toBe(false);
    } finally {
      unregisterFlushPendingSave();
    }
    cadence.accountLogout.mockRejectedValueOnce(new Error('ipc down'));
    await act(async () => {
      await expect(logout()).rejects.toThrow('ipc down');
    });
    expect(logoutInProgress()).toBe(false);
    expect(screen.getByTestId('user').textContent).toBe('ok@cadence.app');
  });

  it('is off after a sign-out step throws (the account is signed out all the same)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const offs = [
      registerSignOutGuard(async () => ({
        onSignedOut: () => {
          throw new Error('step failed');
        },
      })),
    ];
    try {
      const { logout } = await renderSignedIn();
      await act(async () => {
        expect(await logout()).toBe(true);
      });
      expect(logoutInProgress()).toBe(false);
      expect(screen.getByTestId('user').textContent).toBe('');
    } finally {
      offs.forEach((off) => off());
      warn.mockRestore();
    }
  });

  it('a second logout while one runs gets that run: guards asked once, one account logout, the same result', async () => {
    const guard = vi.fn(async () => true);
    const offs = [registerSignOutGuard(guard)];
    try {
      const { cadence, logout } = await renderSignedIn();
      let finish: () => void = () => {};
      cadence.accountLogout.mockImplementationOnce(
        () =>
          new Promise((r) => {
            finish = () => r({ ok: true });
          }),
      );
      let first: Promise<boolean> | null = null;
      act(() => {
        first = logout();
      });
      await waitFor(() => expect(cadence.accountLogout).toHaveBeenCalledTimes(1));
      let second: Promise<boolean> | null = null;
      act(() => {
        second = logout();
      });
      expect(second).toBe(first);
      await act(async () => {
        finish();
        expect(await second!).toBe(true);
      });
      expect(guard).toHaveBeenCalledTimes(1);
      expect(cadence.accountLogout).toHaveBeenCalledTimes(1);
      expect(logoutInProgress()).toBe(false);
      expect(screen.getByTestId('user').textContent).toBe('');
    } finally {
      offs.forEach((off) => off());
    }
  });

  it('a second logout while a failing one runs gets the same error; the aborted-listeners hear it once', async () => {
    const guard = vi.fn(async () => true);
    const aborted = vi.fn();
    const offs = [registerSignOutGuard(guard), registerSignOutAbortedListener(aborted)];
    try {
      const { cadence, logout } = await renderSignedIn();
      let fail: () => void = () => {};
      cadence.accountLogout.mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            fail = () => reject(new Error('ipc down'));
          }),
      );
      let first: Promise<boolean> | null = null;
      let second: Promise<boolean> | null = null;
      act(() => {
        first = logout();
      });
      await waitFor(() => expect(cadence.accountLogout).toHaveBeenCalledTimes(1));
      act(() => {
        second = logout();
      });
      await act(async () => {
        fail();
        await expect(first!).rejects.toThrow('ipc down');
        await expect(second!).rejects.toThrow('ipc down');
      });
      expect(guard).toHaveBeenCalledTimes(1);
      expect(cadence.accountLogout).toHaveBeenCalledTimes(1);
      expect(aborted).toHaveBeenCalledTimes(1);
      expect(logoutInProgress()).toBe(false);
      expect(screen.getByTestId('user').textContent).toBe('ok@cadence.app');
    } finally {
      offs.forEach((off) => off());
    }
  });

  it('after a run ended, the next logout is a fresh run that asks the guards again', async () => {
    let answer = false;
    const guard = vi.fn(async () => answer);
    const offs = [registerSignOutGuard(guard)];
    try {
      const { cadence, logout } = await renderSignedIn();
      await act(async () => {
        expect(await logout()).toBe(false);
      });
      expect(logoutInProgress()).toBe(false);
      answer = true;
      await act(async () => {
        expect(await logout()).toBe(true);
      });
      expect(guard).toHaveBeenCalledTimes(2);
      expect(cadence.accountLogout).toHaveBeenCalledTimes(1);
      expect(logoutInProgress()).toBe(false);
    } finally {
      offs.forEach((off) => off());
    }
  });

  it('an aborted-listener that throws: logout rejects with its error (as on 9ba64bd), the run is released', async () => {
    const offs = [
      registerSignOutGuard(async () => false),
      registerSignOutAbortedListener(() => {
        throw new Error('listener broke');
      }),
    ];
    try {
      const { cadence, logout } = await renderSignedIn();
      await act(async () => {
        await expect(logout()).rejects.toThrow('listener broke');
      });
      expect(logoutInProgress()).toBe(false);
      expect(cadence.accountLogout).not.toHaveBeenCalled();
      expect(screen.getByTestId('user').textContent).toBe('ok@cadence.app');
    } finally {
      offs.forEach((off) => off());
    }
  });
});
