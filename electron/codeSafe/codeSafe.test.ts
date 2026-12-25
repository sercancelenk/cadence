import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Recovery codes kept on this Mac, driven through the real main.cjs. The Secure Enclave is played by `fakeHelper`:
 * it gives a secret back only while `mac.confirms` is true, the way macOS does after Touch ID or the password.
 */

const require = createRequire(import.meta.url);
const Module = require('node:module') as { _load: (request: string, ...rest: unknown[]) => unknown };
type Reply = Record<string, unknown> & { ok?: boolean };
type Harness = { invoke: (channel: string, payload?: unknown, ...rest: unknown[]) => Promise<Reply>; dispose: () => void; listeners: Map<string, () => void> };
const { loadMain } = require('../testing/mainHarness.cjs') as { loadMain: (main: string, options: object) => Harness };
const { createCodeSafe, runHelper } = require('./codeSafe.cjs') as {
  createCodeSafe: (deps: object) => { available: () => Promise<boolean> };
  runHelper: (file: string, command: string, request: object | null, timeoutMs: number) => Promise<Reply>;
};
const MAIN = path.join(__dirname, '..', 'main.cjs');
const EMAIL = 'safe@example.com';
const PASSWORD = 'account-password-1';
const NEW_PASSWORD = 'account-password-2';

type Request = { secret: string; context: string; key: string; box: string; reason: string };
let dir: string;
let open: Harness[];
let mac: { available: boolean; confirms: boolean; asked: string[]; keys: Map<string, { secret: string; context: string }>; beforeAnswer: (() => Promise<unknown>) | null };

async function fakeHelper(_file: string, command: string, request: Request) {
  if (command === 'status') return { ok: true, available: mac.available };
  if (command === 'seal') {
    const key = `key-${mac.keys.size}`;
    mac.keys.set(key, { secret: request.secret, context: request.context });
    return { ok: true, key, epk: 'epk', box: 'box' };
  }
  mac.asked.push(request.reason);
  await mac.beforeAnswer?.();
  if (!mac.confirms) return { ok: false, reason: 'canceled' };
  const kept = mac.keys.get(request.key);
  return kept && kept.context === request.context ? { ok: true, secret: kept.secret } : { ok: false, reason: 'failed' };
}

function start() {
  const load = Module._load;
  Module._load = function patched(request, ...rest) {
    const mod = load.call(this, request, ...rest) as { createCodeSafe: (deps: object) => unknown };
    if (request !== './codeSafe/codeSafe.cjs') return mod;
    const fakeFs = { ...fs, existsSync: (p: string) => p.endsWith('cadence-keysafe') || fs.existsSync(p) };
    return { ...mod, createCodeSafe: (deps: object) => mod.createCodeSafe({ ...deps, fs: fakeFs, platform: 'darwin', run: fakeHelper }) };
  };
  try {
    const h = loadMain(MAIN, { userDataDir: dir });
    open.push(h);
    return h;
  } finally {
    Module._load = load;
  }
}

const safeFile = (uid: string) => path.join(dir, `cadence-codesafe-${uid}.json`);
const keptFor = async (h: Harness) => (await h.invoke('account:getRecoveryStatus')).keptOnThisMac;
const signIn = (h: Harness, password: string, email = EMAIL) => h.invoke('account:login', { email, password });
const titles = async (h: Harness) => ((await h.invoke('data:load')) as { notes?: { title: string }[] } | null)?.notes?.map((n) => n.title);
const recover = (h: Harness, email = EMAIL) => h.invoke('account:recoverWithKeptCodes', { email, newPassword: NEW_PASSWORD });

async function signUp(h: Harness, email = EMAIL) {
  const reg = await h.invoke('account:register', { email, password: PASSWORD });
  const uid = (reg.user as { id: string }).id;
  const note = { id: `n-${email}`, title: `Note of ${email}`, body: 'b', createdAt: '2026-01-10T10:00:00.000Z', updatedAt: '2026-01-10T10:00:00.000Z' };
  await h.invoke('data:save', { version: 3, people: [], teams: [], items: [], todoGroups: [], todoItems: [], notes: [note], noteGroups: [] }, uid, undefined);
  return { uid, codes: reg.recoveryCodes as string[] };
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-safe-'));
  open = [];
  mac = { available: true, confirms: true, asked: [], keys: new Map(), beforeAnswer: null };
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  for (const h of open) h.dispose();
  fs.rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe('recovery codes kept on this Mac', () => {
  it('reset a forgotten password after macOS confirms, with every note, and are gone afterwards', async () => {
    const h = start();
    const { uid, codes } = await signUp(h);
    expect(await h.invoke('account:keepCodes', { codes })).toEqual({ ok: true });
    expect(fs.readFileSync(safeFile(uid), 'utf8')).not.toContain(codes[0]);
    await h.invoke('account:logout');

    const later = start();
    expect(await later.invoke('account:hasKeptCodes')).toEqual({ kept: true });
    const r = await recover(later);
    expect(r).toMatchObject({ ok: true, needsRecoverySetup: true });
    expect(JSON.stringify(r)).not.toContain(codes[0]);
    expect(mac.asked.at(-1)).toContain(EMAIL);
    expect(await titles(later)).toEqual([`Note of ${EMAIL}`]);
    expect(fs.existsSync(safeFile(uid))).toBe(false);
    await later.invoke('account:logout');
    expect((await signIn(later, PASSWORD)).ok).toBe(false);
    expect((await signIn(later, NEW_PASSWORD)).ok).toBe(true);
  });

  it('change nothing when macOS does not confirm, and the PIN stays on', async () => {
    const h = start();
    const { codes } = await signUp(h);
    await h.invoke('account:keepCodes', { codes });
    expect((await h.invoke('auth:setPin', { pin: '2468', accountPassword: PASSWORD })).ok).toBe(true);
    mac.confirms = false;
    expect(await recover(h)).toMatchObject({ ok: false, error: expect.stringContaining('Nothing was changed') });
    expect((await h.invoke('auth:status')).enabled).toBe(true);
    expect((await h.invoke('account:verifyPassword', { password: PASSWORD })).ok).toBe(true);
    expect(await keptFor(h)).toBe(true);
  });

  it('never come from memory: macOS is asked for every reset, right after they were kept too', async () => {
    const h = start();
    const { codes } = await signUp(h);
    await h.invoke('account:keepCodes', { codes });
    expect(mac.asked).toHaveLength(1);
    mac.confirms = false;
    for (let n = 2; n <= 3; n += 1) {
      expect((await recover(h)).ok).toBe(false);
      expect(mac.asked).toHaveLength(n);
    }
    mac.confirms = true;
    expect((await recover(h)).ok).toBe(true);
    expect(mac.asked).toHaveLength(4);
  });

  it('are not said to be kept when this Mac could not give them back', async () => {
    const h = start();
    const { uid, codes } = await signUp(h);
    mac.confirms = false;
    expect((await h.invoke('account:keepCodes', { codes })).ok).toBe(false);
    expect(fs.existsSync(safeFile(uid))).toBe(false);
  });

  it('are refused when they are not the codes of this account', async () => {
    const h = start();
    await signUp(h);
    const wrong = Array.from({ length: 8 }, (_, i) => `AAAA-BBBB-CCCC-DDD${i + 2}`);
    expect((await h.invoke('account:keepCodes', { codes: wrong })).ok).toBe(false);
    expect(mac.keys.size).toBe(0);
  });

  it('for an existing user: new codes replace the kept ones only once they are confirmed', async () => {
    const h = start();
    const { uid, codes } = await signUp(h);
    await h.invoke('account:keepCodes', { codes });
    const before = fs.readFileSync(safeFile(uid), 'utf8');

    const fresh = (await h.invoke('account:setupRecovery', { password: PASSWORD })).recoveryCodes as string[];
    expect((await h.invoke('account:keepCodes', { codes: fresh })).ok).toBe(true);
    expect(fs.readFileSync(safeFile(uid), 'utf8')).toBe(before);
    expect(await keptFor(h)).toBe(true);

    expect(await h.invoke('account:confirmRecoverySetup')).toMatchObject({ ok: true, keptOnThisMac: true });
    expect(fs.readFileSync(safeFile(uid), 'utf8')).not.toBe(before);
    expect(await recover(h)).toMatchObject({ ok: true });
  });

  it('go away when new codes are confirmed without keeping them, and when the user removes them', async () => {
    const h = start();
    const { uid, codes } = await signUp(h);
    await h.invoke('account:keepCodes', { codes });
    await h.invoke('account:setupRecovery', { password: PASSWORD });
    await h.invoke('account:confirmRecoverySetup');
    expect(fs.existsSync(safeFile(uid))).toBe(false);

    const again = (await h.invoke('account:setupRecovery', { password: PASSWORD })).recoveryCodes as string[];
    await h.invoke('account:keepCodes', { codes: again });
    await h.invoke('account:confirmRecoverySetup');
    expect(await keptFor(h)).toBe(true);
    // The app asks this when it opens; until the lock is known to be open, nothing is removed.
    expect((await h.invoke('account:forgetKeptCodes')).ok).toBe(false);
    await h.invoke('auth:status');
    expect(await h.invoke('account:forgetKeptCodes')).toEqual({ ok: true });
    expect(await keptFor(h)).toBe(false);
    // The codes themselves still work.
    expect((await h.invoke('account:recoverWithCodes', { email: EMAIL, codes: again, newPassword: NEW_PASSWORD })).ok).toBe(true);
  });

  it('stop counting after a password change, even if the old file comes back', async () => {
    const h = start();
    const { uid, codes } = await signUp(h);
    await h.invoke('account:keepCodes', { codes });
    const old = fs.readFileSync(safeFile(uid));
    expect((await h.invoke('account:changePassword', { oldPassword: PASSWORD, newPassword: NEW_PASSWORD })).ok).toBe(true);
    expect(fs.existsSync(safeFile(uid))).toBe(false);
    fs.writeFileSync(safeFile(uid), old);
    expect(await keptFor(h)).toBe(false);
    const asked = mac.asked.length;
    expect((await recover(h)).ok).toBe(false);
    expect(mac.asked).toHaveLength(asked);
  });

  describe('new codes that were still waiting when the password changed', () => {
    const waiting = async (h: Harness) => {
      const { uid } = await signUp(h);
      const fresh = (await h.invoke('account:setupRecovery', { password: PASSWORD })).recoveryCodes as string[];
      expect((await h.invoke('account:keepCodes', { codes: fresh })).ok).toBe(true);
      return { uid, fresh };
    };
    const change = (h: Harness) => h.invoke('account:changePassword', { oldPassword: PASSWORD, newPassword: NEW_PASSWORD });

    it('are not saved as if they worked, and a new set works', async () => {
      const h = start();
      const { uid, fresh } = await waiting(h);
      expect((await change(h)).ok).toBe(true);

      expect(await h.invoke('account:confirmRecoverySetup')).toMatchObject({ ok: false, outdated: true, error: expect.stringContaining('Create a new set') });
      expect(await h.invoke('account:getRecoveryStatus')).toMatchObject({ configured: false, keptOnThisMac: false });
      expect((await h.invoke('account:keepCodes', { codes: fresh })).ok).toBe(false);
      expect(fs.existsSync(safeFile(uid))).toBe(false);

      const next = (await h.invoke('account:setupRecovery', { password: NEW_PASSWORD })).recoveryCodes as string[];
      expect(await h.invoke('account:confirmRecoverySetup')).toMatchObject({ ok: true });
      const third = 'third-password-3';
      expect(await h.invoke('account:recoverWithCodes', { email: EMAIL, codes: next, newPassword: third })).toMatchObject({ ok: true });
      expect(await titles(h)).toEqual([`Note of ${EMAIL}`]);
    });

    it('are not kept on this Mac when it changed while macOS was asking', async () => {
      const h = start();
      const { uid } = await signUp(h);
      const fresh = (await h.invoke('account:setupRecovery', { password: PASSWORD })).recoveryCodes as string[];
      mac.beforeAnswer = () => change(h);
      expect((await h.invoke('account:keepCodes', { codes: fresh })).ok).toBe(false);
      expect(fs.existsSync(safeFile(uid))).toBe(false);
    });

    it('are not saved after a reset with the earlier codes either', async () => {
      const h = start();
      const { codes } = await signUp(h);
      await h.invoke('account:setupRecovery', { password: PASSWORD });
      expect((await h.invoke('account:recoverWithCodes', { email: EMAIL, codes, newPassword: NEW_PASSWORD })).ok).toBe(true);
      expect(await h.invoke('account:confirmRecoverySetup')).toMatchObject({ ok: false, outdated: true });
    });

    it('stay good when the password change failed', async () => {
      const h = start();
      const { fresh } = await waiting(h);
      expect((await h.invoke('account:changePassword', { oldPassword: 'wrong-password', newPassword: NEW_PASSWORD })).ok).toBe(false);
      expect(await h.invoke('account:confirmRecoverySetup')).toMatchObject({ ok: true, keptOnThisMac: true });
      expect((await h.invoke('account:recoverWithCodes', { email: EMAIL, codes: fresh, newPassword: NEW_PASSWORD })).ok).toBe(true);
    });
  });

  it('confirmed new codes replace the earlier ones in the key salt record too, and a password change clears it', async () => {
    const h = start();
    const { uid } = await signUp(h);
    const saltFile = () => JSON.parse(fs.readFileSync(path.join(dir, 'key-salts', `${uid}.json`), 'utf8')) as { salts: { salt: string; recoveryEnvelope?: { ctB64: string } }[] };
    const account = () => (JSON.parse(fs.readFileSync(path.join(dir, 'cadence-accounts.json'), 'utf8')) as { users: { encSalt: string; recoveryEnvelope?: { ctB64: string } }[] }).users[0]!;
    const first = account().recoveryEnvelope!.ctB64;
    expect(saltFile().salts.map((s) => s.recoveryEnvelope?.ctB64)).toEqual([first]);

    const fresh = (await h.invoke('account:setupRecovery', { password: PASSWORD })).recoveryCodes as string[];
    await h.invoke('account:keepCodes', { codes: fresh });
    await h.invoke('account:confirmRecoverySetup');
    expect(account().recoveryEnvelope!.ctB64).not.toBe(first);
    expect(saltFile().salts.map((s) => s.recoveryEnvelope?.ctB64)).toEqual([account().recoveryEnvelope!.ctB64]);
    expect(fs.readFileSync(path.join(dir, 'key-salts', `${uid}.json`), 'utf8')).not.toContain(first);

    // The kept codes reset the password; nothing of the earlier key stays on record.
    expect(await recover(h)).toMatchObject({ ok: true });
    expect(saltFile().salts).toMatchObject([{ salt: account().encSalt }]);
    expect(saltFile().salts[0]).not.toHaveProperty('recoveryEnvelope');
    expect(fs.existsSync(safeFile(uid))).toBe(false);
  });

  it('of one account never open another', async () => {
    const h = start();
    const a = await signUp(h, 'a@example.com');
    await h.invoke('account:keepCodes', { codes: a.codes });
    await h.invoke('account:logout');
    const b = await signUp(h, 'b@example.com');
    fs.copyFileSync(safeFile(a.uid), safeFile(b.uid));
    expect(await recover(h, 'b@example.com')).toMatchObject({ ok: false, error: expect.stringContaining('keeps no recovery codes') });
  });

  it('are dropped when the codes were replaced while macOS was asking', async () => {
    const h = start();
    const { uid } = await signUp(h);
    const first = (await h.invoke('account:setupRecovery', { password: PASSWORD })).recoveryCodes as string[];
    mac.beforeAnswer = () => h.invoke('account:setupRecovery', { password: PASSWORD });
    expect((await h.invoke('account:keepCodes', { codes: first })).ok).toBe(false);
    expect(fs.existsSync(safeFile(uid))).toBe(false);
  });

  it('are kept when they were confirmed while macOS was asking', async () => {
    const h = start();
    await signUp(h);
    const fresh = (await h.invoke('account:setupRecovery', { password: PASSWORD })).recoveryCodes as string[];
    mac.beforeAnswer = () => h.invoke('account:confirmRecoverySetup');
    expect(await h.invoke('account:keepCodes', { codes: fresh })).toEqual({ ok: true });
    expect(await keptFor(h)).toBe(true);
  });

  it.each<[string, (h: Harness, uid: string) => Promise<unknown>]>([
    ['someone signed in', (h) => signIn(h, PASSWORD)],
    ['another account signed in', (h) => signIn(h, PASSWORD, 'other@example.com')],
  ])('reset nothing when %s while macOS was asking', async (_what, meanwhile) => {
    const h = start();
    await signUp(h, 'other@example.com');
    await h.invoke('account:logout');
    const { uid, codes } = await signUp(h);
    await h.invoke('account:keepCodes', { codes });
    await h.invoke('account:logout');
    mac.beforeAnswer = () => meanwhile(h, uid);
    expect(await recover(h)).toMatchObject({ ok: false, error: expect.stringContaining('nothing was changed') });
    mac.beforeAnswer = null;
    await h.invoke('account:logout');
    expect((await signIn(h, PASSWORD)).ok).toBe(true);
    expect(await titles(h)).toEqual([`Note of ${EMAIL}`]);
  });

  it('reset nothing when the app was unlocked or saved while macOS was asking', async () => {
    const h = start();
    const { uid, codes } = await signUp(h);
    await h.invoke('account:keepCodes', { codes });
    const workspace = (await h.invoke('data:load')) as { notes: { title: string }[] };
    workspace.notes[0]!.title = 'Typed meanwhile';
    mac.beforeAnswer = () => h.invoke('data:save', workspace, uid, undefined);
    expect((await recover(h)).ok).toBe(false);
    expect(await titles(h)).toEqual(['Typed meanwhile']);

    await h.invoke('auth:setPin', { pin: '2468', accountPassword: PASSWORD });
    h.listeners.get('auth:reportLocked')!();
    mac.beforeAnswer = () => h.invoke('auth:verify', { pin: '2468' });
    expect((await recover(h)).ok).toBe(false);
    expect((await h.invoke('account:verifyPassword', { password: PASSWORD })).ok).toBe(true);
  });

  it('are not offered without a Secure Enclave', async () => {
    mac.available = false;
    const h = start();
    const { codes } = await signUp(h);
    expect((await h.invoke('account:getRecoveryStatus')).canKeep).toBe(false);
    expect((await h.invoke('account:keepCodes', { codes })).ok).toBe(false);
  });

  it('a damaged file is the same as none', async () => {
    const h = start();
    const { uid } = await signUp(h);
    for (const text of ['', '{', '[]', 'null', '{"v":2}']) {
      fs.writeFileSync(safeFile(uid), text);
      expect(await keptFor(h)).toBe(false);
    }
  });
});

describe('runHelper', () => {
  function script(body: string) {
    const file = path.join(dir, 'helper');
    fs.writeFileSync(file, `#!${process.execPath}\n${body}`, { mode: 0o755 });
    return file;
  }

  it('sends the request over stdin only, with an empty environment', async () => {
    const file = script(`let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.stringify({ok:true,argv:process.argv.slice(2),got:JSON.parse(s),home:process.env.HOME??null})))`);
    expect(await runHelper(file, 'seal', { secret: 'x' }, 10_000)).toEqual({ ok: true, argv: ['seal'], got: { secret: 'x' }, home: null });
  });

  it.each([
    ['prints nothing', '', 'failed'],
    ['prints something else', 'console.log("hello")', 'failed'],
    ['never answers', 'setInterval(()=>{},1000)', 'timeout'],
  ])('a helper that %s is a failure, not a hang', async (_what, body, reason) => {
    expect(await runHelper(script(body), 'open', {}, reason === 'timeout' ? 300 : 10_000)).toEqual({ ok: false, reason });
  });

  it('a helper that was never built turns the option off, without starting anything', async () => {
    const run = vi.fn();
    const safe = createCodeSafe({
      fs, platform: 'darwin', helperPath: () => path.join(dir, 'nope'), fileFor: () => path.join(dir, 'none.json'), writeFile: () => ({ ok: true }), run,
    });
    expect(await safe.available()).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });

  it('a missing helper is a failure', async () => {
    expect(await runHelper(path.join(dir, 'nope'), 'status', null, 10_000)).toEqual({ ok: false, reason: 'failed' });
  });
});
