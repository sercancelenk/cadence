import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The PIN lock against files that go missing, get damaged or are replaced, and the ways back in. Drives the real
 * main.cjs with a stand-in keychain; `start()` on the same folder is an app restart.
 */

const require = createRequire(import.meta.url);
type Reply = Record<string, unknown> & { ok?: boolean };
type Harness = { invoke: (channel: string, payload?: unknown, ...rest: unknown[]) => Promise<Reply>; dispose: () => void };
const { loadMain } = require('./testing/mainHarness.cjs') as { loadMain: (main: string, options: object) => Harness };
const MAIN = path.join(__dirname, 'main.cjs');

const EMAIL = 'pin@example.com';
const PASSWORD = 'account-password-1';
const PIN = '2468';

/** Like the OS keychain: opens only what it sealed, and only while `state.key` is the same. */
function fakeKeychain() {
  const state = { key: crypto.randomBytes(32), available: true, failWrites: false };
  return {
    state,
    isEncryptionAvailable: () => state.available,
    encryptString: (text: string) => {
      if (state.failWrites) throw new Error('keychain is locked');
      const iv = crypto.randomBytes(12);
      const c = crypto.createCipheriv('aes-256-gcm', state.key, iv);
      const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
      return Buffer.concat([iv, c.getAuthTag(), body]);
    },
    decryptString: (bytes: Buffer) => {
      const d = crypto.createDecipheriv('aes-256-gcm', state.key, bytes.subarray(0, 12));
      d.setAuthTag(bytes.subarray(12, 28));
      return Buffer.concat([d.update(bytes.subarray(28)), d.final()]).toString('utf8');
    },
  };
}

let dir: string;
let keychain: ReturnType<typeof fakeKeychain>;
let open: Harness[];

const at = (name: string) => path.join(dir, name);
const has = (name: string) => fs.existsSync(at(name));
const pinFile = 'auth-lock.json';
const plain = (uid: string) => `cadence-keycache-${uid}.bin`;
const sealed = (uid: string) => `cadence-pinseal-${uid}.bin`;

function start() {
  const h = loadMain(MAIN, { userDataDir: dir, safeStorage: keychain });
  open.push(h);
  return h;
}

function pinRecord(pin: string) {
  const salt = crypto.randomBytes(16).toString('hex');
  return { salt, hash: crypto.scryptSync(pin, Buffer.from(salt, 'hex'), 64).toString('hex') };
}

async function signUp(h: Harness, email = EMAIL, password = PASSWORD) {
  const reg = await h.invoke('account:register', { email, password });
  expect(reg.ok).toBe(true);
  const uid = (reg.user as { id: string }).id;
  const note = { id: `note-${email}`, title: 'Private', body: 'body', createdAt: '2026-01-10T10:00:00.000Z', updatedAt: '2026-01-10T10:00:00.000Z' };
  expect(await h.invoke('data:save', { version: 3, people: [], teams: [], items: [], todoGroups: [], todoItems: [], notes: [note], noteGroups: [] }, uid, undefined)).toMatchObject({ ok: true });
  return { uid, codes: reg.recoveryCodes as string[] };
}

/** An account with a PIN, as the app leaves it when it quits. */
async function withPin() {
  const h = start();
  const account = await signUp(h);
  expect((await h.invoke('auth:setPin', { pin: PIN, accountPassword: PASSWORD })).ok).toBe(true);
  return { h, ...account };
}

const enabled = async (h: Harness) => (await h.invoke('auth:status')).enabled;
const unlock = async (h: Harness, pin = PIN) => (await h.invoke('auth:verify', { pin })).ok;
const reset = async (h: Harness, password = PASSWORD) => (await h.invoke('auth:resetWithAccountPassword', { password })).ok;
const resumed = async (h: Harness) => !!(await h.invoke('account:session')).user;
const titles = async (h: Harness) => ((await h.invoke('data:load')) as { notes?: { title: string }[] } | null)?.notes?.map((n) => n.title);
const editAccount = (uid: string, patch: object) => {
  const file = at('cadence-accounts.json');
  const accounts = JSON.parse(fs.readFileSync(file, 'utf8')) as { users: { id: string }[] };
  fs.writeFileSync(file, JSON.stringify({ users: accounts.users.map((u) => (u.id === uid ? { ...u, ...patch } : u)) }));
};

/** Undo the sealing: the folder as a build from before sealed records leaves it. */
function asOlderBuildLeavesIt(uid: string) {
  const o = JSON.parse(keychain.decryptString(fs.readFileSync(at(sealed(uid))))) as { key: string };
  fs.writeFileSync(at(plain(uid)), keychain.encryptString(o.key));
  fs.rmSync(at(sealed(uid)));
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-pin-'));
  keychain = fakeKeychain();
  open = [];
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  for (const h of open) h.dispose();
  fs.rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe('the PIN stays on when its file does not', () => {
  const tamper: [string, () => void][] = [
    ['missing', () => fs.rmSync(at(pinFile))],
    ['empty', () => fs.writeFileSync(at(pinFile), '')],
    ['damaged', () => fs.writeFileSync(at(pinFile), '{"salt":')],
    ['without a PIN in it', () => fs.writeFileSync(at(pinFile), '{}')],
    ['replaced with another PIN', () => fs.writeFileSync(at(pinFile), JSON.stringify(pinRecord('1111')))],
    ['replaced by a folder', () => { fs.rmSync(at(pinFile)); fs.mkdirSync(at(pinFile)); }],
  ];

  it.each(tamper)('after a restart: %s', async (_name, change) => {
    await withPin();
    change();
    const h = start();
    expect(await resumed(h)).toBe(true);
    expect(await enabled(h)).toBe(true);
    expect(await unlock(h, '1111')).toBe(false);
    expect(await unlock(h)).toBe(true);
    expect(await titles(h)).toEqual(['Private']);
  });

  it.each(tamper)('while the app is running: %s', async (_name, change) => {
    const { h } = await withPin();
    change();
    expect(await enabled(h)).toBe(true);
    expect(await unlock(h, '1111')).toBe(false);
    expect((await h.invoke('auth:clear', { pin: '1111' })).ok).toBe(false);
    expect((await h.invoke('auth:setPin', { pin: '1111', accountPassword: PASSWORD })).ok).toBe(false);
    expect(await unlock(h)).toBe(true);
  });

  it('a first PIN needs the account password, with an attempt limit that never blocks a PIN reset', async () => {
    const h = start();
    await signUp(h);
    expect(await h.invoke('auth:setPin', { pin: PIN })).toMatchObject({ ok: false });
    expect(await h.invoke('auth:setPin', { pin: PIN, accountPassword: 'wrong' })).toMatchObject({ ok: false });
    expect(await enabled(h)).toBe(false);
    let last: { lockedOut?: boolean } = {};
    for (let i = 0; i < 20 && !last.lockedOut; i += 1) last = await h.invoke('auth:setPin', { pin: PIN, accountPassword: 'wrong' });
    expect(last.lockedOut).toBe(true);
    expect((await h.invoke('auth:setPin', { pin: PIN, accountPassword: PASSWORD })).ok).toBe(false);
    expect(await enabled(h)).toBe(false);
    expect(await reset(h)).toBe(true);
    // The notes stay open meanwhile: no PIN, no lock.
    expect(await titles(h)).toEqual(['Private']);
  });

  it('after a reset, a new PIN can be set with the account password', async () => {
    await withPin();
    const h = start();
    await resumed(h);
    expect(await reset(h)).toBe(true);
    expect((await h.invoke('auth:setPin', { pin: '9999' })).ok).toBe(false);
    expect((await h.invoke('auth:setPin', { pin: '9999', accountPassword: PASSWORD })).ok).toBe(true);
    expect(await unlock(h, '9999')).toBe(true);
    expect(await titles(h)).toEqual(['Private']);
  });

  it('writes the PIN file again after the right PIN, for older versions', async () => {
    await withPin();
    const original = fs.readFileSync(at(pinFile), 'utf8');
    fs.rmSync(at(pinFile));
    const h = start();
    await resumed(h);
    expect(await unlock(h, '1111')).toBe(false);
    expect(has(pinFile)).toBe(false);
    await unlock(h);
    expect(fs.readFileSync(at(pinFile), 'utf8')).toBe(original);
  });

  it('says so when the PIN file holds a different PIN', async () => {
    await withPin();
    expect((await start().invoke('auth:status')).pinFileChanged).toBe(false);
    fs.writeFileSync(at(pinFile), JSON.stringify(pinRecord('1111')));
    expect((await start().invoke('auth:status')).pinFileChanged).toBe(true);
    // Also after an older version removed the PIN: the lock is still there, so the user is told why.
    fs.rmSync(at(pinFile));
    expect((await start().invoke('auth:status')).pinFileChanged).toBe(true);
  });

  it.each(['missing', 'damaged'])('asks for the account password when the sealed record is %s too', async (how) => {
    const { uid } = await withPin();
    fs.rmSync(at(pinFile));
    if (how === 'missing') fs.rmSync(at(sealed(uid)));
    else fs.writeFileSync(at(sealed(uid)), 'garbage');
    const h = start();
    expect(await h.invoke('account:session')).toMatchObject({ user: null, requiresAuth: true });
    expect(await titles(h)).toBeUndefined();
    expect((await h.invoke('account:login', { email: EMAIL, password: PASSWORD })).ok).toBe(true);
    // The password was just given: no second lock in front of the notes.
    expect(await enabled(h)).toBe(false);
    expect(await titles(h)).toEqual(['Private']);
  });

  it("does not accept another account's sealed record", async () => {
    const { h, uid } = await withPin();
    await h.invoke('account:logout');
    const other = await signUp(h, 'other@example.com', 'other-password-1');
    fs.copyFileSync(at(sealed(other.uid)), at(sealed(uid)));
    fs.writeFileSync(at('cadence-session.json'), JSON.stringify({ userId: uid }));
    expect(await start().invoke('account:session')).toMatchObject({ user: null, requiresAuth: true });
  });
});

describe('the account password on the lock screen', () => {
  it('removes the PIN for good and keeps the user signed in', async () => {
    const { uid } = await withPin();
    fs.rmSync(at(pinFile));
    const h = start();
    await resumed(h);
    expect(await reset(h, 'wrong-password-1')).toBe(false);
    expect(await enabled(h)).toBe(true);
    expect(await reset(h)).toBe(true);
    expect(await enabled(h)).toBe(false);
    expect([has(pinFile), has(sealed(uid)), has(plain(uid))]).toEqual([false, false, true]);
    const next = start();
    expect(await resumed(next)).toBe(true);
    expect(await enabled(next)).toBe(false);
    expect(await titles(next)).toEqual(['Private']);
  });

  it('must open the data, not only match the hash in the accounts file', async () => {
    const { uid } = await withPin();
    editAccount(uid, pinRecord('forged-password'));
    const h = start();
    await resumed(h);
    expect(await reset(h, 'forged-password')).toBe(false);
    expect(await enabled(h)).toBe(true);
  });

  it('does not lift the lock of an account that is open while the session file names another', async () => {
    const first = start();
    const other = await signUp(first, 'other@example.com', 'other-password-1');
    await first.invoke('account:logout');
    const mine = await signUp(first);
    await first.invoke('auth:setPin', { pin: PIN, accountPassword: PASSWORD });
    const h = start();
    await resumed(h);
    fs.writeFileSync(at('cadence-session.json'), JSON.stringify({ userId: other.uid }));
    expect(await enabled(h)).toBe(true);
    expect(await reset(h, 'other-password-1')).toBe(false);
    fs.writeFileSync(at('cadence-session.json'), JSON.stringify({ userId: mine.uid }));
    expect(await enabled(h)).toBe(true);
    expect(await unlock(h)).toBe(true);
  });

  it('recovery codes set a new password that then removes the PIN', async () => {
    const { codes } = await withPin();
    const h = start();
    await resumed(h);
    const wrong = codes.map(() => 'AAAA-BBBB-CCCC');
    expect((await h.invoke('account:recoverWithCodes', { email: EMAIL, codes: wrong, newPassword: 'new-password-22' })).ok).toBe(false);
    expect(await titles(h)).toEqual(['Private']);
    expect((await h.invoke('account:recoverWithCodes', { email: EMAIL, codes, newPassword: 'new-password-22' })).ok).toBe(true);
    expect(await enabled(h)).toBe(true);
    expect(await reset(h, 'new-password-22')).toBe(true);
    expect(await titles(h)).toEqual(['Private']);
    expect(await resumed(start())).toBe(true);
  });
});

describe('people who upgrade', () => {
  it('with a PIN: same PIN, still signed in, sealed at the first start', async () => {
    const { uid } = await withPin();
    asOlderBuildLeavesIt(uid);
    const h = start();
    expect(await enabled(h)).toBe(true);
    expect(await resumed(h)).toBe(true);
    expect([has(sealed(uid)), has(plain(uid)), has(pinFile)]).toEqual([true, false, true]);
    expect(await unlock(h)).toBe(true);
    expect(await titles(h)).toEqual(['Private']);
  });

  it('without a PIN: nothing new on disk and no lock', async () => {
    const { uid } = await signUp(start());
    const before = fs.readFileSync(at(plain(uid)));
    const h = start();
    expect(await resumed(h)).toBe(true);
    expect(await enabled(h)).toBe(false);
    expect(has(sealed(uid))).toBe(false);
    expect(fs.readFileSync(at(plain(uid))).equals(before)).toBe(true);
  });

  it('with a PIN file that was already damaged: locked, and the account password opens it', async () => {
    const { uid } = await withPin();
    asOlderBuildLeavesIt(uid);
    fs.writeFileSync(at(pinFile), '');
    const h = start();
    expect(await resumed(h)).toBe(true);
    expect(await h.invoke('auth:status')).toMatchObject({ enabled: true, needsAccountPassword: true });
    expect(await h.invoke('auth:verify', { pin: '' })).toMatchObject({ ok: false, needsAccountPassword: true });
    expect(has(plain(uid))).toBe(true);
    expect(await reset(h)).toBe(true);
    expect(await titles(h)).toEqual(['Private']);
  });

  it('on a machine with no keychain: the PIN works as before and is not lost while the app runs', async () => {
    keychain.state.available = false;
    const { h, uid } = await withPin();
    expect(has(sealed(uid))).toBe(false);
    fs.rmSync(at(pinFile));
    expect(await enabled(h)).toBe(true);
    expect(await unlock(h, '1111')).toBe(false);
    expect(await start().invoke('account:session')).toMatchObject({ requiresAuth: true });
  });

  it('keeps the older key cache and the PIN when the keychain cannot write at the first start', async () => {
    const { uid } = await withPin();
    asOlderBuildLeavesIt(uid);
    keychain.state.failWrites = true;
    const h = start();
    expect(await resumed(h)).toBe(true);
    expect(await unlock(h)).toBe(true);
    expect([has(sealed(uid)), has(plain(uid))]).toEqual([false, true]);
    keychain.state.failWrites = false;
    await resumed(start());
    expect([has(sealed(uid)), has(plain(uid))]).toEqual([true, false]);
  });
});

describe('moving, restoring and interrupted writes', () => {
  it('the folder on a new computer: the account password, then the same PIN', async () => {
    await withPin();
    keychain.state.key = crypto.randomBytes(32);
    const h = start();
    expect(await h.invoke('account:session')).toMatchObject({ user: null, requiresAuth: true });
    expect((await h.invoke('account:login', { email: EMAIL, password: PASSWORD })).ok).toBe(true);
    expect(await enabled(h)).toBe(true);
    expect(await unlock(h)).toBe(true);
    expect(await titles(h)).toEqual(['Private']);
    expect(await resumed(start())).toBe(true);
  });

  it('an older copy of the PIN file does not bring the older PIN back', async () => {
    const { h } = await withPin();
    const older = fs.readFileSync(at(pinFile));
    expect((await h.invoke('auth:setPin', { pin: '8642', currentPin: PIN })).ok).toBe(true);
    fs.writeFileSync(at(pinFile), older);
    const next = start();
    await resumed(next);
    expect(await unlock(next)).toBe(false);
    expect(await unlock(next, '8642')).toBe(true);
  });

  it('restoring a backup leaves the PIN and the cached key alone', async () => {
    const { h, uid } = await withPin();
    const pinBefore = fs.readFileSync(at(pinFile), 'utf8');
    const sealBefore = fs.readFileSync(at(sealed(uid)));
    expect((await h.invoke('account:changePassword', { oldPassword: PASSWORD, newPassword: 'new-password-22' })).ok).toBe(true);
    const { backups } = (await h.invoke('data:listSources')) as unknown as { backups: { path: string }[] };
    expect(await h.invoke('data:restoreFromSource', { filePath: backups[0]!.path })).toMatchObject({ ok: true });
    expect(fs.readFileSync(at(pinFile), 'utf8')).toBe(pinBefore);
    expect(fs.readFileSync(at(sealed(uid))).equals(sealBefore)).toBe(false);
    const next = start();
    expect(await resumed(next)).toBe(true);
    expect(await enabled(next)).toBe(true);
    expect(await unlock(next)).toBe(true);
    expect(await titles(next)).toEqual(['Private']);
  });

  it('a stop between writing the sealed record and removing the older cache is finished at the next start', async () => {
    const { uid } = await withPin();
    const record = fs.readFileSync(at(sealed(uid)));
    asOlderBuildLeavesIt(uid);
    fs.writeFileSync(at(sealed(uid)), record);
    fs.writeFileSync(at(`${sealed(uid)}.tmp`), 'half');
    const h = start();
    expect(await resumed(h)).toBe(true);
    expect(await unlock(h)).toBe(true);
    expect([has(sealed(uid)), has(plain(uid))]).toEqual([true, false]);
  });

  it('a stop halfway through removing the PIN leaves it on', async () => {
    const { h, uid } = await withPin();
    const pinBefore = fs.readFileSync(at(pinFile));
    const record = fs.readFileSync(at(sealed(uid)));
    await h.invoke('auth:clear', { pin: PIN });
    // The plain cache was written; the sealed record and the PIN file were not removed yet.
    fs.writeFileSync(at(sealed(uid)), record);
    fs.writeFileSync(at(pinFile), pinBefore);
    const next = start();
    expect(await resumed(next)).toBe(true);
    expect(await enabled(next)).toBe(true);
    expect(await unlock(next)).toBe(true);
  });
});

describe('coming back from an older version', () => {
  it('uses the key that version cached, and still asks for the PIN', async () => {
    const { uid } = await withPin();
    // The older version does not see the sealed record: it asks for the password and writes its own cache.
    const key = (JSON.parse(keychain.decryptString(fs.readFileSync(at(sealed(uid))))) as { key: string }).key;
    fs.writeFileSync(at(plain(uid)), keychain.encryptString(key));
    fs.rmSync(at(pinFile));
    const h = start();
    expect(await resumed(h)).toBe(true);
    expect(await enabled(h)).toBe(true);
    expect(has(plain(uid))).toBe(false);
  });

  it('opens with the new key when the password was changed there', async () => {
    const { h, uid } = await withPin();
    const stale = fs.readFileSync(at(sealed(uid)));
    expect((await h.invoke('account:changePassword', { oldPassword: PASSWORD, newPassword: 'new-password-22' })).ok).toBe(true);
    asOlderBuildLeavesIt(uid);
    fs.writeFileSync(at(sealed(uid)), stale);
    const next = start();
    expect(await resumed(next)).toBe(true);
    expect(await unlock(next)).toBe(true);
    expect(await titles(next)).toEqual(['Private']);
    const again = start();
    expect(await resumed(again)).toBe(true);
    expect(has(plain(uid))).toBe(false);
  });
});

describe('two accounts on one device', () => {
  /** `other` stays signed in without signing out, then `mine` signs in on top and sets the PIN. */
  async function two() {
    const h = start();
    const other = await signUp(h, 'other@example.com', 'other-password-1');
    const mine = await signUp(h);
    expect((await h.invoke('auth:setPin', { pin: PIN, accountPassword: PASSWORD })).ok).toBe(true);
    return { h, other, mine };
  }
  const switchTo = (uid: string) => fs.writeFileSync(at('cadence-session.json'), JSON.stringify({ userId: uid }));

  it('the PIN covers both, with or without its file', async () => {
    const { other } = await two();
    fs.rmSync(at(pinFile));
    switchTo(other.uid);
    const h = start();
    expect(await resumed(h)).toBe(true);
    expect(await enabled(h)).toBe(true);
    expect(await unlock(h)).toBe(true);
  });

  it('the first start after an upgrade seals both', async () => {
    const { other, mine } = await two();
    asOlderBuildLeavesIt(other.uid);
    asOlderBuildLeavesIt(mine.uid);
    await resumed(start());
    expect([has(sealed(other.uid)), has(plain(other.uid)), has(sealed(mine.uid)), has(plain(mine.uid))]).toEqual([true, false, true, false]);
  });

  it('changing it with the PIN changes both; removing it with the PIN removes both', async () => {
    const { h, other, mine } = await two();
    expect((await h.invoke('auth:setPin', { pin: '8642', currentPin: PIN })).ok).toBe(true);
    switchTo(other.uid);
    const next = start();
    expect(await resumed(next)).toBe(true);
    expect(await unlock(next)).toBe(false);
    expect((await next.invoke('auth:clear', { pin: '8642' })).ok).toBe(true);
    for (const uid of [other.uid, mine.uid]) expect([has(sealed(uid)), has(plain(uid))]).toEqual([false, true]);
    expect(await enabled(start())).toBe(false);
  });

  it("one account's password does not take the PIN off the other, nor does a new PIN set after that", async () => {
    const { other, mine } = await two();
    switchTo(other.uid);
    const h = start();
    await resumed(h);
    expect(await reset(h, 'other-password-1')).toBe(true);
    expect((await h.invoke('auth:setPin', { pin: '1111', accountPassword: 'other-password-1' })).ok).toBe(true);
    switchTo(mine.uid);
    const next = start();
    expect(await resumed(next)).toBe(true);
    expect(await unlock(next, '1111')).toBe(false);
    expect(await unlock(next)).toBe(true);
  });

  it('an account that is signed out when the PIN is set is covered too', async () => {
    const h = start();
    await signUp(h, 'other@example.com', 'other-password-1');
    await h.invoke('account:logout');
    await signUp(h);
    expect((await h.invoke('auth:setPin', { pin: PIN, accountPassword: PASSWORD })).ok).toBe(true);
    fs.rmSync(at(pinFile));
    const next = start();
    expect((await next.invoke('account:login', { email: 'other@example.com', password: 'other-password-1' })).ok).toBe(true);
    expect(await enabled(next)).toBe(true);
    expect(await unlock(next)).toBe(true);
    const again = start();
    expect(await resumed(again)).toBe(true);
    expect(await enabled(again)).toBe(true);
  });

  it.each(['changing', 'removing'])("%s the PIN keeps the key that opens the other account's data, not a stale one", async (what) => {
    const h = start();
    const other = await signUp(h, 'other@example.com', 'other-password-1');
    expect((await h.invoke('auth:setPin', { pin: PIN, accountPassword: 'other-password-1' })).ok).toBe(true);
    const stale = fs.readFileSync(at(sealed(other.uid)));
    // An older version changed that account's password and cached the new key beside the sealed record.
    expect((await h.invoke('account:changePassword', { oldPassword: 'other-password-1', newPassword: 'other-password-2' })).ok).toBe(true);
    asOlderBuildLeavesIt(other.uid);
    fs.writeFileSync(at(sealed(other.uid)), stale);
    const fresh = fs.readFileSync(at(plain(other.uid)));

    const mine = start();
    await signUp(mine);
    // As it is on disk before the other account is opened again.
    fs.writeFileSync(at(sealed(other.uid)), stale);
    fs.writeFileSync(at(plain(other.uid)), fresh);
    const r = what === 'changing' ? await mine.invoke('auth:setPin', { pin: '8642', currentPin: PIN }) : await mine.invoke('auth:clear', { pin: PIN });
    expect(r.ok).toBe(true);

    switchTo(other.uid);
    const next = start();
    expect(await resumed(next)).toBe(true);
    if (what === 'changing') expect(await unlock(next, '8642')).toBe(true);
    else expect(await enabled(next)).toBe(false);
    expect(await titles(next)).toEqual(['Private']);
  });

  it('switching the session file under a running app gives out nothing', async () => {
    const { uid } = await withPin();
    const h = start();
    await resumed(h);
    const file = at('cadence-accounts.json');
    const accounts = JSON.parse(fs.readFileSync(file, 'utf8')) as { users: object[] };
    fs.writeFileSync(file, JSON.stringify({ users: [...accounts.users, { id: '99999999-aaaa-bbbb-cccc-000000000000', email: 'x@example.com' }] }));
    fs.rmSync(at(pinFile));
    switchTo('99999999-aaaa-bbbb-cccc-000000000000');
    expect(await titles(h)).toBeUndefined();
    await resumed(h);
    switchTo(uid);
    expect(await enabled(h)).toBe(true);
    expect(await titles(h)).toBeUndefined();
    expect(await resumed(h)).toBe(true);
    expect(await enabled(h)).toBe(true);
    expect(await unlock(h)).toBe(true);
    expect(await titles(h)).toEqual(['Private']);
  });
});

describe('setting, changing and removing', () => {
  it('a changed PIN replaces the old one everywhere', async () => {
    const { h } = await withPin();
    expect((await h.invoke('auth:setPin', { pin: '8642', currentPin: PIN })).ok).toBe(true);
    fs.rmSync(at(pinFile));
    const next = start();
    await resumed(next);
    expect(await unlock(next)).toBe(false);
    expect(await unlock(next, '8642')).toBe(true);
  });

  it('a change that cannot be sealed is refused and the old PIN still works, now and after a restart', async () => {
    const { h } = await withPin();
    keychain.state.failWrites = true;
    expect((await h.invoke('auth:setPin', { pin: '8642', currentPin: PIN })).ok).toBe(false);
    keychain.state.failWrites = false;
    for (const app of [h, start()]) {
      await resumed(app);
      expect(await unlock(app, '8642')).toBe(false);
      expect(await unlock(app)).toBe(true);
    }
  });

  it('a first PIN that cannot be sealed leaves no PIN and keeps the user signed in', async () => {
    const h = start();
    const { uid } = await signUp(h);
    keychain.state.failWrites = true;
    expect((await h.invoke('auth:setPin', { pin: PIN, accountPassword: PASSWORD })).ok).toBe(false);
    keychain.state.failWrites = false;
    expect([has(pinFile), has(sealed(uid)), has(plain(uid))]).toEqual([false, false, true]);
    const next = start();
    expect(await resumed(next)).toBe(true);
    expect(await enabled(next)).toBe(false);
  });

  it('a removal that cannot keep the key is refused: the PIN stays and the user is not signed out', async () => {
    const { h } = await withPin();
    keychain.state.failWrites = true;
    expect((await h.invoke('auth:clear', { pin: PIN })).ok).toBe(false);
    keychain.state.failWrites = false;
    const next = start();
    expect(await resumed(next)).toBe(true);
    expect(await unlock(next)).toBe(true);
  });

  it('the account password removes it even when the keychain cannot write; the next start asks for that password', async () => {
    const { h } = await withPin();
    keychain.state.failWrites = true;
    expect(await reset(h)).toBe(true);
    keychain.state.failWrites = false;
    const next = start();
    expect(await next.invoke('account:session')).toMatchObject({ requiresAuth: true });
    expect((await next.invoke('account:login', { email: EMAIL, password: PASSWORD })).ok).toBe(true);
    expect(await enabled(next)).toBe(false);
  });

  it.each([true, false])('a disk error at one start costs neither the sign-in nor the cached key (PIN: %s)', async (pin) => {
    const { uid } = pin ? await withPin() : await signUp(start());
    const base = at(`cadence-data-${uid}.json`);
    const real = { statSync: fs.statSync, readFileSync: fs.readFileSync, existsSync: fs.existsSync };
    const busy = (f: unknown) => {
      if (f === base) throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO' });
    };
    const h = start();
    try {
      Object.assign(fs, {
        statSync: (...a: Parameters<typeof fs.statSync>) => (busy(a[0]), real.statSync(...a)),
        readFileSync: (...a: Parameters<typeof fs.readFileSync>) => (busy(a[0]), real.readFileSync(...a)),
        existsSync: (f: fs.PathLike) => f !== base && real.existsSync(f),
      });
      // The password is asked for, not an empty workspace shown.
      expect(await h.invoke('account:session')).toMatchObject({ user: null, requiresAuth: true });
    } finally {
      Object.assign(fs, real);
    }
    const next = start();
    expect(await resumed(next)).toBe(true);
    if (pin) expect(await unlock(next)).toBe(true);
    expect(await titles(next)).toEqual(['Private']);
  });

  it('a sealed record that cannot be read for a moment never costs the user the cached key', async () => {
    for (const act of [
      (h: Harness) => h.invoke('auth:setPin', { pin: '8642', currentPin: PIN }),
      (h: Harness) => h.invoke('auth:clear', { pin: PIN }),
    ]) {
      fs.rmSync(dir, { recursive: true, force: true });
      const { h } = await withPin();
      const realKey = keychain.state.key;
      keychain.state.key = crypto.randomBytes(32);
      expect((await act(h)).ok).toBe(true);
      expect(await resumed(start())).toBe(true);
      keychain.state.key = realKey;
    }
  });

  it('a change while the keychain is unavailable is refused, so old and new never both half apply', async () => {
    const { h } = await withPin();
    keychain.state.available = false;
    expect((await h.invoke('auth:setPin', { pin: '8642', currentPin: PIN })).ok).toBe(false);
    keychain.state.available = true;
    const next = start();
    await resumed(next);
    expect(await unlock(next)).toBe(true);
  });

  it('removing it with the PIN goes back to the older key cache', async () => {
    const { h, uid } = await withPin();
    expect((await h.invoke('auth:clear', { pin: PIN })).ok).toBe(true);
    expect([has(pinFile), has(sealed(uid)), has(plain(uid))]).toEqual([false, false, true]);
    expect(await resumed(start())).toBe(true);
  });

  it('signing out and turning "stay signed in" off forget the key but not the PIN', async () => {
    const { h, uid } = await withPin();
    const keyOnDisk = () => (JSON.parse(keychain.decryptString(fs.readFileSync(at(sealed(uid))))) as { key: string | null }).key;
    expect(keyOnDisk()).not.toBeNull();
    expect((await h.invoke('account:setRememberMe', { value: false })).ok).toBe(true);
    expect(keyOnDisk()).toBeNull();
    expect((await h.invoke('account:setRememberMe', { value: true })).ok).toBe(true);
    expect(keyOnDisk()).not.toBeNull();
    await h.invoke('account:logout');
    expect(keyOnDisk()).toBeNull();
    fs.rmSync(at(pinFile));
    const next = start();
    expect((await next.invoke('account:login', { email: EMAIL, password: PASSWORD })).ok).toBe(true);
    expect(await enabled(next)).toBe(true);
    expect(await unlock(next)).toBe(true);
  });
});
