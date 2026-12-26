import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';

/** The record that lets an earlier password open what 2026.10.82 to 84 leave behind (docs/COMPATIBILITY.md). */
const require = createRequire(import.meta.url);
type Harness = { userDataDir: string; invoke: (channel: string, ...args: unknown[]) => Promise<any>; dispose: () => void };
const { loadMain } = require('./testing/mainHarness.cjs') as { loadMain: (mainPath: string, o?: { userDataDir?: string }) => Harness };
const { createKeySalts } = require('./keySalts.cjs') as any;
const { decryptBuffer } = require('./persistence/dataEnvelope.cjs') as any;

const A = 'aa'.repeat(16);
const B = 'bb'.repeat(16);
const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
  vi.restoreAllMocks();
});

function store() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-salts-'));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const state = { writes: true };
  const salts = createKeySalts({
    dir: () => dir,
    writeFile: (file: string, bytes: Buffer) => {
      if (state.writes) fs.writeFileSync(file, bytes);
      return state.writes;
    },
  });
  const file = path.join(dir, 'u1.json');
  const entries = () => JSON.parse(fs.readFileSync(file, 'utf8')).salts as { salt: string; kdf: unknown }[];
  return { dir, state, salts, file, entries, values: () => entries().map((s) => s.salt) };
}

describe('the list of salts', () => {
  it('adds each salt once, keeps earlier ones, and says how the key is made', () => {
    const s = store();
    expect(s.salts.remember('u1', A)).toBe(true);
    const written = fs.readFileSync(s.file, 'utf8');
    expect(s.salts.remember('u1', A)).toBe(true);
    expect(fs.readFileSync(s.file, 'utf8')).toBe(written);
    expect(s.salts.remember('u1', B)).toBe(true);
    expect(s.values()).toEqual([A, B]);
    expect(s.entries()[0]!.kdf).toEqual({ name: 'scrypt', N: 16384, r: 8, p: 1, keyLength: 32 });
  });

  it('says no when the salt is not on disk, and refuses anything that is not a salt', () => {
    const s = store();
    for (const bad of [undefined, '', 'not hex', 'ab']) expect(s.salts.remember('u1', bad)).toBe(false);
    expect(fs.existsSync(s.file)).toBe(false);
    s.state.writes = false;
    expect(s.salts.remember('u1', A)).toBe(false);
  });

  it('sets a damaged list aside instead of writing over it', () => {
    const s = store();
    fs.writeFileSync(s.file, `{"salts":[{"salt":"${A}"`);
    expect(s.salts.remember('u1', B)).toBe(true);
    const aside = fs.readdirSync(s.dir).find((n) => n.includes('.unreadable-'))!;
    expect(fs.readFileSync(path.join(s.dir, aside), 'utf8')).toContain(A);
  });

  it('keeps what a later version may add, and leaves a form it does not know alone', () => {
    const s = store();
    const later = { version: 2, note: 'x', salts: [{ salt: 'base64+/==', kdf: { name: 'argon2id' } }, 7] };
    fs.writeFileSync(s.file, JSON.stringify(later));
    expect(s.salts.remember('u1', A)).toBe(true);
    s.salts.markReplaced('u1', A, B);
    s.salts.remember('u1', B);
    expect(s.salts.dropReplaced('u1', B)).toBe(true);
    const now = JSON.parse(fs.readFileSync(s.file, 'utf8'));
    expect({ ...now, salts: now.salts.slice(0, 2) }).toEqual(later);
    expect(now.salts[2].salt).toBe(B);

    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    fs.writeFileSync(s.file, '{"version":3,"keys":{}}');
    expect(s.salts.remember('u1', A)).toBe(false);
    expect(fs.readFileSync(s.file, 'utf8')).toBe('{"version":3,"keys":{}}');
  });

  it('follows the recovery codes: new ones replace the envelope, so the ones before open nothing', () => {
    const s = store();
    s.salts.remember('u1', A, { ct: 'first' });
    s.salts.remember('u1', A, { ct: 'second' });
    expect(s.entries()).toMatchObject([{ salt: A, recoveryEnvelope: { ct: 'second' } }]);
    s.salts.remember('u1', A);
    expect(s.entries()[0]).not.toHaveProperty('recoveryEnvelope');
  });

  it('drops only what the current salt replaced, and nothing while that one is not on record', () => {
    const s = store();
    s.salts.remember('u1', A);
    s.salts.markReplaced('u1', A, B);
    expect(s.salts.dropReplaced('u1', B)).toBe(false);
    expect(s.values()).toEqual([A]);
    s.salts.remember('u1', B);
    const C = 'cc'.repeat(16);
    s.salts.remember('u1', C);
    expect(s.salts.dropReplaced('u1', C)).toBe(true);
    expect(s.values()).toEqual([A, B, C]);
    expect(s.salts.hasReplaced('u1', B)).toBe(true);
    s.salts.dropReplaced('u1', B);
    expect(s.values()).toEqual([B, C]);
  });
});

describe('salts someone may still be asked about', () => {
  const C = 'cc'.repeat(16);
  it('are all but the current one, those it replaced, and are dropped only when marked', () => {
    const s = store();
    for (const salt of [A, B, C]) s.salts.remember('u1', salt);
    s.salts.markReplaced('u1', A, C);
    expect(s.salts.others('u1', C)!.map((x: any) => x.salt)).toEqual([B]);
    s.salts.dropKept('u1', C);
    expect(s.values()).toEqual([A, B, C]);
    s.salts.markKept('u1', B, C);
    // The current one never goes, marked or not.
    s.salts.markKept('u1', C, C);
    s.salts.dropKept('u1', C);
    expect(s.values()).toEqual([A, C]);
  });

  it('a mark holds only for the salt it names: not after a change that failed, nor after one elsewhere', () => {
    const s = store();
    const D = 'dd'.repeat(16);
    s.salts.remember('u1', A);
    s.salts.remember('u1', B);
    s.salts.markReplaced('u1', A, B, false);
    expect(s.salts.isKept(s.entries()[0], B)).toBe(true);
    // To C, which then did not happen.
    s.salts.remember('u1', C);
    s.salts.markReplaced('u1', B, C, false);
    s.salts.forgetUnused('u1', C);
    // To D by a release that does not know this file.
    s.salts.remember('u1', D);
    expect(s.salts.others('u1', D)!.some((x: any) => s.salts.isKept(x, D))).toBe(false);
    s.salts.dropKept('u1', D);
    expect(s.values()).toEqual([A, B, D]);
    // Given back B: A's key was on the list sealed under it.
    s.salts.markKept('u1', B, D);
    s.salts.dropKept('u1', D);
    expect(s.values()).toEqual([D]);
  });

  it('a kept key moves on with the next change here', () => {
    const s = store();
    for (const salt of [A, B]) s.salts.remember('u1', salt);
    s.salts.markKept('u1', A, B);
    s.salts.remember('u1', C);
    s.salts.markReplaced('u1', B, C);
    expect(s.salts.others('u1', C)!.every((x: any) => s.salts.isKept(x, C))).toBe(true);
  });

  it('are unknown, not none, when the record cannot be read', () => {
    const s = store();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    fs.mkdirSync(s.file);
    expect(s.salts.others('u1', C)).toBeNull();
  });
});

describe('in the app', () => {
  const ID = 'note-n1-0a1b2c3d4e5f';
  const IMAGE = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.alloc(300, 'image ')]);
  async function account() {
    const h = loadMain(path.resolve(__dirname, 'main.cjs'));
    cleanups.push(() => h.dispose());
    const reg = await h.invoke('account:register', { email: 'salts@example.com', password: 'first-password-1' });
    expect(reg.ok, reg.error).toBe(true);
    const uid = reg.user.id as string;
    const file = path.join(h.userDataDir, 'key-salts', `${uid}.json`);
    const write = () => h.invoke('attachment:write', { attachmentId: ID, dataBase64: IMAGE.toString('base64') });
    const change = async (oldPassword: string, newPassword: string) => {
      const r = await h.invoke('account:changePassword', { oldPassword, newPassword });
      expect(r.ok, r.error).toBe(true);
    };
    const user = () => JSON.parse(fs.readFileSync(path.join(h.userDataDir, 'cadence-accounts.json'), 'utf8')).users[0];
    const current = () => user().encSalt as string;
    const recorded = () => (JSON.parse(fs.readFileSync(file, 'utf8')).salts as { salt: string }[]).map((s) => s.salt);
    const sealed = () => fs.readFileSync(path.join(h.userDataDir, 'attachments', uid, `${ID}.cadenc`), 'utf8');
    return { h, uid, file, write, change, user, current, recorded, sealed, recoveryCodes: reg.recoveryCodes as string[] };
  }

  it('is written with the first image and opens it together with the password; nothing secret is in it', async () => {
    const a = await account();
    await a.write();
    const { salts } = JSON.parse(fs.readFileSync(a.file, 'utf8'));
    expect(salts).toHaveLength(1);
    expect(Object.keys(salts[0]).sort()).toEqual(['kdf', 'recoveryEnvelope', 'salt', 'since']);
    expect(salts[0].recoveryEnvelope).toEqual(a.user().recoveryEnvelope);
    const { salt, kdf } = salts[0];
    const key = crypto.scryptSync('first-password-1', Buffer.from(salt, 'hex'), kdf.keyLength, { N: kdf.N, r: kdf.r, p: kdf.p });
    expect(decryptBuffer(a.sealed(), key).equals(IMAGE)).toBe(true);
    const text = fs.readFileSync(a.file, 'utf8');
    for (const secret of [key.toString('hex'), key.toString('base64'), 'first-password-1']) expect(text).not.toContain(secret);
  });

  it('a password change or a reset here leaves only the new salt: the earlier password opens nothing more than before', async () => {
    const a = await account();
    await a.write();
    const first = a.current();
    await a.change('first-password-1', 'second-password-2');
    expect(a.current()).not.toBe(first);
    expect(a.recorded()).toEqual([a.current()]);
    const setup = await a.h.invoke('account:setupRecovery', { password: 'second-password-2' });
    expect((await a.h.invoke('account:confirmRecoverySetup')).ok).toBe(true);
    const reset = await a.h.invoke('account:recoverWithCodes', { email: 'salts@example.com', codes: setup.recoveryCodes, newPassword: 'third-password-3' });
    expect(reset.ok, reset.error).toBe(true);
    expect(a.recorded()).toEqual([a.current()]);
  });

  it('keeps the old salt while a file could not be carried over', async () => {
    const a = await account();
    await a.write();
    const first = a.current();
    const rename = fs.renameSync;
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const spy = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (String(from).endsWith('.cadenc.rekey')) throw new Error('busy');
      rename(from, to);
    });
    await a.change('first-password-1', 'second-password-2');
    spy.mockRestore();
    expect(a.recorded()).toEqual([first, a.current()]);
    // The next sign-in finishes the swap, and then the old salt goes too.
    expect((await a.h.invoke('account:login', { email: 'salts@example.com', password: 'second-password-2' })).ok).toBe(true);
    expect(a.recorded()).toEqual([a.current()]);
  });

  it('keeps the old salt for good when an image did not open during the change', async () => {
    const a = await account();
    await a.write();
    const first = a.current();
    const text = a.sealed();
    fs.writeFileSync(path.join(a.h.userDataDir, 'attachments', a.uid, `${ID}.cadenc`), `${text.slice(0, -40)}${'A'.repeat(20)}${text.slice(-20)}`);
    await a.change('first-password-1', 'second-password-2');
    await a.h.invoke('account:login', { email: 'salts@example.com', password: 'second-password-2' });
    expect(a.recorded()).toEqual([first, a.current()]);
  });

  it('a change that could not be saved leaves no trace, even with an image that does not open', async () => {
    const a = await account();
    await a.write();
    fs.writeFileSync(path.join(a.h.userDataDir, 'attachments', a.uid, 'note-n2-0a1b2c3d4e5f.cadenc'), a.sealed().replace(/.{20}"/, 'AAAAAAAAAAAAAAAAAAAA"'));
    const rename = fs.renameSync;
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const spy = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (String(to).endsWith('cadence-accounts.json')) throw new Error('disk full');
      rename(from, to);
    });
    const r = await a.h.invoke('account:changePassword', { oldPassword: 'first-password-1', newPassword: 'second-password-2' });
    spy.mockRestore();
    quiet.mockRestore();
    expect(r.ok).toBe(false);
    expect(a.recorded()).toEqual([a.current()]);
    expect(await a.h.invoke('account:earlierPassword')).toEqual({ closed: null });
  });

  it('is there before the account record names the new salt', async () => {
    const a = await account();
    await a.write();
    const order: string[] = [];
    const rename = fs.renameSync;
    const spy = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      rename(from, to);
      if (String(to) === a.file) order.push('record');
      if (String(to).endsWith('cadence-accounts.json')) order.push('account');
    });
    await a.change('first-password-1', 'second-password-2');
    spy.mockRestore();
    expect(order.indexOf('record')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('record')).toBeLessThan(order.indexOf('account'));
  });

  it('follows new recovery codes at once', async () => {
    const a = await account();
    const before = a.user().recoveryEnvelope;
    await a.h.invoke('account:setupRecovery', { password: 'first-password-1' });
    await a.h.invoke('account:confirmRecoverySetup');
    expect(a.user().recoveryEnvelope).not.toEqual(before);
    expect(JSON.parse(fs.readFileSync(a.file, 'utf8')).salts).toMatchObject([{ recoveryEnvelope: a.user().recoveryEnvelope }]);
  });

  it('no unencrypted copy goes while the salt cannot be recorded, and the image itself is saved all the same', async () => {
    const a = await account();
    fs.rmSync(a.file);
    fs.mkdirSync(a.file);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect((await a.write()).ok).toBe(true);
    const settle = () => a.h.invoke('plainImageCopies:settle', { userId: a.uid, attachmentId: ID, bytes: new Uint8Array(IMAGE) });
    expect(await settle()).toEqual({ removable: false, reason: 'no-salt-record' });
    expect(await a.h.invoke('plainImageCopies:sort', { userId: a.uid, ids: [ID] })).toEqual({ ok: false, reason: 'no-salt-record' });
    fs.rmdirSync(a.file);
    expect(await settle()).toEqual({ removable: true, reason: 'same' });
  });
});
