import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import Module, { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * What an AI client is told about the lock, over the real socket, by the real main.cjs. The lock state agent
 * access relies on must be the guarded PIN state (electron/pinGuard.cjs): never the presence of a file, and
 * never the state of an account the app is no longer open with.
 */

const require = createRequire(import.meta.url);
type Reply = Record<string, any>;
type Harness = { invoke: (channel: string, payload?: unknown, ...rest: unknown[]) => Promise<Reply>; dispose: () => void };
type Gate = { boot: () => void; reportLocked: () => void; onSessionOrRendererReset: () => void; getState: () => { pinEnabled: boolean } };
const { loadMain } = require('./testing/mainHarness.cjs') as { loadMain: (main: string, options: object) => Harness };
const { startAgentTrial } = require('./agentAccess/trial.cjs') as {
  startAgentTrial: (deps: object) => Promise<{ ok: boolean; file: string; stop: () => void }>;
};

const EMAIL = 'pin@example.com';
const PASSWORD = 'account-password-1';
const PIN = '2468';

let dir: string;
let sealKey: Buffer;
let cleanup: (() => void)[];

const safeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (text: string) => {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', sealKey, iv);
    const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), body]);
  },
  decryptString: (bytes: Buffer) => {
    const d = crypto.createDecipheriv('aes-256-gcm', sealKey, bytes.subarray(0, 12));
    d.setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([d.update(bytes.subarray(28)), d.final()]).toString('utf8');
  },
};

/** Starts the app and an AI client connected to it. `ask` is what the client is told. */
async function start() {
  const loader = Module as unknown as { _load: (request: string, ...rest: unknown[]) => any };
  const load = loader._load;
  let gate: Gate | undefined;
  loader._load = function capture(this: unknown, request: string, ...rest: unknown[]) {
    const loaded = load.call(this, request, ...rest);
    if (request !== './lockGate.cjs') return loaded;
    return { ...loaded, createLockGate: (deps: unknown) => (gate = loaded.createLockGate(deps)) };
  };
  let h: Harness;
  try {
    h = loadMain(path.join(__dirname, 'main.cjs'), { userDataDir: dir, safeStorage });
  } finally {
    loader._load = load;
  }
  const lock = gate!;
  // As app.whenReady does, in this order.
  lock.boot();
  const agentDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cad-agent-'));
  const trial = await startAgentTrial({
    rootDir: path.join(agentDir, 'a'),
    helperPath: '/x/cadence-agent',
    version: '1.0.0',
    getLockState: () => lock.getState(),
    log: () => undefined,
  });
  const child = spawn(process.execPath, [path.join(__dirname, 'agentAccess/testing/referenceHelper.cjs'), 'mcp', trial.file]);
  cleanup.push(() => {
    child.kill();
    trial.stop();
    h.dispose();
    fs.rmSync(agentDir, { recursive: true, force: true });
  });
  let buffer = '';
  let id = 0;
  const waiting = new Map<number, (v: Reply) => void>();
  child.stdout.on('data', (chunk) => {
    buffer += String(chunk);
    for (let nl = buffer.indexOf('\n'); nl !== -1; nl = buffer.indexOf('\n')) {
      const message = JSON.parse(buffer.slice(0, nl)) as Reply;
      buffer = buffer.slice(nl + 1);
      waiting.get(message.id)?.(message);
    }
  });
  const request = (method: string, params: unknown) =>
    new Promise<Reply>((resolve) => {
      id += 1;
      waiting.set(id, resolve);
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  await request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
  const ask = async () => {
    const r = await request('tools/call', { name: 'cadence_status', arguments: {} });
    return (r.result.content[0].text as string).replace('Cadence 1.0.0 is running and ', '').replace('.', '');
  };
  return { h, lock, ask };
}

const at = (name: string) => path.join(dir, name);
const unlock = (h: Harness, pin = PIN) => h.invoke('auth:verify', { pin });

async function signUp(h: Harness, email = EMAIL, password = PASSWORD) {
  const reg = await h.invoke('account:register', { email, password });
  const uid = reg.user.id as string;
  const note = { id: `n-${email}`, title: 'Private', body: 'b', createdAt: '2026-01-10T10:00:00.000Z', updatedAt: '2026-01-10T10:00:00.000Z' };
  const data = { version: 3, people: [], teams: [], items: [], todoGroups: [], todoItems: [], notes: [note], noteGroups: [] };
  expect(await h.invoke('data:save', data, uid, undefined)).toMatchObject({ ok: true });
  return { uid, codes: reg.recoveryCodes as string[] };
}

/** An account with a PIN on disk, and the app started again. */
async function restarted() {
  const first = await start();
  const account = await signUp(first.h);
  expect((await first.h.invoke('auth:setPin', { pin: PIN })).ok).toBe(true);
  const app = await start();
  await app.h.invoke('account:session');
  return { ...app, ...account };
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-agent-pin-'));
  sealKey = crypto.randomBytes(32);
  cleanup = [];
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  for (const fn of cleanup.reverse()) fn();
  fs.rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe.skipIf(process.platform === 'win32')('an agent and the PIN lock', () => {
  it('follows the lock: locked at start, open after the right PIN, locked again on Lock now and on a reload', async () => {
    const { h, lock, ask } = await restarted();
    expect(await ask()).toBe('locked');
    await unlock(h, '1111');
    expect(await ask()).toBe('locked');
    await unlock(h);
    expect(await ask()).toBe('unlocked');
    lock.reportLocked();
    expect(await ask()).toBe('locked');
    await unlock(h);
    lock.onSessionOrRendererReset();
    expect(await ask()).toBe('locked');
  });

  it.each([
    ['missing', () => fs.rmSync(at('auth-lock.json'))],
    ['damaged', () => fs.writeFileSync(at('auth-lock.json'), '{')],
  ])('stays locked when the PIN file is %s, before a start and while running', async (_name, change) => {
    const running = await restarted();
    change();
    const next = await start();
    await next.h.invoke('account:session');
    for (const { h, lock, ask } of [running, next]) {
      await h.invoke('auth:status');
      expect(await ask()).toBe('locked');
      // Agent access needs to know that a PIN is set, not that a file is there.
      expect(lock.getState().pinEnabled).toBe(true);
      await unlock(h);
      expect(await ask()).toBe('unlocked');
    }
  });

  it('is told "signed out" after a sign-out, and "locked" after the next sign-in', async () => {
    const { h, ask } = await restarted();
    await unlock(h);
    await h.invoke('account:logout');
    expect(await ask()).toBe('signed out');
    expect((await h.invoke('account:login', { email: EMAIL, password: PASSWORD })).ok).toBe(true);
    expect(await ask()).toBe('locked');
    await unlock(h);
    expect(await ask()).toBe('unlocked');
  });

  it('an unlocked app never vouches for an account that only the session file names', async () => {
    const { h, uid, ask } = await restarted();
    await unlock(h);
    fs.writeFileSync(at('cadence-session.json'), JSON.stringify({ userId: '99999999-aaaa-bbbb-cccc-000000000000' }));
    expect(await ask()).toBe('signed out');
    fs.writeFileSync(at('cadence-session.json'), JSON.stringify({ userId: uid }));
    expect(await ask()).toBe('unlocked');
  });

  it('switching to another account locks until that account is unlocked', async () => {
    const first = await start();
    await signUp(first.h, 'other@example.com', 'other-password-1');
    await signUp(first.h);
    await first.h.invoke('auth:setPin', { pin: PIN });
    const { h, ask } = await start();
    await h.invoke('account:session');
    await unlock(h);
    expect((await h.invoke('account:login', { email: 'other@example.com', password: 'other-password-1' })).ok).toBe(true);
    expect(await ask()).toBe('locked');
    await unlock(h);
    expect(await ask()).toBe('unlocked');
  });

  it('a password change and a restore keep it open; recovery codes on the lock screen do not open it', async () => {
    const { h, lock, codes, ask } = await restarted();
    expect((await h.invoke('account:recoverWithCodes', { email: EMAIL, codes, newPassword: 'new-password-22' })).ok).toBe(true);
    expect(await ask()).toBe('locked');
    await unlock(h);
    expect((await h.invoke('account:changePassword', { oldPassword: 'new-password-22', newPassword: 'new-password-33' })).ok).toBe(true);
    expect(await ask()).toBe('unlocked');
    const { backups } = await h.invoke('data:listSources');
    expect((await h.invoke('data:restoreFromSource', { filePath: backups[0].path })).ok).toBe(true);
    expect(await ask()).toBe('unlocked');
    lock.reportLocked();
    expect((await h.invoke('data:restoreFromSource', { filePath: backups[0].path })).ok).toBe(true);
    expect(await ask()).toBe('locked');
  });

  it('removing the PIN is visible, so access that requires a PIN can close', async () => {
    const { h, lock } = await restarted();
    expect((await h.invoke('auth:resetWithAccountPassword', { password: PASSWORD })).ok).toBe(true);
    expect(lock.getState()).toMatchObject({ pinEnabled: false, contentAllowed: true });
  });
});
