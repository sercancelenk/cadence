import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);

type GateState = { signedIn: boolean; pinEnabled: boolean; unlocked: boolean; contentAllowed: boolean };
type Gate = {
  boot: () => void;
  onAuthStatus: (enabled: boolean) => void;
  onPinVerified: () => void;
  onPinRemoved: () => void;
  onPinSet: () => void;
  reportLocked: () => void;
  onSignedOut: () => void;
  onSessionOrRendererReset: () => void;
  contentAllowed: () => boolean;
  currentUserId: () => string | null;
  getState: () => GateState;
  subscribe: (listener: (state: GateState) => void) => () => void;
};

const { createLockGate } = require('./lockGate.cjs') as {
  createLockGate: (deps: { readSessionUserId: () => string | null; readPinEnabled: () => boolean }) => Gate;
};

function makeGate(opts: { uid?: string | null; pin?: boolean | 'throw' } = {}) {
  const env = { uid: opts.uid === undefined ? 'user-1' : opts.uid, pin: opts.pin ?? false };
  const gate = createLockGate({
    readSessionUserId: () => env.uid,
    readPinEnabled: () => {
      if (env.pin === 'throw') throw new Error('EACCES');
      return env.pin;
    },
  });
  return { gate, env };
}

describe('lockGate', () => {
  it('allows nothing before boot', () => {
    const { gate } = makeGate();
    expect(gate.contentAllowed()).toBe(false);
  });

  it('boots open when no PIN is set and the user is signed in', () => {
    const { gate } = makeGate({ pin: false });
    gate.boot();
    expect(gate.getState()).toEqual({ signedIn: true, pinEnabled: false, unlocked: true, contentAllowed: true });
  });

  it('boots locked when a PIN is set', () => {
    const { gate } = makeGate({ pin: true });
    gate.boot();
    expect(gate.getState()).toMatchObject({ pinEnabled: true, unlocked: false, contentAllowed: false });
  });

  it('fails closed when the PIN status cannot be read', () => {
    const { gate } = makeGate({ pin: 'throw' });
    gate.boot();
    expect(gate.getState()).toMatchObject({ pinEnabled: true, unlocked: false, contentAllowed: false });
  });

  it('opens on a verified PIN and closes again on reportLocked', () => {
    const { gate } = makeGate({ pin: true });
    gate.boot();
    gate.onPinVerified();
    expect(gate.contentAllowed()).toBe(true);
    gate.reportLocked();
    expect(gate.contentAllowed()).toBe(false);
  });

  it('stays locked when verification fails (no event raises it)', () => {
    const { gate } = makeGate({ pin: true });
    gate.boot();
    gate.reportLocked();
    expect(gate.contentAllowed()).toBe(false);
  });

  it('opens when the PIN is removed (auth:clear / reset with account password)', () => {
    const { gate } = makeGate({ pin: true });
    gate.boot();
    gate.onPinRemoved();
    expect(gate.getState()).toMatchObject({ pinEnabled: false, unlocked: true, contentAllowed: true });
  });

  it('keeps the open state when a PIN is set from inside the app', () => {
    const { gate } = makeGate({ pin: false });
    gate.boot();
    gate.onPinSet();
    expect(gate.getState()).toMatchObject({ pinEnabled: true, unlocked: true });
  });

  it('auth:status with no PIN opens; with a PIN it never opens', () => {
    const { gate } = makeGate({ pin: true });
    gate.boot();
    gate.onAuthStatus(true);
    expect(gate.contentAllowed()).toBe(false);
    gate.onAuthStatus(false);
    expect(gate.contentAllowed()).toBe(true);
  });

  it('closes on logout and shows signed out from the session file', () => {
    const { gate, env } = makeGate({ pin: false });
    gate.boot();
    env.uid = null;
    gate.onSignedOut();
    expect(gate.getState()).toMatchObject({ signedIn: false, unlocked: false, contentAllowed: false });
  });

  it('signed out never allows content even if unlocked', () => {
    const { gate } = makeGate({ uid: null, pin: false });
    gate.boot();
    expect(gate.getState()).toMatchObject({ signedIn: false, unlocked: true, contentAllowed: false });
    expect(gate.contentAllowed()).toBe(false);
  });

  it('treats a session read error as signed out', () => {
    const gate = createLockGate({
      readSessionUserId: () => {
        throw new Error('EIO');
      },
      readPinEnabled: () => false,
    });
    gate.boot();
    expect(gate.contentAllowed()).toBe(false);
    expect(gate.currentUserId()).toBeNull();
  });

  it('a new session or renderer closes the gate only when a PIN is set', () => {
    const withPin = makeGate({ pin: true }).gate;
    withPin.boot();
    withPin.onPinVerified();
    withPin.onSessionOrRendererReset();
    expect(withPin.contentAllowed()).toBe(false);

    const noPin = makeGate({ pin: false }).gate;
    noPin.boot();
    noPin.onSessionOrRendererReset();
    expect(noPin.contentAllowed()).toBe(true);
  });

  it('notifies listeners on every change, survives a throwing listener, and unsubscribes', () => {
    const { gate } = makeGate({ pin: true });
    const bad = vi.fn(() => {
      throw new Error('boom');
    });
    const seen: boolean[] = [];
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    gate.subscribe(bad);
    const off = gate.subscribe((s) => seen.push(s.contentAllowed));
    gate.boot();
    gate.onPinVerified();
    off();
    gate.reportLocked();
    expect(seen).toEqual([false, true]);
    expect(bad).toHaveBeenCalledTimes(3);
    warn.mockRestore();
  });
});
