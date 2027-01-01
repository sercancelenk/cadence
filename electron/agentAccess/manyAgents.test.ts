import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/**
 * docs/rules/assistant-access.md: whatever agents do with their connections, one that is at work gets its answer, and
 * what the idle ones cost does not grow with how many there are.
 */

const require = createRequire(import.meta.url);
type Agent = {
  connects: number;
  lost: number;
  call: (name?: string, args?: object) => Promise<{ error: boolean; text: string }>;
  ask: (method: string, params?: object) => Promise<{ result?: { tools?: unknown[] } }>;
  open: () => Promise<unknown>;
  isConnected: () => boolean;
  kill: () => void;
};
type Client = { clientId: string; secret: Buffer; socketPath: string };
type Link = { socket: net.Socket; send: (d: string) => void };
type Session = { clientId: string; stream: import('node:stream').Duplex; isBusy?: () => boolean; letGo?: () => void };
type Channel = { start: () => Promise<{ ok: boolean }>; stop: () => void; connectionCount: () => number; releaseUnused: () => number };
const { createAgentChannel, MAX_UNUSED } = require('./channel.cjs') as { createAgentChannel: (d: object) => Channel; MAX_UNUSED: number };
const { serveMcp, LET_GO } = require('./mcpSession.cjs') as { serveMcp: (d: object) => { isWaiting: () => boolean }; LET_GO: string };
const { createClientPace } = require('./lineGate.cjs') as { createClientPace: () => object };
const { registerTools, toolList } = require('./tools.cjs') as { registerTools: (s: unknown, h: (r: { tool: string }) => Promise<unknown>) => void; toolList: () => { name: string }[] };
const { createLazyAgent } = require('./testing/lazyAgent.cjs') as { createLazyAgent: (c: Client) => Agent };
const { connectHelper } = require('./testing/referenceHelper.cjs') as { connectHelper: (c: Client, p?: (b: Buffer) => void, o?: { lazy?: boolean }) => Promise<Link> };

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (check: () => boolean, ms = 30_000) => {
  for (const end = Date.now() + ms; Date.now() < end && !check(); ) await wait(5);
  expect(check()).toBe(true);
};

describe.skipIf(process.platform === 'win32')('many agents at once', () => {
  let dir: string;
  let app: Channel;
  let time: number;
  let asked: { client: string; tool: string }[];
  let answer: (request: { tool: string }) => Promise<unknown>;
  const secret = crypto.randomBytes(32);
  const client = (clientId: string): Client => ({ clientId, secret, socketPath: path.join(dir, 'agent.sock') });
  const started: Agent[] = [];
  const agent = (id = 'one') => {
    const a = createLazyAgent(client(id));
    started.push(a);
    return a;
  };

  const openApp = async (options = {}) => {
    const paces = new Map<string, object>();
    app = createAgentChannel({
      socketPath: path.join(dir, 'agent.sock'),
      getClientSecret: () => secret,
      now: () => performance.now() + time,
      onSession: (s: Session) => {
        let underway = 0;
        s.letGo = () => s.stream.write(LET_GO);
        if (!paces.has(s.clientId)) paces.set(s.clientId, createClientPace());
        const served = serveMcp({
          stream: s.stream,
          version: 'test',
          pace: paces.get(s.clientId),
          registerTools: (server: unknown) =>
            registerTools(server, async (request) => {
              asked.push({ client: s.clientId, tool: request.tool });
              underway += 1;
              return answer(request).finally(() => (underway -= 1));
            }),
        });
        s.isBusy = () => underway > 0 || served.isWaiting();
      },
      ...options,
    });
    expect(await app.start()).toEqual({ ok: true });
  };

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cam-'));
    time = 0;
    asked = [];
    answer = async () => ({ ok: true, result: {} });
    await openApp();
  });
  afterEach(() => {
    for (const a of started.splice(0)) a.kill();
    app.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  /** The slowest of some answers, in ms. */
  const slowest = async (agents: Agent[]) => {
    let worst = 0;
    for (let round = 0; round < 10; round += 1) {
      for (const a of agents) {
        const from = performance.now();
        expect(await a.call()).toMatchObject({ error: false });
        worst = Math.max(worst, performance.now() - from);
      }
    }
    return worst;
  };

  it('the ones at work are answered as fast, and no more connections are kept, however many idle ones there are', async () => {
    const working = [agent(), agent(), agent()];
    const seen: { idle: number; kept: number; ms: number }[] = [];
    let idle = 0;
    for (const size of [20, 200, 1_000]) {
      for (; idle < size; idle += 20) await Promise.all(Array.from({ length: 20 }, () => agent().open()));
      const ms = await slowest(working);
      await until(() => app.connectionCount() <= MAX_UNUSED);
      seen.push({ idle, kept: app.connectionCount(), ms });
    }
    expect(seen.map((s) => s.kept <= MAX_UNUSED)).toEqual([true, true, true]);
    // Generous: a loaded build machine is slow, but not by seconds because of idle chats.
    expect(seen[2].ms).toBeLessThan(Math.max(1_500, seen[0].ms * 10));
    // One that was let go works again by itself, without a word lost.
    const old = started.filter((a) => !working.includes(a) && !a.isConnected());
    expect(old.length).toBeGreaterThan(800);
    for (const a of old.slice(0, 30)) {
      expect((await a.ask('tools/list')).result?.tools).toHaveLength(toolList().length);
      expect(await a.call()).toMatchObject({ error: false });
      expect([a.connects, a.lost]).toEqual([2, 0]);
    }
  }, 60_000);

  it('lets unused connections go also while there is room, never one with a request under way', async () => {
    app.stop();
    await openApp({ sweepMs: 10 });
    const [idle, busy] = [agent(), agent()];
    await idle.open();
    let finish = () => {};
    answer = () => new Promise((resolve) => (finish = () => resolve({ ok: true, result: {} })));
    const call = busy.call();
    await until(() => asked.length === 1);
    time += 16 * 60_000;
    await until(() => !idle.isConnected() && app.connectionCount() === 1);
    await wait(50);
    finish();
    expect(await call).toMatchObject({ error: false });
    expect([busy.connects, busy.lost]).toEqual([1, 0]);
    answer = async () => ({ ok: true, result: {} });
    expect(await idle.call()).toMatchObject({ error: false });
  });

  it('"Refresh connection" lets every unused one go at once, never one at work or of an older helper', async () => {
    const [idle, busy] = [agent(), agent()];
    await idle.open();
    const older = await connectHelper(client('older'));
    let finish = () => {};
    answer = () => new Promise((resolve) => (finish = () => resolve({ ok: true, result: {} })));
    const call = busy.call();
    await until(() => asked.length === 1);
    for (let press = 0; press < 100; press += 1) app.releaseUnused();
    await until(() => !idle.isConnected() && app.connectionCount() === 2);
    expect(older.socket.destroyed).toBe(false);
    finish();
    expect(await call).toMatchObject({ error: false });
    expect([busy.connects, busy.lost]).toEqual([1, 0]);
    answer = async () => ({ ok: true, result: {} });
    expect(await idle.call()).toMatchObject({ error: false });
    expect([idle.connects, idle.lost]).toEqual([2, 0]);
    older.socket.destroy();
  });

  it('keeps every one that is at work, also far more than unused ones are kept', async () => {
    const open: (() => void)[] = [];
    answer = () => new Promise((resolve) => open.push(() => resolve({ ok: true, result: {} })));
    const agents = Array.from({ length: 400 }, () => agent());
    const calls = agents.map((a) => a.call());
    await until(() => open.length === agents.length);
    expect(app.connectionCount()).toBe(agents.length);
    for (const done of open) done();
    expect((await Promise.all(calls)).every((c) => !c.error)).toBe(true);
    expect(agents.every((a) => a.lost === 0)).toBe(true);
    expect(asked).toHaveLength(agents.length);
  }, 30_000);

  it('a question on its way when the connection is let go is answered, once', async () => {
    app.stop();
    await openApp({ maxUnused: 1 });
    const agents = Array.from({ length: 6 }, () => agent());
    for (let round = 0; round < 15; round += 1) {
      const all = await Promise.all(agents.map((a) => a.call('cadence_add_note', { title: `${round}` })));
      expect(all.filter((r) => r.error)).toEqual([]);
    }
    expect(asked).toHaveLength(15 * 6);
    expect(agents.map((a) => a.lost)).toEqual(agents.map(() => 0));
  }, 30_000);

  it('a client that opens connections without end, floods, never reads or stops halfway takes nothing from another', async () => {
    const good = agent('good');
    await good.call();
    const before = await slowest([good]);
    const bad: Link[] = [];
    const more = async (lazy = false) => {
      const link = await connectHelper(client('bad'), undefined, { lazy }).catch(() => null);
      if (link) bad.push(link);
    };
    // More than are kept, by helpers that do not let go when asked, and by ones that do not know the word.
    for (let i = 0; i < MAX_UNUSED * 2; i += 20) await Promise.all(Array.from({ length: 20 }, () => more(i % 40 === 0)));
    expect([good.isConnected(), good.connects]).toEqual([true, 1]);
    // A flood of questions whose answers are never read.
    const heap = process.memoryUsage().heapUsed;
    await more();
    await more();
    const flood = bad.at(-1)!;
    flood.socket.pause();
    const list = '{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n'.repeat(1_000);
    for (let i = 0; i < 20; i += 1) flood.send(list);
    // The start of a message that never ends, and callers that say nothing at all.
    bad.at(-2)!.send('{"jsonrpc":"2.0","id":2,"method":"');
    const silent = Array.from({ length: 300 }, () => net.connect(path.join(dir, 'agent.sock')).on('error', () => {}));
    const during = await slowest([good]);
    expect(during).toBeLessThan(Math.max(1_500, before * 10));
    expect([good.connects, good.lost]).toEqual([1, 0]);
    // 20,000 unread answers would be some 280 MB.
    expect(process.memoryUsage().heapUsed - heap).toBeLessThan(80_000_000);
    expect(await agent('good').call()).toMatchObject({ error: false });
    for (const s of silent) s.destroy();
    for (const l of bad) l.socket.destroy();
  }, 60_000);

  it('ends and frees a connection whose message is too long', async () => {
    const link = await connectHelper(client('one'));
    for (let i = 0; i < 10; i += 1) link.send('x'.repeat(64 * 1024));
    await until(() => app.connectionCount() === 0);
  });

  it('ends the connection when the MCP side ends', async () => {
    const streams: import('node:stream').Duplex[] = [];
    let server: { close: () => Promise<void> } | null = null;
    app.stop();
    app = createAgentChannel({
      socketPath: path.join(dir, 'agent.sock'),
      getClientSecret: () => secret,
      onSession: (s: Session) => {
        streams.push(s.stream);
        serveMcp({ stream: s.stream, version: 'test', registerTools: (made: typeof server) => { server = made; registerTools(made, async () => ({})); } });
      },
    });
    await app.start();
    const link = await connectHelper(client('one'));
    link.send('{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n');
    await until(() => server !== null);
    await server!.close();
    await until(() => app.connectionCount() === 0 && streams[0].destroyed && link.socket.destroyed);
  });

  it('chats that were open during the update keep their older helper, all of them, and are answered', async () => {
    const line = (id: number, method: string, params?: object) => `${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`;
    const heard: string[] = [];
    const old = await Promise.all(Array.from({ length: MAX_UNUSED * 3 }, (_, i) => connectHelper(client('one'), (b) => (heard[i] = (heard[i] ?? '') + b))));
    for (const [i, l] of old.entries()) l.send(line(i, 'tools/call', { name: 'cadence_lists', arguments: {} }));
    await until(() => heard.filter((h) => h?.includes('"result"')).length === old.length);
    await agent().call();
    expect(old.filter((l) => l.socket.destroyed)).toEqual([]);
    for (const l of old) l.socket.destroy();
  });

  it('comes back after Cadence was started again, all at once', async () => {
    const agents = Array.from({ length: 300 }, () => agent());
    await Promise.all(agents.map((a) => a.open()));
    app.stop();
    await until(() => agents.every((a) => !a.isConnected()));
    await openApp();
    const all = await Promise.all(agents.map((a) => a.call()));
    expect(all.filter((r) => r.error)).toEqual([]);
    expect(asked).toHaveLength(300);
  }, 30_000);

  it('killed helpers leave nothing behind, also in the middle of a call', async () => {
    let made = 0;
    answer = async () => {
      made += 1;
      await wait(300);
      return { ok: true, result: {} };
    };
    const agents = Array.from({ length: 50 }, () => agent());
    const calls = agents.map((a) => a.call('cadence_add_note', { title: 'x' }).catch(() => 'cut'));
    await until(() => made === 50);
    for (const a of agents) a.kill();
    expect(await Promise.all(calls)).toEqual(agents.map(() => 'cut'));
    await until(() => app.connectionCount() === 0);
    expect(made).toBe(50);
  });
});
