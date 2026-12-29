import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * `cadence-accounts.json` holds what no other file gives back: the salt the password becomes the data key with, and
 * the recovery envelope. "Could not be read" must never be taken for "there are no accounts". Drives the real main.cjs.
 */

const require = createRequire(import.meta.url);
type Reply = Record<string, unknown> & { ok?: boolean; error?: string };
type Harness = { invoke: (channel: string, payload?: unknown, ...rest: unknown[]) => Promise<Reply>; dispose: () => void };
const { loadMain } = require('./testing/mainHarness.cjs') as { loadMain: (main: string, options: object) => Harness };
const { decryptPayload } = require('./persistence/dataEnvelope.cjs') as { decryptPayload: (text: string, key: Buffer) => string | null };
const MAIN = path.join(__dirname, 'main.cjs');

const OLD = { email: 'old@example.com', password: 'account-password-1' };
const NEW = { email: 'new@example.com', password: 'another-password-2' };

let dir: string;
let open: Harness[];
const accountsFile = () => path.join(dir, 'cadence-accounts.json');
const bytes = () => fs.readFileSync(accountsFile(), 'utf8');
const start = () => {
  const h = loadMain(MAIN, {
    userDataDir: dir,
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: (s: string) => Buffer.from(`sealed:${s}`),
      decryptString: (b: Buffer) => b.toString().slice('sealed:'.length),
    },
  });
  open.push(h);
  return h;
};
const workspace = (title: string) => ({
  version: 3, people: [], teams: [], items: [], todoGroups: [], todoItems: [], noteGroups: [],
  notes: [{ id: 'n1', title, body: 'body', createdAt: '2026-01-10T10:00:00.000Z', updatedAt: '2026-01-10T10:00:00.000Z' }],
});
const titles = async (h: Harness) => ((await h.invoke('data:load')) as { notes?: { title: string }[] } | null)?.notes?.map((n) => n.title);

async function signedUp() {
  const h = start();
  const reg = await h.invoke('account:register', OLD);
  expect(reg.ok).toBe(true);
  const uid = (reg.user as { id: string }).id;
  expect((await h.invoke('data:save', workspace('Private'), uid, undefined)).ok).toBe(true);
  return { h, uid, codes: reg.recoveryCodes as string[] };
}

/** While `work` runs the accounts file cannot be read, as on a busy disk. `stat`: not even its size. */
async function whileUnreadable<T>(kind: 'read' | 'stat' | 'damaged', work: () => Promise<T>): Promise<T> {
  const file = accountsFile();
  const real = { statSync: fs.statSync, readFileSync: fs.readFileSync, existsSync: fs.existsSync };
  const fail = () => {
    throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO' });
  };
  try {
    Object.assign(fs, {
      statSync: (...a: Parameters<typeof fs.statSync>) => (a[0] === file && kind === 'stat' ? fail() : real.statSync(...a)),
      readFileSync: (...a: Parameters<typeof fs.readFileSync>) =>
        a[0] !== file ? real.readFileSync(...a) : kind === 'damaged' ? '{"users": [' : fail(),
      existsSync: (f: fs.PathLike) => (f === file && kind === 'stat' ? false : real.existsSync(f)),
    });
    return await work();
  } finally {
    Object.assign(fs, real);
  }
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-accounts-'));
  open = [];
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  for (const h of open) h.dispose();
  fs.rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const LIST_UNREADABLE = /list of accounts on this computer could not be read/;

describe.each(['read', 'stat', 'damaged'] as const)('an accounts file that cannot be read (%s)', (kind) => {
  it('signs nobody out: the next start resumes', async () => {
    await signedUp();
    const h = start();
    expect(await whileUnreadable(kind, () => h.invoke('account:session'))).toEqual({ user: null, accountsUnreadable: true });
    // "Try again" in the same run, and a restart.
    expect((await h.invoke('account:session')).user).toMatchObject({ email: OLD.email });
    const next = start();
    expect((await next.invoke('account:session')).user).toMatchObject({ email: OLD.email });
    expect(await titles(next)).toEqual(['Private']);
  });

  it('is never written over, whatever the person tries, and says so', async () => {
    const { h, uid, codes } = await signedUp();
    const before = bytes();
    const kept = await h.invoke('account:setupRecovery', { password: OLD.password });
    expect(kept.ok).toBe(true);
    const tries: [string, unknown][] = [
      ['account:register', NEW],
      ['account:login', OLD],
      ['account:changePassword', { oldPassword: OLD.password, newPassword: 'a-third-password-3' }],
      ['account:verifyPassword', { password: OLD.password }],
      ['account:recoverWithCodes', { email: OLD.email, codes, newPassword: 'a-third-password-3' }],
      ['account:recoverWithKeptCodes', { email: OLD.email, newPassword: 'a-third-password-3' }],
      ['account:setupRecovery', { password: OLD.password }],
      ['account:confirmRecoverySetup', undefined],
      ['account:keepCodes', { codes }],
      ['account:setRememberMe', { value: false }],
      ['auth:setPin', { pin: '2468', accountPassword: OLD.password }],
      ['auth:resetWithAccountPassword', { password: OLD.password }],
    ];
    for (const [channel, payload] of tries) {
      const r = await whileUnreadable(kind, () => h.invoke(channel, payload));
      expect(r.ok, channel).toBe(false);
      expect(r.error, channel).toMatch(LIST_UNREADABLE);
      expect(bytes(), channel).toBe(before);
    }
    // Everything still works, with the password and the codes from before.
    expect((await h.invoke('data:save', workspace('Edited'), uid, undefined)).ok).toBe(true);
    const next = start();
    expect((await next.invoke('account:login', OLD)).ok).toBe(true);
    expect(await titles(next)).toEqual(['Edited']);
    expect((await next.invoke('account:recoverWithCodes', { email: OLD.email, codes, newPassword: 'a-third-password-3' })).ok).toBe(true);
    expect(await titles(next)).toEqual(['Edited']);
  });

  it('is reported to someone who is signed out, too', async () => {
    const { h } = await signedUp();
    await h.invoke('account:logout');
    expect(await whileUnreadable(kind, () => start().invoke('account:session'))).toEqual({ user: null, accountsUnreadable: true });
    expect(await start().invoke('account:session')).toEqual({ user: null });
  });

  it('is not a wrong password: no attempt is counted', async () => {
    const { codes } = await signedUp();
    const h = start();
    for (let i = 0; i < 12; i += 1) {
      await whileUnreadable(kind, () => h.invoke('account:login', OLD));
      await whileUnreadable(kind, () => h.invoke('account:recoverWithCodes', { email: OLD.email, codes, newPassword: 'a-third-password-3' }));
    }
    expect((await h.invoke('account:login', OLD)).ok).toBe(true);
  });

  it('never makes an encrypted account write in the clear', async () => {
    const { h, uid } = await signedUp();
    await h.invoke('account:logout');
    fs.writeFileSync(path.join(dir, 'cadence-session.json'), JSON.stringify({ userId: uid }));
    // Only the workspace is gone, as after a purge: nothing on disk says any more that it was sealed.
    for (const name of fs.readdirSync(dir)) if (name.startsWith(`cadence-data-${uid}`)) fs.rmSync(path.join(dir, name));
    const next = start();
    await next.invoke('account:session');
    const saved = await whileUnreadable(kind, () => next.invoke('data:save', workspace('In the clear'), uid, undefined));
    expect(saved.ok).toBe(false);
    expect(fs.readdirSync(dir).some((name) => name.startsWith(`cadence-data-${uid}`))).toBe(false);
  });
});

describe('a file that is not there', () => {
  it('is a first run: an account can be created, and a session without one ends', async () => {
    fs.writeFileSync(path.join(dir, 'cadence-session.json'), JSON.stringify({ userId: '11111111-2222-3333-4444-555555555555' }));
    const h = start();
    expect(await h.invoke('account:session')).toEqual({ user: null });
    expect(fs.existsSync(path.join(dir, 'cadence-session.json'))).toBe(false);
    expect((await h.invoke('account:login', OLD)).error).toBe('Incorrect email or password.');
    expect((await h.invoke('account:register', OLD)).ok).toBe(true);
    expect((await h.invoke('account:register', NEW)).ok).toBe(true);
    expect((JSON.parse(bytes()) as { users: { email: string }[] }).users.map((u) => u.email)).toEqual([OLD.email, NEW.email]);
  });
});

describe('an account from before encryption', () => {
  const UID = '11111111-2222-3333-4444-555555555555';
  const dataFile = () => path.join(dir, `cadence-data-${UID}.json`);
  const two = { ...workspace('Private'), notes: [...workspace('Private').notes, { ...workspace('Second').notes[0], id: 'n2' }] };
  /** No `encSalt`, and a plain workspace: as saved long ago, in today's commit envelope, or wrapped twice by a build up to .104. */
  function old(stored: unknown) {
    const salt = 'ab'.repeat(16);
    const hash = crypto.scryptSync(OLD.password, Buffer.from(salt, 'hex'), 64).toString('hex');
    fs.writeFileSync(accountsFile(), JSON.stringify({ users: [{ id: UID, email: OLD.email, salt, hash }] }));
    fs.writeFileSync(dataFile(), JSON.stringify(stored));
  }
  const envelope = (w: unknown) => ({ magic: 'CDNC1', writeGeneration: 3, updatedAt: '2026-06-01T00:00:00.000Z', workspace: w });

  it.each([
    ['as saved long ago', two],
    ['in its envelope', envelope(two)],
    ['wrapped twice', envelope(envelope(two))],
  ])('keeps every note when it signs in and is encrypted: %s', async (_how, stored) => {
    old(stored);
    const h = start();
    expect((await h.invoke('account:login', OLD)).ok).toBe(true);
    expect(await titles(h)).toEqual(['Private', 'Second']);
    const sealedNow = fs.readFileSync(dataFile(), 'utf8');
    expect(sealedNow).not.toContain('Private');
    // In one envelope: older builds look no deeper.
    const { encSalt } = (JSON.parse(bytes()) as { users: { encSalt: string }[] }).users[0]!;
    const plain = JSON.parse(decryptPayload(sealedNow, crypto.scryptSync(OLD.password, Buffer.from(encSalt, 'hex'), 32))!) as { workspace: { magic?: string; notes: unknown[] } };
    expect(plain.workspace.magic).toBeUndefined();
    expect(plain.workspace.notes).toHaveLength(2);
    const next = start();
    expect((await next.invoke('account:session')).user).toMatchObject({ email: OLD.email });
    expect(await titles(next)).toEqual(['Private', 'Second']);
  });

  it('keeps the notes of a workspace already in monthly files', async () => {
    old(two);
    fs.writeFileSync(path.join(dir, 'cadence-session.json'), JSON.stringify({ userId: UID }));
    const h = start();
    await h.invoke('account:session');
    expect((await h.invoke('data:save', two, UID, undefined)).ok).toBe(true);
    await h.invoke('account:logout');
    expect((await h.invoke('account:login', OLD)).ok).toBe(true);
    expect(await titles(h)).toEqual(['Private', 'Second']);
  });

  it('is not encrypted while its new salt cannot be saved', async () => {
    old(two);
    const before = fs.readFileSync(dataFile(), 'utf8');
    const h = start();
    const real = fs.renameSync;
    let r: Reply;
    try {
      Object.assign(fs, {
        renameSync: (from: fs.PathLike, to: fs.PathLike) => {
          if (to === accountsFile()) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
          return real(from, to);
        },
      });
      r = await h.invoke('account:login', OLD);
    } finally {
      Object.assign(fs, { renameSync: real });
    }
    expect(r).toMatchObject({ ok: false, error: 'Could not save account to disk.' });
    expect(fs.readFileSync(dataFile(), 'utf8')).toBe(before);
    expect((await h.invoke('account:login', OLD)).ok).toBe(true);
    expect(await titles(h)).toEqual(['Private', 'Second']);
  });
});

it('a workspace that cannot be read at sign-in does not make the password wrong', async () => {
  const { uid } = await signedUp();
  const h = start();
  const real = fs.readFileSync;
  let r: Reply;
  try {
    Object.assign(fs, {
      readFileSync: (...a: Parameters<typeof fs.readFileSync>) => {
        if (a[0] === path.join(dir, `cadence-data-${uid}.json`)) throw Object.assign(new Error('EIO'), { code: 'EIO' });
        return real(...a);
      },
    });
    r = await h.invoke('account:login', OLD);
  } finally {
    Object.assign(fs, { readFileSync: real });
  }
  expect(r.ok).toBe(true);
  expect(await titles(h)).toEqual(['Private']);
});
