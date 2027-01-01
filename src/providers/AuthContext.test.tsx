import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerFlushPendingSave, unregisterFlushPendingSave } from '../lib/pendingSaveFlush';
import { AuthGate, AuthProvider, useSession } from './AuthContext';

type VerifyReply = { ok: boolean; lockedOut?: boolean; retryAfterMs?: number; error?: string };

function installBridge(verify: (pin: string) => VerifyReply, reset?: () => { ok: boolean; error?: string }) {
  let pinOn = true;
  (window as unknown as { cadence: unknown }).cadence = {
    authStatus: async () => ({ enabled: pinOn }),
    authVerify: async ({ pin }: { pin: string }) => verify(pin),
    authResetWithAccountPassword: async () => {
      const r = reset ? reset() : { ok: true };
      if (r.ok) pinOn = false;
      return r;
    },
    userDataPath: async () => '/tmp',
    getAppVersion: async () => '0.0.0',
  };
}

async function renderLocked() {
  render(
    <AuthProvider>
      <AuthGate>
        <div>workspace</div>
      </AuthGate>
    </AuthProvider>,
  );
  return screen.findByPlaceholderText('PIN');
}

async function openRecoveryForm(input: HTMLElement) {
  await typePinAndSubmit(input, '0000');
  await screen.findByText(/2 more attempts/);
  await typePinAndSubmit(input, '0000');
  await screen.findByText(/1 more attempt before/);
  await typePinAndSubmit(input, '0000');
  return screen.findByPlaceholderText('Account password');
}

async function typePinAndSubmit(input: HTMLElement, pin: string) {
  fireEvent.change(input, { target: { value: pin } });
  fireEvent.click(screen.getByRole('button', { name: /unlock/i }));
}

beforeEach(() => vi.restoreAllMocks());
afterEach(() => {
  cleanup();
  delete (window as unknown as { cadence?: unknown }).cadence;
});

describe('AuthGate', () => {
  it('says in one quiet line that an assistant is waiting, and nothing of its question', async () => {
    installBridge((pin) => ({ ok: pin === '1234' }));
    let tell: (waiting: boolean) => void = () => {};
    const bridge = (window as unknown as { cadence: Record<string, unknown> }).cadence;
    bridge.agentAccess = {
      waiting: async () => ({ waiting: false }),
      onWaiting: (cb: (waiting: boolean) => void) => ((tell = cb), () => (tell = () => {})),
    };
    const input = await renderLocked();
    const line = 'An assistant is waiting. It can go on once you unlock Cadence.';
    expect(screen.queryByText(line)).toBeNull();
    act(() => tell(true));
    expect(screen.getByRole('status').textContent).toBe(line);
    expect(document.activeElement).toBe(input);
    await typePinAndSubmit(input, '1234');
    await screen.findByText('workspace');
    expect(screen.queryByText(line)).toBeNull();
  });

  it('shows the lockout message instead of "Incorrect PIN" while locked out', async () => {
    installBridge(() => ({ ok: false, lockedOut: true, retryAfterMs: 60_000, error: 'Too many attempts. Try again in about 1 minute.' }));
    const input = await renderLocked();
    await typePinAndSubmit(input, '1234');
    expect(await screen.findByText(/Too many attempts/)).toBeTruthy();
    expect(screen.queryByText(/Incorrect PIN/)).toBeNull();
  });

  it('does not count a locked-out try toward opening the reset form', async () => {
    installBridge(() => ({ ok: false, lockedOut: true, error: 'Too many attempts. Try again in 30 seconds.' }));
    const input = await renderLocked();
    for (let i = 0; i < 4; i += 1) {
      await typePinAndSubmit(input, '1234');
      await screen.findByText(/Too many attempts/);
    }
    expect(screen.queryByPlaceholderText('PIN')).not.toBeNull();
  });

  it('still counts down wrong PINs and opens the reset form on the third', async () => {
    installBridge(() => ({ ok: false }));
    const input = await renderLocked();
    await typePinAndSubmit(input, '0000');
    expect(await screen.findByText(/2 more attempts/)).toBeTruthy();
    await typePinAndSubmit(input, '0000');
    expect(await screen.findByText(/1 more attempt before/)).toBeTruthy();
    await typePinAndSubmit(input, '0000');
    await waitFor(() => expect(screen.queryByPlaceholderText('PIN')).toBeNull());
  });

  it('opens the workspace on the right PIN', async () => {
    installBridge((pin) => ({ ok: pin === '1234' }));
    const input = await renderLocked();
    await typePinAndSubmit(input, '1234');
    expect(await screen.findByText('workspace')).toBeTruthy();
  });

  it('lets the user straight in once the PIN was removed with the account password', async () => {
    installBridge(() => ({ ok: false }), () => ({ ok: true }));
    const input = await renderLocked();
    const pwd = await openRecoveryForm(input);
    fireEvent.change(pwd, { target: { value: 'right-password-1' } });
    fireEvent.click(screen.getByRole('button', { name: /remove pin/i }));

    expect(await screen.findByText('workspace')).toBeTruthy();
    expect(screen.queryByPlaceholderText('PIN')).toBeNull();
  });

  it('stays on the recovery form, with the reason, when the account password is wrong', async () => {
    installBridge(() => ({ ok: false }), () => ({ ok: false, error: 'Incorrect account password.' }));
    const input = await renderLocked();
    const pwd = await openRecoveryForm(input);
    fireEvent.change(pwd, { target: { value: 'nope' } });
    fireEvent.click(screen.getByRole('button', { name: /remove pin/i }));

    expect(await screen.findByText('Incorrect account password.')).toBeTruthy();
    expect(screen.queryByText('workspace')).toBeNull();
  });

  it('opens the reset form once, on the third wrong PIN, and then lets the user keep trying', async () => {
    installBridge(() => ({ ok: false }));
    const input = await renderLocked();
    await openRecoveryForm(input);
    fireEvent.click(screen.getByRole('button', { name: /back to pin entry/i }));

    const again = await screen.findByPlaceholderText('PIN');
    await typePinAndSubmit(again, '0000');

    expect(await screen.findByText(/Incorrect PIN/)).toBeTruthy();
    expect(screen.queryByPlaceholderText('Account password')).toBeNull();
    expect(screen.queryByPlaceholderText('PIN')).not.toBeNull();
    expect(screen.queryByRole('button', { name: /forgot pin/i })).not.toBeNull();
  });

  it('reaches the lockout message after more tries, without being sent to the reset form again', async () => {
    let calls = 0;
    installBridge(() => {
      calls += 1;
      return calls > 6 ? { ok: false, lockedOut: true, error: 'Too many attempts. Try again in 30 seconds.' } : { ok: false };
    });
    const input = await renderLocked();
    await openRecoveryForm(input);
    fireEvent.click(screen.getByRole('button', { name: /back to pin entry/i }));
    let field = await screen.findByPlaceholderText('PIN');
    for (let i = 0; i < 3; i += 1) {
      await typePinAndSubmit(field, '0000');
      await screen.findByText(/Incorrect PIN/);
      field = screen.getByPlaceholderText('PIN');
    }
    await typePinAndSubmit(field, '0000');
    expect(await screen.findByText(/Too many attempts/)).toBeTruthy();
  });
});

describe('a PIN file that cannot be trusted', () => {
  function withStatus(authStatus: () => Promise<unknown>) {
    installBridge((pin) => ({ ok: pin === '1234' }));
    (window as unknown as { cadence: { authStatus: unknown } }).cadence.authStatus = authStatus;
    render(
      <AuthProvider>
        <AuthGate>
          <div>workspace</div>
        </AuthGate>
      </AuthProvider>,
    );
  }

  it('goes straight to the account password when the PIN cannot be read, with recovery codes as the other way in', async () => {
    withStatus(async () => ({ enabled: true, needsAccountPassword: true }));
    expect(await screen.findByPlaceholderText('Account password')).toBeTruthy();
    expect(screen.getByText(/can't be read/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /back to pin entry/i })).toBeNull();
  });

  it('opens account recovery only once the latest edits are on disk', async () => {
    let failing = true;
    registerFlushPendingSave(async () => {
      if (failing) throw new Error('disk full');
    });
    window.location.hash = '';
    withStatus(async () => ({ enabled: true, needsAccountPassword: true }));
    const go = await screen.findByRole('button', { name: /recovery codes/i });
    fireEvent.click(go);
    expect(await screen.findByText(/could not be saved yet/)).toBeTruthy();
    expect(window.location.hash).toBe('');
    failing = false;
    fireEvent.click(go);
    await waitFor(() => expect(window.location.hash).toBe('#/recover?from=lock'));
    window.location.hash = '';
    unregisterFlushPendingSave();
  });

  it('says that the PIN file was changed, and still takes the PIN', async () => {
    withStatus(async () => ({ enabled: true, pinFileChanged: true }));
    const input = await screen.findByPlaceholderText('PIN');
    expect(screen.getByText(/changed or removed outside this version/)).toBeTruthy();
    await typePinAndSubmit(input, '1234');
    expect(await screen.findByText('workspace')).toBeTruthy();
  });

  it('starts locked when the PIN status cannot be read at all', async () => {
    withStatus(async () => {
      throw new Error('no answer');
    });
    expect(await screen.findByPlaceholderText('PIN')).toBeTruthy();
    expect(screen.queryByText('workspace')).toBeNull();
  });
});

describe('lock report to main', () => {
  function LockButton() {
    const { lockSession } = useSession();
    return (
      <button type="button" onClick={lockSession}>
        Lock now
      </button>
    );
  }

  it('reports the boot lock and a later lockSession, and never reports an open session', async () => {
    const reportLocked = vi.fn();
    installBridge((pin) => ({ ok: pin === '1234' }));
    (window as unknown as { cadence: Record<string, unknown> }).cadence.reportLocked = reportLocked;
    render(
      <AuthProvider>
        <AuthGate>
          <LockButton />
        </AuthGate>
      </AuthProvider>,
    );
    const input = await screen.findByPlaceholderText('PIN');
    expect(reportLocked).toHaveBeenCalledTimes(1);

    await typePinAndSubmit(input, '1234');
    fireEvent.click(await screen.findByRole('button', { name: 'Lock now' }));
    await screen.findByPlaceholderText('PIN');
    expect(reportLocked).toHaveBeenCalledTimes(2);
    expect(reportLocked.mock.calls.every((args) => args.length === 0)).toBe(true);
  });

  it('says nothing when no PIN is set', async () => {
    const reportLocked = vi.fn();
    (window as unknown as { cadence: unknown }).cadence = {
      authStatus: async () => ({ enabled: false }),
      reportLocked,
    };
    render(
      <AuthProvider>
        <AuthGate>
          <div>workspace</div>
        </AuthGate>
      </AuthProvider>,
    );
    await screen.findByText('workspace');
    expect(reportLocked).not.toHaveBeenCalled();
  });
});
