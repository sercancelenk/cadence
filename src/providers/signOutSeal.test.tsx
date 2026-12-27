/**
 * Sign-out must not lose a workspace edit: everything typed before the sign-out is on disk (an accepted
 * `saveData`) before the account session ends, nothing is written after it, and a sign-out that fails
 * leaves the workspace editable and saving.
 *
 * Renders the real AccountProvider with the real AppDataProvider under it (keyed by the user, as
 * `ProtectedShell` does), against a fake bridge whose session ends at `accountLogout`.
 */
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeData, type AppData } from '../core/model';
import {
  beginUserOperation,
  DRAFT_UNSAVED,
  isPersistBlockedError,
  isSignOutSealError,
  registerBeforeFlushHook,
} from '../lib/pendingSaveFlush';
import { AccountProvider, registerSignOutAbortedListener, useAccount } from './AccountContext';
import { AppDataProvider, useAppData } from './AppDataContext';

type AppApi = ReturnType<typeof useAppData>;
type SaveCall = { lastTeamId: string | null; ok: boolean; order: number };

let order = 0;
let appApi: AppApi | null = null;
let accountApi: ReturnType<typeof useAccount> | null = null;

function AppProbe() {
  appApi = useAppData();
  return <div data-testid="workspace">{appApi.data.lastTeamId ?? ''}</div>;
}

function Shell() {
  accountApi = useAccount();
  const { user } = accountApi;
  if (!user) return <div data-testid="signed-out">signed out</div>;
  return (
    <AppDataProvider key={user.id}>
      <AppProbe />
    </AppDataProvider>
  );
}

function installBridge() {
  const state = {
    alive: true,
    hold: null as Promise<void> | null,
    saveResult: null as null | { ok: false; reason: string; error?: string },
    flushRequest: null as null | (() => void),
    saveError: null as null | ((evt: { reason: string; error?: string }) => void),
    loadResult: null as null | Record<string, unknown>,
  };
  const saves: SaveCall[] = [];
  let generation = 1;
  const cadence = {
    accountSession: vi.fn(async () => ({ user: { id: 'u1', email: 'ok@cadence.app' } })),
    accountHasLegacyData: vi.fn(async () => ({ has: false })),
    accountLogout: vi.fn(async () => {
      order += 1;
      state.alive = false;
      return { ok: true };
    }),
    loadDataResult: vi.fn(async () => state.loadResult ?? { ok: true, data: normalizeData(null) as AppData, writeGeneration: 1 }),
    importWorkspace: vi.fn(async () => ({ ok: true, writeGeneration: 50 })),
    onSaveError: vi.fn((cb: (evt: { reason: string; error?: string }) => void) => {
      state.saveError = cb;
      return () => {
        state.saveError = null;
      };
    }),
    saveData: vi.fn(async (payload: Record<string, unknown>) => {
      if (state.hold) await state.hold;
      order += 1;
      const lastTeamId = typeof payload.lastTeamId === 'string' ? payload.lastTeamId : null;
      if (state.saveResult) {
        saves.push({ lastTeamId, ok: false, order });
        return state.saveResult;
      }
      if (!state.alive) {
        saves.push({ lastTeamId, ok: false, order });
        return { ok: false, reason: 'no-session' };
      }
      generation += 1;
      saves.push({ lastTeamId, ok: true, order });
      return { ok: true, writeGeneration: generation };
    }),
    flushPendingSaveSync: vi.fn((payload: Record<string, unknown>) => {
      order += 1;
      const lastTeamId = typeof payload.lastTeamId === 'string' ? payload.lastTeamId : null;
      saves.push({ lastTeamId, ok: state.alive, order });
      if (!state.alive) return { ok: false, reason: 'no-session' };
      generation += 1;
      return { ok: true, writeGeneration: generation };
    }),
    onRequestFlush: vi.fn((cb: () => void) => {
      state.flushRequest = cb;
      return () => {
        state.flushRequest = null;
      };
    }),
    notifyFlushDone: vi.fn(),
  };
  (window as unknown as { cadence: typeof cadence }).cadence = cadence;
  return { cadence, state, saves };
}

async function renderSignedIn(prepare?: (bridge: ReturnType<typeof installBridge>) => void) {
  const bridge = installBridge();
  prepare?.(bridge);
  render(
    <AccountProvider>
      <Shell />
    </AccountProvider>,
  );
  await waitFor(() => expect(appApi?.ready).toBe(true));
  return bridge;
}

/** A write the session accepted, carrying `value`, made before `accountLogout`. */
function savedBeforeLogout(saves: SaveCall[], logoutOrder: number, value: string): boolean {
  return saves.some((s) => s.ok && s.lastTeamId === value && s.order < logoutOrder);
}

function logoutOrderOf(cadence: { accountLogout: { mock: { invocationCallOrder: number[] } } }): number {
  return cadence.accountLogout.mock.invocationCallOrder.length > 0 ? logoutOrderSeen : Number.POSITIVE_INFINITY;
}
let logoutOrderSeen = Number.POSITIVE_INFINITY;

function inertBodyChildren(): Element[] {
  return Array.from(document.body.children).filter((el) => el.hasAttribute('inert'));
}

function signingOutStatus(): Element | null {
  return document.body.querySelector('[role="status"]');
}

beforeEach(() => {
  order = 0;
  logoutOrderSeen = Number.POSITIVE_INFINITY;
  appApi = null;
  accountApi = null;
});

afterEach(() => {
  cleanup();
  delete (window as unknown as { cadence?: unknown }).cadence;
  vi.restoreAllMocks();
});

function trackLogoutOrder(cadence: ReturnType<typeof installBridge>['cadence'], gate?: Promise<void>) {
  cadence.accountLogout.mockImplementation(async () => {
    order += 1;
    logoutOrderSeen = order;
    if (gate) await gate;
    return { ok: true };
  });
}

describe('sign-out writes every edit before the session ends', () => {
  it('an edit made while the sign-out write is in flight is saved before accountLogout (repro B)', async () => {
    const { cadence, state, saves } = await renderSignedIn();
    cadence.accountLogout.mockImplementation(async () => {
      order += 1;
      logoutOrderSeen = order;
      state.alive = false;
      return { ok: true };
    });
    let release!: () => void;
    state.hold = new Promise<void>((r) => {
      release = r;
    });
    const callsBefore = cadence.saveData.mock.calls.length;
    let run!: Promise<boolean>;
    await act(async () => {
      run = accountApi!.logout();
    });
    await waitFor(() => expect(cadence.saveData.mock.calls.length).toBeGreaterThan(callsBefore));
    await act(async () => {
      appApi!.update((d) => ({ ...d, lastTeamId: 'typed-during-flush' }), 'typing');
    });
    state.hold = null;
    release();
    await act(async () => {
      expect(await run).toBe(true);
    });
    expect(savedBeforeLogout(saves, logoutOrderOf(cadence), 'typed-during-flush')).toBe(true);
  });

  it('an editor draft pending at sign-out and one produced while a pass writes are both saved before accountLogout', async () => {
    const { cadence, state, saves } = await renderSignedIn();
    cadence.accountLogout.mockImplementation(async () => {
      order += 1;
      logoutOrderSeen = order;
      state.alive = false;
      return { ok: true };
    });
    // An editor that hands its draft to the workspace only from the before-flush hook.
    let draft: string | null = 'draft-at-start';
    const off = registerBeforeFlushHook(() => {
      if (draft === null) return;
      const value = draft;
      draft = null;
      appApi!.update((d) => ({ ...d, lastTeamId: value }), 'typing');
    }, 'editor');
    try {
      let release!: () => void;
      state.hold = new Promise<void>((r) => {
        release = r;
      });
      const callsBefore = cadence.saveData.mock.calls.length;
      let run!: Promise<boolean>;
      await act(async () => {
        run = accountApi!.logout();
      });
      await waitFor(() => expect(cadence.saveData.mock.calls.length).toBeGreaterThan(callsBefore));
      // Typed while the write is in flight; still only in the editor.
      draft = 'draft-during-write';
      state.hold = null;
      release();
      await act(async () => {
        expect(await run).toBe(true);
      });
      const logoutAt = logoutOrderOf(cadence);
      expect(savedBeforeLogout(saves, logoutAt, 'draft-at-start')).toBe(true);
      expect(savedBeforeLogout(saves, logoutAt, 'draft-during-write')).toBe(true);
    } finally {
      off();
    }
  });

  it('after a successful sign-out the unmount writes nothing and logs no background flush failure (repro A)', async () => {
    const { cadence, state, saves } = await renderSignedIn();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    cadence.accountLogout.mockImplementation(async () => {
      order += 1;
      logoutOrderSeen = order;
      state.alive = false;
      return { ok: true };
    });
    await act(async () => {
      appApi!.update((d) => ({ ...d, lastTeamId: 'typed' }), 'typing');
    });
    await act(async () => {
      expect(await accountApi!.logout()).toBe(true);
    });
    // Let the unmount's flush (if any) run to the end.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(savedBeforeLogout(saves, logoutOrderOf(cadence), 'typed')).toBe(true);
    expect(saves.filter((s) => s.order > logoutOrderSeen)).toEqual([]);
    expect(errors.mock.calls.filter((c) => String(c[0]).includes('background flush failed'))).toEqual([]);
  });

  it('while sealed (accountLogout running) update and replaceAll are refused, change nothing and show no banner', async () => {
    const { cadence, state } = await renderSignedIn();
    let releaseLogout!: () => void;
    const gate = new Promise<void>((r) => {
      releaseLogout = r;
    });
    trackLogoutOrder(cadence, gate);
    let run!: Promise<boolean>;
    await act(async () => {
      run = accountApi!.logout();
    });
    await waitFor(() => expect(cadence.accountLogout).toHaveBeenCalled());
    const before = appApi!.data;
    let updated: boolean | undefined;
    let replaced: boolean | undefined;
    await act(async () => {
      updated = appApi!.update((d) => ({ ...d, lastTeamId: 'after-seal' }), 'typing');
      replaced = appApi!.replaceAll({ ...before, lastTeamId: 'remote' });
    });
    expect(updated).toBe(false);
    expect(replaced).toBe(false);
    expect(appApi!.data.lastTeamId).toBe(before.lastTeamId);
    expect(appApi!.lastSaveError).toBeNull();
    state.alive = false;
    releaseLogout();
    await act(async () => {
      expect(await run).toBe(true);
    });
  });

  it('input is blocked (inert + "Signing out…") from the first pass to the end, and gone after success', async () => {
    const { cadence, state } = await renderSignedIn();
    cadence.accountLogout.mockImplementation(async () => {
      state.alive = false;
      return { ok: true };
    });
    let release!: () => void;
    state.hold = new Promise<void>((r) => {
      release = r;
    });
    const callsBefore = cadence.saveData.mock.calls.length;
    let run!: Promise<boolean>;
    await act(async () => {
      run = accountApi!.logout();
    });
    await waitFor(() => expect(cadence.saveData.mock.calls.length).toBeGreaterThan(callsBefore));
    expect(inertBodyChildren().length).toBeGreaterThan(0);
    expect(inertBodyChildren().some((el) => el.contains(document.querySelector('[data-testid="workspace"]')))).toBe(true);
    expect(signingOutStatus()?.textContent).toBe('Signing out…');
    expect(signingOutStatus()?.closest('[inert]')).toBeNull();
    state.hold = null;
    release();
    await act(async () => {
      expect(await run).toBe(true);
    });
    expect(document.querySelector('[data-testid="signed-out"]')).not.toBeNull();
    expect(inertBodyChildren()).toEqual([]);
    expect(signingOutStatus()).toBeNull();
  });
});

describe('a sign-out that does not happen leaves the workspace editable and saving', () => {
  it('a workspace that keeps changing: logout rejects, accountLogout not called, input unblocked, edits save', async () => {
    const { cadence, saves } = await renderSignedIn();
    // An editor that emits a new draft on every drain never lets the workspace become stable.
    let n = 0;
    const off = registerBeforeFlushHook(() => {
      n += 1;
      appApi!.update((d) => ({ ...d, lastTeamId: `draft-${n}` }), 'typing');
    }, 'editor');
    try {
      await act(async () => {
        await expect(accountApi!.logout()).rejects.toThrow();
      });
    } finally {
      off();
    }
    expect(cadence.accountLogout).not.toHaveBeenCalled();
    expect(inertBodyChildren()).toEqual([]);
    expect(signingOutStatus()).toBeNull();
    let updated: boolean | undefined;
    await act(async () => {
      updated = appApi!.update((d) => ({ ...d, lastTeamId: 'after-failed-seal' }), 'structural');
    });
    expect(updated).toBe(true);
    await act(async () => {
      await appApi!.flushPendingSave();
    });
    expect(saves.some((s) => s.ok && s.lastTeamId === 'after-failed-seal')).toBe(true);
  });

  it('a failing write: logout rejects, accountLogout not called, guards told, input unblocked, edits save later', async () => {
    const { cadence, state, saves } = await renderSignedIn();
    const aborted = vi.fn();
    const offAborted = registerSignOutAbortedListener(aborted);
    try {
      await act(async () => {
        appApi!.update((d) => ({ ...d, lastTeamId: 'typed' }), 'typing');
      });
      state.saveResult = { ok: false, reason: 'io', error: 'disk full' };
      await act(async () => {
        await expect(accountApi!.logout()).rejects.toThrow();
      });
      expect(cadence.accountLogout).not.toHaveBeenCalled();
      expect(aborted).toHaveBeenCalledTimes(1);
      expect(inertBodyChildren()).toEqual([]);
      state.saveResult = null;
      let updated: boolean | undefined;
      await act(async () => {
        updated = appApi!.update((d) => ({ ...d, lastTeamId: 'after-failed-write' }), 'structural');
      });
      expect(updated).toBe(true);
      await act(async () => {
        await appApi!.flushPendingSave();
      });
      expect(saves.some((s) => s.ok && s.lastTeamId === 'after-failed-write')).toBe(true);
    } finally {
      offAborted();
    }
  });

  it('accountLogout rejects: unsealed, input unblocked, guards told (File mode hold released), edits save', async () => {
    const { cadence, saves } = await renderSignedIn();
    const aborted = vi.fn();
    const offAborted = registerSignOutAbortedListener(aborted);
    try {
      cadence.accountLogout.mockRejectedValueOnce(new Error('ipc down'));
      await act(async () => {
        await expect(accountApi!.logout()).rejects.toThrow('ipc down');
      });
      expect(aborted).toHaveBeenCalledTimes(1);
      expect(inertBodyChildren()).toEqual([]);
      expect(signingOutStatus()).toBeNull();
      let updated: boolean | undefined;
      let replaced: boolean | undefined;
      await act(async () => {
        updated = appApi!.update((d) => ({ ...d, lastTeamId: 'after-failed-logout' }), 'structural');
      });
      expect(updated).toBe(true);
      await act(async () => {
        await appApi!.flushPendingSave();
      });
      expect(saves.some((s) => s.ok && s.lastTeamId === 'after-failed-logout')).toBe(true);
      await act(async () => {
        const d = appApi!.data;
        replaced = appApi!.replaceAll(d.profile ? { ...d, profile: { ...d.profile, displayName: 'Pulled' } } : d);
      });
      expect(replaced).toBe(true);
      expect(appApi!.data.profile?.displayName).toBe('Pulled');
    } finally {
      offAborted();
    }
  });
});

describe('other flush triggers during a sign-out', () => {
  it('a quit during the seal still writes what is there', async () => {
    const { cadence, state, saves } = await renderSignedIn();
    let release!: () => void;
    state.hold = new Promise<void>((r) => {
      release = r;
    });
    let releaseLogout!: () => void;
    trackLogoutOrder(cadence, new Promise<void>((r) => {
      releaseLogout = r;
    }));
    const callsBefore = cadence.saveData.mock.calls.length;
    let run!: Promise<boolean>;
    await act(async () => {
      run = accountApi!.logout();
    });
    await waitFor(() => expect(cadence.saveData.mock.calls.length).toBeGreaterThan(callsBefore));
    await act(async () => {
      appApi!.update((d) => ({ ...d, lastTeamId: 'typed-before-quit' }), 'typing');
    });
    await act(async () => {
      state.flushRequest?.();
    });
    state.hold = null;
    release();
    await waitFor(() => expect(cadence.notifyFlushDone).toHaveBeenCalled());
    expect(saves.some((s) => s.ok && s.lastTeamId === 'typed-before-quit')).toBe(true);
    state.alive = false;
    releaseLogout();
    await act(async () => {
      expect(await run).toBe(true);
    });
  });

  it('blur and visibility flushes while sealed write nothing and log no failure', async () => {
    const { cadence, state, saves } = await renderSignedIn();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    let releaseLogout!: () => void;
    trackLogoutOrder(cadence, new Promise<void>((r) => {
      releaseLogout = r;
    }));
    let run!: Promise<boolean>;
    await act(async () => {
      run = accountApi!.logout();
    });
    await waitFor(() => expect(cadence.accountLogout).toHaveBeenCalled());
    const savesAtSeal = saves.length;
    await act(async () => {
      window.dispatchEvent(new Event('blur'));
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
      await new Promise((r) => setTimeout(r, 20));
    });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    expect(saves.length).toBe(savesAtSeal);
    expect(errors.mock.calls.filter((c) => String(c[0]).includes('background flush failed'))).toEqual([]);
    state.alive = false;
    releaseLogout();
    await act(async () => {
      expect(await run).toBe(true);
    });
  });
});

/** Ends the account session at `accountLogout` and records when it was called. */
function endSessionAtLogout(bridge: ReturnType<typeof installBridge>) {
  bridge.cadence.accountLogout.mockImplementation(async () => {
    order += 1;
    logoutOrderSeen = order;
    bridge.state.alive = false;
    return { ok: true };
  });
}

async function expectUsableAfterFailedSignOut(bridge: ReturnType<typeof installBridge>, value: string) {
  expect(bridge.cadence.accountLogout).not.toHaveBeenCalled();
  expect(inertBodyChildren()).toEqual([]);
  expect(signingOutStatus()).toBeNull();
  let updated: boolean | undefined;
  await act(async () => {
    updated = appApi!.update((d) => ({ ...d, lastTeamId: value }), 'structural');
  });
  expect(updated).toBe(true);
  await act(async () => {
    await appApi!.flushPendingSave();
  });
  expect(bridge.saves.some((s) => s.ok && s.lastTeamId === value)).toBe(true);
}

describe('D1: a draft an editor could not hand over stops the sign-out', () => {
  it('a hook that reports an unsaved draft: rejected with a "note could not be saved" message, the draft kept, the app usable', async () => {
    const bridge = await renderSignedIn();
    let draft: string | null = 'locked-body';
    const off = registerBeforeFlushHook(() => (draft === null ? undefined : DRAFT_UNSAVED));
    let error: unknown;
    try {
      await act(async () => {
        error = await accountApi!.logout().catch((e: unknown) => e);
      });
    } finally {
      off();
    }
    expect(isSignOutSealError(error)).toBe(true);
    expect((error as Error).message).toMatch(/A note or a task could not be saved/);
    expect(draft).toBe('locked-body');
    draft = null;
    await expectUsableAfterFailedSignOut(bridge, 'after-unsaved-draft');
  });

  it('a hook that throws counts as an unsaved draft', async () => {
    const bridge = await renderSignedIn();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const off = registerBeforeFlushHook(() => {
      throw new Error('encrypt failed');
    });
    let error: unknown;
    try {
      await act(async () => {
        error = await accountApi!.logout().catch((e: unknown) => e);
      });
    } finally {
      off();
    }
    expect(isSignOutSealError(error)).toBe(true);
    await expectUsableAfterFailedSignOut(bridge, 'after-throwing-hook');
  });

  it('a hook that cannot hand over at first but succeeds on a later pass: signed out, the draft on disk first', async () => {
    const bridge = await renderSignedIn();
    endSessionAtLogout(bridge);
    let calls = 0;
    let draft: string | null = 'late-locked-body';
    const off = registerBeforeFlushHook(() => {
      calls += 1;
      if (draft === null) return undefined;
      if (calls < 3) return DRAFT_UNSAVED;
      const value = draft;
      draft = null;
      appApi!.update((d) => ({ ...d, lastTeamId: value }), 'typing');
      return undefined;
    });
    try {
      await act(async () => {
        expect(await accountApi!.logout()).toBe(true);
      });
    } finally {
      off();
    }
    expect(savedBeforeLogout(bridge.saves, logoutOrderSeen, 'late-locked-body')).toBe(true);
  });
});

describe('D2: the seal waits for user operations in flight', () => {
  it('an operation running at the click that writes when it finishes: its result is on disk before accountLogout', async () => {
    const bridge = await renderSignedIn();
    endSessionAtLogout(bridge);
    let finish!: () => void;
    const end = beginUserOperation();
    const op = new Promise<void>((r) => {
      finish = r;
    }).then(() => {
      appApi!.update((d) => ({ ...d, lastTeamId: 'image-inserted' }), 'typing');
      end();
    });
    let run!: Promise<boolean>;
    await act(async () => {
      run = accountApi!.logout();
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(bridge.cadence.accountLogout).not.toHaveBeenCalled();
    finish();
    await act(async () => {
      await op;
      expect(await run).toBe(true);
    });
    expect(savedBeforeLogout(bridge.saves, logoutOrderSeen, 'image-inserted')).toBe(true);
  });

  it('an operation whose result goes through an editor debounce: drained after the wait, on disk before accountLogout', async () => {
    const bridge = await renderSignedIn();
    endSessionAtLogout(bridge);
    // An editor that only hands its buffer over from the before-flush hook (its debounce has not fired).
    let editorBuffer: string | null = null;
    const off = registerBeforeFlushHook(() => {
      if (editorBuffer === null) return;
      const value = editorBuffer;
      editorBuffer = null;
      appApi!.update((d) => ({ ...d, lastTeamId: value }), 'typing');
    }, 'editor');
    let finish!: () => void;
    const end = beginUserOperation();
    void new Promise<void>((r) => {
      finish = r;
    }).then(() => {
      editorBuffer = 'image-in-editor';
      end();
    });
    try {
      let run!: Promise<boolean>;
      await act(async () => {
        run = accountApi!.logout();
        await new Promise((r) => setTimeout(r, 20));
      });
      finish();
      await act(async () => {
        expect(await run).toBe(true);
      });
    } finally {
      off();
    }
    expect(savedBeforeLogout(bridge.saves, logoutOrderSeen, 'image-in-editor')).toBe(true);
  });

  it('an operation that starts while the editors are drained (after the wait) is waited for too', async () => {
    const bridge = await renderSignedIn();
    endSessionAtLogout(bridge);
    let drains = 0;
    let finish: (() => void) | null = null;
    const off = registerBeforeFlushHook(() => {
      drains += 1;
      if (drains !== 2) return;
      // The seal's own drain (after its wait) starts an operation that writes when it finishes.
      const end = beginUserOperation();
      void new Promise<void>((r) => {
        finish = r;
      }).then(() => {
        appApi!.update((d) => ({ ...d, lastTeamId: 'started-during-drain' }), 'typing');
        end();
      });
    });
    try {
      let run!: Promise<boolean>;
      await act(async () => {
        run = accountApi!.logout();
        await new Promise((r) => setTimeout(r, 20));
      });
      expect(bridge.cadence.accountLogout).not.toHaveBeenCalled();
      (finish as (() => void) | null)?.();
      await act(async () => {
        expect(await run).toBe(true);
      });
    } finally {
      off();
    }
    expect(savedBeforeLogout(bridge.saves, logoutOrderSeen, 'started-during-drain')).toBe(true);
  });

  it('an operation that never finishes: rejected at the time limit, the app usable', async () => {
    const bridge = await renderSignedIn();
    const end = beginUserOperation();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let error: unknown;
    try {
      let settled!: Promise<unknown>;
      await act(async () => {
        // Handled from the start: it rejects while the timers advance.
        settled = accountApi!.logout().catch((e: unknown) => e);
        await vi.advanceTimersByTimeAsync(14_000);
      });
      expect(inertBodyChildren().length).toBeGreaterThan(0);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_100);
        error = await settled;
      });
    } finally {
      vi.useRealTimers();
      end();
    }
    expect(isSignOutSealError(error)).toBe(true);
    expect((error as Error).message).toMatch(/took too long/);
    await expectUsableAfterFailedSignOut(bridge, 'after-op-timeout');
  });
});

describe('D3: the seal has an overall time limit', () => {
  it('a write that never answers: rejected after 15 s, not inert, edits accepted; the late write is handled as a normal save', async () => {
    const bridge = await renderSignedIn();
    let release!: () => void;
    bridge.state.hold = new Promise<void>((r) => {
      release = r;
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let error: unknown;
    try {
      await act(async () => {
        appApi!.update((d) => ({ ...d, lastTeamId: 'typed-before-hang' }), 'typing');
        // Handled from the start: it rejects while the timers advance.
        const settled = accountApi!.logout().catch((e: unknown) => e);
        await vi.advanceTimersByTimeAsync(15_001);
        error = await settled;
      });
    } finally {
      vi.useRealTimers();
    }
    expect(isSignOutSealError(error)).toBe(true);
    expect(bridge.cadence.accountLogout).not.toHaveBeenCalled();
    expect(inertBodyChildren()).toEqual([]);
    expect(signingOutStatus()).toBeNull();
    let updated: boolean | undefined;
    await act(async () => {
      updated = appApi!.update((d) => ({ ...d, lastTeamId: 'typed-after-timeout' }), 'structural');
    });
    expect(updated).toBe(true);
    // The hung write answers late: it lands like any save, and the next flush writes the newer edit.
    bridge.state.hold = null;
    release();
    await act(async () => {
      await appApi!.flushPendingSave();
    });
    expect(bridge.saves.some((s) => s.ok && s.lastTeamId === 'typed-before-hang')).toBe(true);
    expect(bridge.saves.some((s) => s.ok && s.lastTeamId === 'typed-after-timeout')).toBe(true);
    expect(appApi!.lastSaveError).toBeNull();
    // The expired seal's passes went on once the write answered; they must never seal the workspace.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    let later: boolean | undefined;
    await act(async () => {
      later = appApi!.update((d) => ({ ...d, lastTeamId: 'typed-later' }), 'structural');
    });
    expect(later).toBe(true);
  });
});

describe('D3: a seal that expires while it waits on the queue drain', () => {
  it('the limit passes during the queue drain, then the hung write lands: never sealed, edits accepted and saved (review D3b)', async () => {
    const bridge = await renderSignedIn();
    let release!: () => void;
    const hang = new Promise<void>((r) => {
      release = r;
    });
    // Hook calls since the click: 1 = the pass's flushNow, 2 = the seal's own editor drain. At the drain
    // a write is started and hangs, so the seal then waits on the queue drain when the limit passes.
    let calls = 0;
    const off = registerBeforeFlushHook(async () => {
      calls += 1;
      if (calls !== 2) return;
      bridge.state.hold = hang;
      const before = bridge.cadence.saveData.mock.calls.length;
      void appApi!.flushPendingSave().catch(() => undefined);
      for (let i = 0; i < 100 && bridge.cadence.saveData.mock.calls.length === before; i += 1) await Promise.resolve();
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let error: unknown;
    try {
      await act(async () => {
        // Handled from the start: it rejects while the timers advance.
        const settled = accountApi!.logout().catch((e: unknown) => e);
        await vi.advanceTimersByTimeAsync(15_001);
        error = await settled;
      });
    } finally {
      vi.useRealTimers();
      off();
    }
    expect(calls).toBeGreaterThanOrEqual(2);
    expect(isSignOutSealError(error)).toBe(true);
    expect((error as Error).message).toMatch(/took too long/);
    expect(bridge.cadence.accountLogout).not.toHaveBeenCalled();
    // The hung write lands; the expired pass resumes and reaches its check with nothing left to write.
    bridge.state.hold = null;
    release();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    let updated: boolean | undefined;
    await act(async () => {
      updated = appApi!.update((d) => ({ ...d, lastTeamId: 'typed-after-late-write' }), 'structural');
    });
    expect(updated).toBe(true);
    await act(async () => {
      await appApi!.flushPendingSave();
    });
    expect(bridge.saves.some((s) => s.ok && s.lastTeamId === 'typed-after-late-write')).toBe(true);
    expect(appApi!.lastSaveError).toBeNull();
  });
});

describe('the seal check itself (review F1)', () => {
  it('a write the store skipped without an error (import in progress) is not "saved": no sign-out on it (M3)', async () => {
    const bridge = await renderSignedIn();
    await act(async () => {
      appApi!.update((d) => ({ ...d, lastTeamId: 'not-on-disk' }), 'typing');
    });
    bridge.state.saveResult = { ok: false, reason: 'import-in-progress' };
    let error: unknown;
    await act(async () => {
      error = await accountApi!.logout().catch((e: unknown) => e);
    });
    expect(error).toBeInstanceOf(Error);
    bridge.state.saveResult = null;
    await expectUsableAfterFailedSignOut(bridge, 'after-skipped-write');
  });

  it('persistence blocked during the second editor drain: rejected, not sealed (M22)', async () => {
    const bridge = await renderSignedIn();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let drains = 0;
    const off = registerBeforeFlushHook(() => {
      drains += 1;
      if (drains === 2) bridge.state.saveError?.({ reason: 'write-conflict', error: 'other device' });
    });
    let error: unknown;
    try {
      await act(async () => {
        error = await accountApi!.logout().catch((e: unknown) => e);
      });
    } finally {
      off();
    }
    expect(isPersistBlockedError(error)).toBe(true);
    expect(bridge.cadence.accountLogout).not.toHaveBeenCalled();
    expect(inertBodyChildren()).toEqual([]);
  });

  it('the signed-in shell is gone when logout() resolves (M10)', async () => {
    const bridge = await renderSignedIn();
    endSessionAtLogout(bridge);
    let shellGoneAtResolve: boolean | undefined;
    await act(async () => {
      expect(await accountApi!.logout()).toBe(true);
      shellGoneAtResolve =
        document.querySelector('[data-testid="workspace"]') === null &&
        document.querySelector('[data-testid="signed-out"]') !== null;
    });
    expect(shellGoneAtResolve).toBe(true);
  });

  it('while sealed, reload and import change nothing and reach no store (M14, M15)', async () => {
    const bridge = await renderSignedIn();
    let releaseLogout!: () => void;
    trackLogoutOrder(
      bridge.cadence,
      new Promise<void>((r) => {
        releaseLogout = r;
      }),
    );
    let run!: Promise<boolean>;
    await act(async () => {
      run = accountApi!.logout();
    });
    await waitFor(() => expect(bridge.cadence.accountLogout).toHaveBeenCalled());
    const loadsAtSeal = bridge.cadence.loadDataResult.mock.calls.length;
    const before = appApi!.getLatestSnapshot();
    let imported: { ok: boolean } | undefined;
    await act(async () => {
      await appApi!.reload();
      imported = await appApi!.importWorkspace({ ...before, lastTeamId: 'imported' });
    });
    expect(bridge.cadence.loadDataResult.mock.calls.length).toBe(loadsAtSeal);
    expect(bridge.cadence.importWorkspace).not.toHaveBeenCalled();
    expect(imported?.ok).toBe(false);
    expect(appApi!.getLatestSnapshot()).toBe(before);
    bridge.state.alive = false;
    releaseLogout();
    await act(async () => {
      expect(await run).toBe(true);
    });
  });
});

describe('a load error at sign-out', () => {
  it('a blocking load error (unreadable file): the sign-out writes nothing, so no scaffold reaches the disk', async () => {
    const bridge = await renderSignedIn((b) => {
      b.state.loadResult = { ok: false, reason: 'parse', error: 'bad json' };
    });
    endSessionAtLogout(bridge);
    const savesBefore = bridge.saves.length;
    await act(async () => {
      expect(await accountApi!.logout()).toBe(true);
    });
    expect(bridge.saves.length).toBe(savesBefore);
  });

  it('a non-blocking load error: the sign-out writes the latest in-memory workspace (with the edit), before accountLogout', async () => {
    const bridge = await renderSignedIn((b) => {
      b.state.loadResult = { ok: false, reason: 'load-failed', error: 'no file yet' };
    });
    endSessionAtLogout(bridge);
    await act(async () => {
      appApi!.update((d) => ({ ...d, lastTeamId: 'typed-after-load-error' }), 'typing');
    });
    await act(async () => {
      expect(await accountApi!.logout()).toBe(true);
    });
    expect(savedBeforeLogout(bridge.saves, logoutOrderSeen, 'typed-after-load-error')).toBe(true);
  });
});
