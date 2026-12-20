/**
 * Sign-out failure edges (T028 D5): a failing input block still tells the guards the sign-out did not
 * happen, and a render error after the session ended still clears the account's caches.
 */

import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const spies = vi.hoisted(() => ({
  blockThrows: false,
  releaseThrows: false,
  clearAttachmentUser: vi.fn(),
  clearRecovery: vi.fn(),
}));

vi.mock('../lib/signOutInputBlock', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/signOutInputBlock')>();
  return {
    ...actual,
    blockInputForSignOut: () => {
      if (spies.blockThrows) throw new Error('DOM refused');
      actual.blockInputForSignOut();
    },
    releaseInputBlockForSignOut: () => {
      actual.releaseInputBlockForSignOut();
      if (spies.releaseThrows) throw new Error('release failed');
    },
  };
});

vi.mock('../lib/richTextAttachmentUser', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/richTextAttachmentUser')>();
  return { ...actual, clearRichTextAttachmentUserIdCache: spies.clearAttachmentUser };
});

vi.mock('../lib/pendingRecoveryEnvelope', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/pendingRecoveryEnvelope')>();
  return { ...actual, clearPendingRecoveryEnvelope: spies.clearRecovery };
});

import { AccountProvider, registerSignOutAbortedListener, useAccount } from './AccountContext';

let api: ReturnType<typeof useAccount> | null = null;
let throwWhenSignedOut = false;

function Probe() {
  api = useAccount();
  if (!api.user && throwWhenSignedOut) throw new Error('render failed after sign-out');
  return <div data-testid="user">{api.user ? api.user.email : ''}</div>;
}

async function renderSignedIn() {
  const cadence = {
    accountSession: vi.fn(async () => ({ user: { id: 'u1', email: 'ok@cadence.app' } })),
    accountHasLegacyData: vi.fn(async () => ({ has: false })),
    accountLogout: vi.fn(async () => ({ ok: true })),
  };
  (window as unknown as { cadence: typeof cadence }).cadence = cadence;
  render(
    <AccountProvider>
      <Probe />
    </AccountProvider>,
  );
  await waitFor(() => expect(screen.getByTestId('user').textContent).toBe('ok@cadence.app'));
  return cadence;
}

afterEach(() => {
  cleanup();
  spies.blockThrows = false;
  spies.releaseThrows = false;
  throwWhenSignedOut = false;
  spies.clearAttachmentUser.mockClear();
  spies.clearRecovery.mockClear();
  vi.restoreAllMocks();
  delete (window as unknown as { cadence?: unknown }).cadence;
});

describe('sign-out failure edges', () => {
  it('the input block throws: the guards still hear that the sign-out did not happen, nothing is left inert', async () => {
    const cadence = await renderSignedIn();
    const aborted = vi.fn();
    const off = registerSignOutAbortedListener(aborted);
    spies.blockThrows = true;
    try {
      await act(async () => {
        await expect(api!.logout()).rejects.toThrow('DOM refused');
      });
    } finally {
      off();
    }
    expect(aborted).toHaveBeenCalledTimes(1);
    expect(cadence.accountLogout).not.toHaveBeenCalled();
    expect(Array.from(document.body.children).some((el) => el.hasAttribute('inert'))).toBe(false);
  });

  it('the sign-out fails and releasing the input throws too: the guards still hear that it did not happen (review D5c)', async () => {
    const cadence = await renderSignedIn();
    cadence.accountLogout.mockImplementation(async () => {
      throw new Error('main refused');
    });
    const aborted = vi.fn();
    const off = registerSignOutAbortedListener(aborted);
    spies.releaseThrows = true;
    try {
      await act(async () => {
        await expect(api!.logout()).rejects.toThrow();
      });
    } finally {
      off();
    }
    expect(cadence.accountLogout).toHaveBeenCalledTimes(1);
    expect(aborted).toHaveBeenCalledTimes(1);
  });

  it('the render after a successful sign-out throws: the caches are still cleared and input is released', async () => {
    const cadence = await renderSignedIn();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    throwWhenSignedOut = true;
    await act(async () => {
      await api!.logout().catch(() => undefined);
    });
    expect(cadence.accountLogout).toHaveBeenCalledTimes(1);
    expect(spies.clearAttachmentUser).toHaveBeenCalled();
    expect(spies.clearRecovery).toHaveBeenCalled();
    expect(Array.from(document.body.children).some((el) => el.hasAttribute('inert'))).toBe(false);
    expect(document.body.querySelector('[role="status"]')).toBeNull();
  });
});
