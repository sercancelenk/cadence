import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);

type Payload = { requestId: string; mode: 'note' | 'task'; text: string };
type Outcome = { ok: boolean; error?: string };
const { createCaptureRelay } = require('./relay.cjs') as {
  createCaptureRelay: (deps: { send: (p: Payload) => boolean; newId: () => string; timeoutMs?: number }) => {
    submit: (mode: 'note' | 'task', text: string) => Promise<Outcome>;
    setReady: (flag: boolean) => void;
    handleResult: (r: { requestId: string; ok: boolean; error?: string }) => boolean;
    failAll: (error: string) => void;
    isReady: () => boolean;
    pendingCount: () => number;
  };
};

function makeRelay(sendResult = true) {
  const sent: Payload[] = [];
  let n = 0;
  const relay = createCaptureRelay({
    send: (p) => {
      sent.push(p);
      return sendResult;
    },
    newId: () => `req-${++n}`,
    timeoutMs: 10_000,
  });
  return { relay, sent };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('createCaptureRelay', () => {
  it('waits until the renderer listens, sends once, resolves on its answer', async () => {
    const { relay, sent } = makeRelay();
    const outcome = relay.submit('note', 'hello');
    expect(sent).toEqual([]);
    relay.setReady(true);
    relay.setReady(true);
    expect(sent).toEqual([{ requestId: 'req-1', mode: 'note', text: 'hello' }]);
    expect(relay.handleResult({ requestId: 'req-1', ok: true })).toBe(true);
    await expect(outcome).resolves.toEqual({ ok: true });
    expect(relay.pendingCount()).toBe(0);
  });

  it('passes on a failure answer', async () => {
    const { relay } = makeRelay();
    relay.setReady(true);
    const outcome = relay.submit('task', 'x');
    relay.handleResult({ requestId: 'req-1', ok: false, error: 'persist-blocked' });
    await expect(outcome).resolves.toEqual({ ok: false, error: 'persist-blocked' });
  });

  it('times out after 10 s when nobody answers, and ignores a late answer', async () => {
    const { relay } = makeRelay();
    const outcome = relay.submit('note', 'x');
    vi.advanceTimersByTime(10_000);
    await expect(outcome).resolves.toEqual({ ok: false, error: 'timeout' });
    expect(relay.handleResult({ requestId: 'req-1', ok: true })).toBe(false);
  });

  it('never sends a request twice when the renderer reloads and listens again', () => {
    const { relay, sent } = makeRelay();
    relay.setReady(true);
    void relay.submit('note', 'x');
    relay.setReady(false);
    relay.setReady(true);
    expect(sent).toHaveLength(1);
  });

  it('fails a request at once when it cannot be handed over', async () => {
    const { relay } = makeRelay(false);
    relay.setReady(true);
    await expect(relay.submit('note', 'x')).resolves.toEqual({ ok: false, error: 'unavailable' });
  });

  it('failAll settles every pending request (lock, window closed)', async () => {
    const { relay } = makeRelay();
    const a = relay.submit('note', 'a');
    const b = relay.submit('task', 'b');
    relay.failAll('locked');
    await expect(a).resolves.toEqual({ ok: false, error: 'locked' });
    await expect(b).resolves.toEqual({ ok: false, error: 'locked' });
    expect(relay.pendingCount()).toBe(0);
  });

  it('ignores answers for unknown requests', () => {
    const { relay } = makeRelay();
    expect(relay.handleResult({ requestId: 'nope', ok: true })).toBe(false);
  });
});
