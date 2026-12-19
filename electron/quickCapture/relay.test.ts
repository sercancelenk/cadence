import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);

type Payload = { requestId: string; captureId: string; mode: 'note' | 'task'; text: string };
type Outcome = { ok: boolean; error?: string };
type Relay = {
  submit: (mode: 'note' | 'task', text: string, captureId: string) => Promise<Outcome>;
  setReady: (flag: boolean) => void;
  handleResult: (r: { requestId: string; ok: boolean; error?: string }) => boolean;
  failSent: () => void;
  failAll: (error: string) => void;
  isReady: () => boolean;
  pendingCount: () => number;
};
const { createCaptureRelay } = require('./relay.cjs') as {
  createCaptureRelay: (deps: {
    send: (p: Payload) => boolean;
    newId: () => string;
    currentAccount?: () => string | null;
    timeoutMs?: number;
    readyTimeoutMs?: number;
  }) => Relay;
};

function makeRelay(sendResult = true) {
  const sent: Payload[] = [];
  let n = 0;
  let account: string | null = 'user-a';
  const relay = createCaptureRelay({
    send: (p) => {
      sent.push(p);
      return sendResult;
    },
    newId: () => `req-${++n}`,
    currentAccount: () => account,
    timeoutMs: 10_000,
    readyTimeoutMs: 30_000,
  });
  return { relay, sent, switchAccount: (id: string | null) => (account = id) };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('createCaptureRelay', () => {
  it('waits until the renderer listens, sends once with the captureId, resolves on its answer', async () => {
    const { relay, sent } = makeRelay();
    const outcome = relay.submit('note', 'hello', 'cap-1');
    expect(sent).toEqual([]);
    relay.setReady(true);
    relay.setReady(true);
    expect(sent).toEqual([{ requestId: 'req-1', captureId: 'cap-1', mode: 'note', text: 'hello' }]);
    expect(relay.handleResult({ requestId: 'req-1', ok: true })).toBe(true);
    await expect(outcome).resolves.toEqual({ ok: true });
    expect(relay.pendingCount()).toBe(0);
  });

  it('passes on a failure answer', async () => {
    const { relay } = makeRelay();
    relay.setReady(true);
    const outcome = relay.submit('task', 'x', 'cap-1');
    relay.handleResult({ requestId: 'req-1', ok: false, error: 'persist-blocked' });
    await expect(outcome).resolves.toEqual({ ok: false, error: 'persist-blocked' });
  });

  it('starts the answer clock when the request is sent, not at submit', async () => {
    const { relay, sent } = makeRelay();
    const outcome = relay.submit('note', 'x', 'cap-1');
    vi.advanceTimersByTime(9_000); // waiting for the renderer to listen
    relay.setReady(true);
    expect(sent).toHaveLength(1);
    vi.advanceTimersByTime(9_999);
    expect(relay.pendingCount()).toBe(1);
    vi.advanceTimersByTime(1);
    await expect(outcome).resolves.toEqual({ ok: false, error: 'unconfirmed' });
  });

  it('refuses a request unsent when the renderer never listens', async () => {
    const { relay, sent } = makeRelay();
    const outcome = relay.submit('note', 'x', 'cap-1');
    vi.advanceTimersByTime(30_000);
    await expect(outcome).resolves.toEqual({ ok: false, error: 'unavailable' });
    expect(sent).toEqual([]);
  });

  it('a late answer after an unconfirmed timeout is ignored; the retry carries the same captureId', async () => {
    const { relay, sent } = makeRelay();
    relay.setReady(true);
    const first = relay.submit('note', 'x', 'cap-1');
    vi.advanceTimersByTime(10_000);
    await expect(first).resolves.toEqual({ ok: false, error: 'unconfirmed' });
    expect(relay.handleResult({ requestId: 'req-1', ok: true })).toBe(false);

    const retry = relay.submit('note', 'x', 'cap-1');
    expect(sent.map((p) => [p.requestId, p.captureId])).toEqual([
      ['req-1', 'cap-1'],
      ['req-2', 'cap-1'],
    ]);
    relay.handleResult({ requestId: 'req-2', ok: true });
    await expect(retry).resolves.toEqual({ ok: true });
  });

  it('a reload fails sent requests as unconfirmed and keeps unsent ones for the new document', async () => {
    const { relay, sent } = makeRelay();
    relay.setReady(true);
    const sentOne = relay.submit('note', 'a', 'cap-a');
    relay.setReady(false);
    const waiting = relay.submit('task', 'b', 'cap-b');
    relay.failSent();
    await expect(sentOne).resolves.toEqual({ ok: false, error: 'unconfirmed' });
    expect(relay.pendingCount()).toBe(1);
    relay.setReady(true);
    expect(sent.map((p) => p.captureId)).toEqual(['cap-a', 'cap-b']);
    relay.handleResult({ requestId: 'req-2', ok: true });
    await expect(waiting).resolves.toEqual({ ok: true });
  });

  it('never sends a request twice when the renderer reloads and listens again', () => {
    const { relay, sent } = makeRelay();
    relay.setReady(true);
    void relay.submit('note', 'x', 'cap-1');
    relay.setReady(false);
    relay.setReady(true);
    expect(sent).toHaveLength(1);
  });

  it('fails a request at once when it cannot be handed over', async () => {
    const { relay } = makeRelay(false);
    relay.setReady(true);
    await expect(relay.submit('note', 'x', 'cap-1')).resolves.toEqual({ ok: false, error: 'unavailable' });
  });

  it('failAll: unsent requests get the reason, sent ones become unconfirmed', async () => {
    const { relay } = makeRelay();
    const unsent = relay.submit('note', 'a', 'cap-a');
    relay.setReady(true);
    const alsoSent = relay.submit('task', 'b', 'cap-b');
    relay.setReady(false);
    const notYet = relay.submit('task', 'c', 'cap-c');
    relay.failAll('locked');
    await expect(unsent).resolves.toEqual({ ok: false, error: 'unconfirmed' });
    await expect(alsoSent).resolves.toEqual({ ok: false, error: 'unconfirmed' });
    await expect(notYet).resolves.toEqual({ ok: false, error: 'locked' });
    expect(relay.pendingCount()).toBe(0);
  });

  it('refuses with account-changed when another account is signed in at send time', async () => {
    const { relay, sent, switchAccount } = makeRelay();
    const outcome = relay.submit('note', 'x', 'cap-1');
    switchAccount('user-b');
    relay.setReady(true);
    await expect(outcome).resolves.toEqual({ ok: false, error: 'account-changed' });
    expect(sent).toEqual([]);
  });

  it('reports unconfirmed (not account-changed) when the account changed after the request was sent', async () => {
    const { relay, switchAccount } = makeRelay();
    relay.setReady(true);
    const outcome = relay.submit('note', 'x', 'cap-1');
    switchAccount('user-b');
    expect(relay.handleResult({ requestId: 'req-1', ok: true })).toBe(true);
    await expect(outcome).resolves.toEqual({ ok: false, error: 'unconfirmed' });
  });

  it('ignores answers for unknown or unsent requests', () => {
    const { relay } = makeRelay();
    void relay.submit('note', 'x', 'cap-1');
    expect(relay.handleResult({ requestId: 'req-1', ok: true })).toBe(false);
    expect(relay.handleResult({ requestId: 'nope', ok: true })).toBe(false);
  });
});
