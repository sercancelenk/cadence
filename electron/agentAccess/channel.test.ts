import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import type { Duplex } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
type Session = { clientId: string; stream: Duplex; close: () => void; isBusy?: () => boolean; letGo?: () => void };
type Channel = {
  start: () => Promise<{ ok: boolean; error?: string }>;
  stop: () => void;
  clearLeftover: () => void;
  disconnect: (id?: string) => void;
  connectionCount: () => number;
};
type Link = { socket: net.Socket; send: (data: string | Buffer) => void };
const { createAgentChannel } = require('./channel.cjs') as { createAgentChannel: (deps: Record<string, unknown>) => Channel };
const { connectHelper } = require('./testing/referenceHelper.cjs') as {
  connectHelper: (c: { clientId: string; secret: Buffer; socketPath: string }, onPlain?: (b: Buffer) => void, o?: { lazy?: boolean }) => Promise<Link>;
};
const { encodeFrame } = require('./protocol.cjs') as { encodeFrame: (b: Buffer) => Buffer };

// Unix sockets only: Windows gets its own transport with its helper.
describe.skipIf(process.platform === 'win32')('agent channel', () => {
  let dir: string;
  let socketPath: string;
  let secrets: Map<string, Buffer>;
  let sessions: Session[];
  let channel: Channel;
  const secret = crypto.randomBytes(32);
  const until = async (check: () => boolean) => {
    for (let i = 0; i < 3000 && !check(); i += 1) await new Promise((r) => setTimeout(r, 5));
    expect(check()).toBe(true);
  };

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cad-'));
    socketPath = path.join(dir, 'a', 'agent.sock');
    secrets = new Map([['codex', secret]]);
    sessions = [];
    channel = createAgentChannel({
      socketPath,
      getClientSecret: (id: string) => secrets.get(id) ?? null,
      onSession: (s: Session) => sessions.push(s),
      handshakeTimeoutMs: 150,
    });
    expect(await channel.start()).toEqual({ ok: true });
  });
  afterEach(() => {
    channel.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('is reachable by this user only and leaves no socket behind', async () => {
    expect(fs.statSync(path.dirname(socketPath)).mode & 0o777).toBe(0o700);
    expect(fs.statSync(socketPath).mode & 0o777).toBe(0o600);
    channel.stop();
    await until(() => !fs.existsSync(socketPath));
  });

  it('carries bytes both ways, more than one frame at a time', async () => {
    const got: Buffer[] = [];
    const link = await connectHelper({ clientId: 'codex', secret, socketPath }, (b) => got.push(b));
    await until(() => sessions.length === 1);
    expect(sessions[0]!.clientId).toBe('codex');
    const seen: Buffer[] = [];
    sessions[0]!.stream.on('data', (b: Buffer) => seen.push(b));
    const big = crypto.randomBytes(300_000);
    link.send(big);
    sessions[0]!.stream.write(big);
    await until(() => Buffer.concat(seen).length === big.length && Buffer.concat(got).length === big.length);
    expect(Buffer.concat(seen).equals(big)).toBe(true);
    expect(Buffer.concat(got).equals(big)).toBe(true);
  });

  it('refuses an unknown client, a wrong secret and a client removed by the user', async () => {
    await expect(connectHelper({ clientId: 'other', secret, socketPath })).rejects.toThrow();
    await expect(connectHelper({ clientId: 'codex', secret: crypto.randomBytes(32), socketPath })).rejects.toThrow('not Cadence');
    secrets.delete('codex');
    await expect(connectHelper({ clientId: 'codex', secret, socketPath })).rejects.toThrow();
    expect(sessions).toHaveLength(0);
  });

  it('says nothing before a valid hello, and drops a silent or noisy connection', async () => {
    for (const first of [null, Buffer.from('GET / HTTP/1.1\r\nHost: localhost\r\n\r\n'), encodeFrame(Buffer.from('{}'))]) {
      const received: Buffer[] = [];
      await new Promise<void>((resolve) => {
        const s = net.connect(socketPath, () => first && s.write(first));
        s.on('data', (b) => received.push(b));
        s.on('error', () => {});
        s.on('close', () => resolve());
      });
      expect(received).toHaveLength(0);
    }
    await until(() => channel.connectionCount() === 0);
    expect(sessions).toHaveLength(0);
  });

  it('refuses a client that answers with a wrong proof', async () => {
    await new Promise<void>((resolve) => {
      const s = net.connect(socketPath, () =>
        s.write(encodeFrame(Buffer.from(JSON.stringify({ v: 1, client: 'codex', nonce: Buffer.alloc(32).toString('base64') })))),
      );
      s.once('data', () => s.write(encodeFrame(Buffer.from(JSON.stringify({ proof: Buffer.alloc(32).toString('base64') })))));
      s.on('error', () => {});
      s.on('close', () => resolve());
    });
    expect(sessions).toHaveLength(0);
  });

  it('drops a session when its bytes are tampered with', async () => {
    const link = await connectHelper({ clientId: 'codex', secret, socketPath });
    await until(() => sessions.length === 1);
    let closed = false;
    link.socket.on('close', () => (closed = true));
    link.socket.write(encodeFrame(Buffer.alloc(40)));
    await until(() => closed);
  });

  it('closes only the client that is disconnected', async () => {
    secrets.set('cursor', secret);
    const a = await connectHelper({ clientId: 'codex', secret, socketPath });
    const b = await connectHelper({ clientId: 'cursor', secret, socketPath });
    await until(() => sessions.length === 2);
    channel.disconnect('codex');
    await until(() => a.socket.destroyed);
    expect(b.socket.destroyed).toBe(false);
  });

  describe('unused connections', () => {
    let time: number;
    const client = (clientId: string) => ({ clientId, secret, socketPath });
    const alive = (l: Link) => !l.socket.destroyed;
    beforeEach(async () => {
      channel.stop();
      time = 0;
      secrets.set('cursor', secret);
      sessions = [];
      channel = createAgentChannel({
        socketPath,
        getClientSecret: (id: string) => secrets.get(id) ?? null,
        onSession: (s: Session) => {
          s.letGo = () => s.stream.write('go');
          s.stream.resume();
          sessions.push(s);
        },
        maxUnused: 3,
        leaveMs: 80,
        idleMs: 1000,
        sweepMs: 5,
        now: () => time,
      });
      expect(await channel.start()).toEqual({ ok: true });
    });
    /** `polite`: closes when it is asked to. */
    const connect = async (id: string, { lazy = true, polite = true } = {}) => {
      let asked = 0;
      const link: Link = await connectHelper(client(id), () => { asked += 1; if (polite) link.socket.destroy(); }, { lazy });
      await until(() => sessions.length > 0);
      time += 1;
      return { ...link, asked: () => asked };
    };

    it('the client with the most pays, and of its connections the one that was quiet longest', async () => {
      const quiet = await connect('cursor');
      const [a, b] = [await connect('codex'), await connect('codex')];
      a.send('something');
      time += 1;
      await new Promise((r) => setTimeout(r, 20));
      const c = await connect('codex');
      await until(() => !alive(b));
      expect([quiet, a, c].map(alive)).toEqual([true, true, true]);
      expect(channel.connectionCount()).toBe(3);
    });

    it('a connection at work stays, whatever comes; one that spoke meanwhile stays too', async () => {
      const first = await connect('codex', { polite: false });
      sessions[0].isBusy = () => true;
      const second = await connect('codex', { polite: false });
      await connect('codex');
      await connect('codex');
      expect(first.asked()).toBe(0);
      await connect('codex');
      await until(() => second.asked() === 1);
      second.send('a question on its way');
      await new Promise((r) => setTimeout(r, 150));
      expect([first, second].map(alive)).toEqual([true, true]);
    });

    it('one that does not let go when asked is closed; older helpers, which would only come back at once, stay', async () => {
      const stuck = await connect('codex', { polite: false });
      const old = [];
      for (let i = 0; i < 6; i += 1) old.push(await connect('codex', { lazy: false }));
      for (let i = 0; i < 3; i += 1) await connect('codex');
      await until(() => !alive(stuck));
      expect(stuck.asked()).toBe(1);
      expect(old.map((o) => [alive(o), o.asked()])).toEqual(old.map(() => [true, 0]));
    });

    it('one client cannot take the places of another', async () => {
      channel.stop();
      sessions = [];
      channel = createAgentChannel({ socketPath, getClientSecret: () => secret, onSession: (s: Session) => sessions.push(s), maxPerClient: 5 });
      await channel.start();
      const many = await Promise.allSettled(Array.from({ length: 12 }, () => connect('codex', { lazy: false })));
      expect(sessions).toHaveLength(5);
      await until(() => channel.connectionCount() === 5);
      for (const m of many) if (m.status === 'fulfilled') m.value.socket.on('error', () => {});
      await connect('cursor');
      await until(() => sessions.at(-1)?.clientId === 'cursor');
    });

    it('after a long silence they are let go also while there is room; older helpers would only come back', async () => {
      const [lazy, old] = [await connect('codex'), await connect('codex', { lazy: false })];
      time += 2000;
      await until(() => !alive(lazy));
      expect(alive(old)).toBe(true);
    });

    it('callers that never prove themselves make room for one that does', async () => {
      const silent = Array.from({ length: 600 }, () => net.connect(socketPath).on('error', () => {}));
      await until(() => channel.connectionCount() >= 200);
      expect(alive(await connect('codex'))).toBe(true);
      expect(channel.connectionCount()).toBeLessThan(300);
      for (const s of silent) s.destroy();
    });
  });

  it('replaces its own leftover socket but never another file, and refuses a path that is too long', async () => {
    channel.clearLeftover();
    expect(fs.existsSync(socketPath)).toBe(true);
    channel.stop();
    await until(() => !fs.existsSync(socketPath));
    // As after a crash: a socket nobody listens on.
    const gone = net.createServer().listen(`${socketPath}.x`);
    await new Promise((r) => gone.once('listening', r));
    fs.linkSync(`${socketPath}.x`, socketPath);
    gone.close();
    channel.clearLeftover();
    expect(fs.existsSync(socketPath)).toBe(false);
    fs.writeFileSync(socketPath, 'mine');
    expect(() => channel.clearLeftover()).toThrow();
    expect(await channel.start()).toMatchObject({ ok: false, error: 'failed' });
    expect(fs.readFileSync(socketPath, 'utf8')).toBe('mine');
    const long = createAgentChannel({ socketPath: `/tmp/${'x'.repeat(120)}`, getClientSecret: () => null, onSession: () => {} });
    expect(await long.start()).toEqual({ ok: false, error: 'path-too-long' });
  });
});
