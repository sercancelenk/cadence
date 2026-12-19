import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const { createToggleRelay } = require('./relay.cjs') as {
  createToggleRelay: (deps: Record<string, unknown>) => {
    submit: (r: unknown) => Promise<{ ok: boolean; error?: string }>;
    setReady: (flag: boolean) => void;
    handleResult: (r: { requestId: string; ok: boolean; error?: string }) => boolean;
    failSent: () => void;
    failAll: (error: string) => void;
    pendingCount: () => number;
  };
};

const tick = { noteId: 'n1', taskIndex: 0, checked: true, baseRevision: 'r1' };
let send: ReturnType<typeof vi.fn>;
let account: string | null;
let relay: ReturnType<typeof createToggleRelay>;

beforeEach(() => {
  vi.useFakeTimers();
  send = vi.fn(() => true);
  account = 'u1';
  let n = 0;
  relay = createToggleRelay({ send, newId: () => `q${++n}`, currentAccount: () => account, timeoutMs: 1000, readyTimeoutMs: 2000 });
});
afterEach(() => vi.useRealTimers());

describe('sticky toggle relay', () => {
  it('waits for the renderer, sends once, settles on its answer', async () => {
    const p = relay.submit(tick);
    expect(send).not.toHaveBeenCalled();
    relay.setReady(true);
    relay.setReady(true);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({ requestId: 'q1', ...tick });
    expect(relay.handleResult({ requestId: 'nope', ok: true })).toBe(false);
    expect(relay.handleResult({ requestId: 'q1', ok: false, error: 'stale' })).toBe(true);
    await expect(p).resolves.toEqual({ ok: false, error: 'stale' });
    expect(relay.pendingCount()).toBe(0);
  });

  it('never sent in time → unavailable; sent but unanswered → unconfirmed', async () => {
    const unsent = relay.submit(tick);
    await vi.advanceTimersByTimeAsync(2001);
    await expect(unsent).resolves.toEqual({ ok: false, error: 'unavailable' });
    relay.setReady(true);
    const sent = relay.submit(tick);
    await vi.advanceTimersByTimeAsync(1001);
    await expect(sent).resolves.toEqual({ ok: false, error: 'unconfirmed' });
  });

  it('a send that fails is unavailable', async () => {
    send.mockReturnValue(false);
    relay.setReady(true);
    await expect(relay.submit(tick)).resolves.toEqual({ ok: false, error: 'unavailable' });
  });

  it('an account switch refuses it, before sending and after', async () => {
    const before = relay.submit(tick);
    account = 'u2';
    relay.setReady(true);
    await expect(before).resolves.toEqual({ ok: false, error: 'account-changed' });
    account = 'u1';
    const after = relay.submit(tick);
    account = 'u2';
    relay.handleResult({ requestId: 'q2', ok: true });
    await expect(after).resolves.toEqual({ ok: false, error: 'unconfirmed' });
  });

  it('reload fails only sent requests; failAll settles everything', async () => {
    relay.setReady(true);
    const sent = relay.submit(tick);
    relay.setReady(false);
    const waiting = relay.submit(tick);
    relay.failSent();
    await expect(sent).resolves.toEqual({ ok: false, error: 'unconfirmed' });
    expect(relay.pendingCount()).toBe(1);
    relay.failAll('locked');
    await expect(waiting).resolves.toEqual({ ok: false, error: 'locked' });
  });
});
