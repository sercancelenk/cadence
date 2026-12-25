import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const { createRequestRelay } = require('./requestRelay.cjs');

function setup(over = {}) {
  let account: string | null = 'a';
  const sent: any[] = [];
  let n = 0;
  const relay = createRequestRelay({
    newId: () => `r${(n += 1)}`,
    currentAccount: () => account,
    send: (p: unknown) => (sent.push(p), true),
    timeoutMs: 30,
    readyTimeoutMs: 30,
    ...over,
  });
  return { relay, sent, setAccount: (a: string | null) => (account = a) };
}
const good = { result: { a: 1 }, recordIds: ['x'], hidden: 0 };

describe('agent request relay', () => {
  it('holds a request until the window listens, then sends it once', async () => {
    const { relay, sent } = setup();
    const asked = relay.ask({ request: 1 });
    expect(sent).toEqual([]);
    relay.setReady(true);
    relay.setReady(true);
    expect(sent).toEqual([{ request: 1, requestId: 'r1' }]);
    relay.handleAnswer({ requestId: 'r1', ok: true, answer: good });
    expect(await asked).toEqual({ ok: true, answer: good });
  });

  it.each([
    [{ ok: true }],
    [{ ok: true, answer: { ...good, result: null } }],
    [{ ok: true, answer: { ...good, recordIds: [1] } }],
    [{ ok: true, answer: { ...good, hidden: 'none' } }],
    [{ ok: false, error: 'Something with a <b>title</b>' }],
  ])('turns a malformed answer into a failure', async (answer) => {
    const { relay } = setup();
    relay.setReady(true);
    const asked = relay.ask({});
    relay.handleAnswer({ requestId: 'other', ok: true, answer: good });
    relay.handleAnswer(null);
    relay.handleAnswer({ requestId: 'r1', ...answer });
    expect(await asked).toEqual({ ok: false, error: 'failed' });
  });

  it('gives no answer from another account, after a timeout, a lock or a closed window', async () => {
    const { relay, setAccount } = setup();
    relay.setReady(true);
    const switched = relay.ask({});
    setAccount('b');
    relay.handleAnswer({ requestId: 'r1', ok: true, answer: good });
    expect(await switched).toEqual({ ok: false, error: 'not_ready' });
    expect(await relay.ask({})).toEqual({ ok: false, error: 'not_ready' });
    const locked = relay.ask({});
    relay.failAll('locked');
    expect(await locked).toEqual({ ok: false, error: 'locked' });
    relay.setReady(false);
    expect(await relay.ask({})).toEqual({ ok: false, error: 'not_ready' });
    const closed = setup({ send: vi.fn(() => false) });
    closed.relay.setReady(true);
    expect(await closed.relay.ask({})).toEqual({ ok: false, error: 'not_ready' });
  });

  it('says of a change that was sent and not answered that it is not known, and still takes the late answer once', async () => {
    const { relay, setAccount } = setup();
    const undo = { kind: 'plan' };
    const onLate = vi.fn();
    // Never sent: nothing can have happened.
    expect(await relay.ask({}, { onLate })).toEqual({ ok: false, error: 'not_ready' });
    relay.setReady(true);
    expect(await relay.ask({}, { onLate })).toEqual({ ok: false, error: 'unconfirmed' });
    const locked = relay.ask({}, { onLate });
    relay.failAll('locked');
    expect(await locked).toEqual({ ok: false, error: 'unconfirmed' });
    relay.handleAnswer({ requestId: 'r1', ok: true, answer: good, undo });
    expect(onLate).not.toHaveBeenCalled();
    relay.handleAnswer({ requestId: 'r2', ok: true, answer: good, undo });
    relay.handleAnswer({ requestId: 'r2', ok: true, answer: good, undo });
    expect(onLate.mock.calls).toEqual([[{ ok: true, answer: good, undo }]]);
    const switched = relay.ask({}, { onLate });
    setAccount('b');
    relay.handleAnswer({ requestId: 'r4', ok: true, answer: good, undo: 'x' });
    expect(await switched).toEqual({ ok: false, error: 'unconfirmed' });
    expect(onLate).toHaveBeenLastCalledWith({ ok: true, answer: good });
  });
});
