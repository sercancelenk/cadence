import { afterEach, describe, expect, it, vi } from 'vitest';
import { blockInputForSignOut, inputBlockedForSignOut, releaseInputBlockForSignOut } from './signOutInputBlock';
import {
  registerFlushPendingSave,
  registerWorkspaceSeal,
  sealWorkspaceForSignOut,
  unregisterFlushPendingSave,
  unsealWorkspace,
} from './pendingSaveFlush';

afterEach(() => {
  releaseInputBlockForSignOut();
  document.body.innerHTML = '';
});

describe('signOutInputBlock', () => {
  it('makes every body child inert at once, blurs the focus, shows a status outside them, and lifts only its own marks', () => {
    const root = document.createElement('div');
    const input = document.createElement('input');
    root.appendChild(input);
    const alreadyInert = document.createElement('div');
    alreadyInert.setAttribute('inert', '');
    document.body.append(root, alreadyInert);
    input.focus();
    expect(document.activeElement).toBe(input);

    blockInputForSignOut();
    expect(inputBlockedForSignOut()).toBe(true);
    expect(root.hasAttribute('inert')).toBe(true);
    expect(document.activeElement).not.toBe(input);
    const status = document.body.querySelector('[role="status"]');
    expect(status?.textContent).toBe('Signing out…');
    expect(status?.closest('[inert]')).toBeNull();

    releaseInputBlockForSignOut();
    expect(inputBlockedForSignOut()).toBe(false);
    expect(root.hasAttribute('inert')).toBe(false);
    expect(alreadyInert.hasAttribute('inert')).toBe(true);
    expect(document.body.querySelector('[role="status"]')).toBeNull();
  });
});

describe('sealWorkspaceForSignOut', () => {
  it('with no workspace mounted resolves after the registered flush', async () => {
    const flush = vi.fn(async () => {});
    registerFlushPendingSave(flush);
    try {
      await sealWorkspaceForSignOut();
      expect(flush).toHaveBeenCalledTimes(1);
    } finally {
      unregisterFlushPendingSave();
    }
  });

  it('runs the mounted seal and its unseal; an old registration cannot remove a newer one', async () => {
    const first = { seal: vi.fn(async () => {}), unseal: vi.fn() };
    const second = { seal: vi.fn(async () => {}), unseal: vi.fn() };
    const offFirst = registerWorkspaceSeal(first);
    const offSecond = registerWorkspaceSeal(second);
    offFirst();
    await sealWorkspaceForSignOut();
    unsealWorkspace();
    expect(second.seal).toHaveBeenCalledTimes(1);
    expect(second.unseal).toHaveBeenCalledTimes(1);
    expect(first.seal).not.toHaveBeenCalled();
    offSecond();
  });
});
