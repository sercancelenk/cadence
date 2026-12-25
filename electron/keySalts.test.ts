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
  return { dir, state, salts, file: path.join(dir, 'u1.json'), values: () => salts.list('u1').map((s: any) => s.salt) };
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
    expect(s.salts.list('u1')[0].kdf).toEqual({ name: 'scrypt', N: 16384, r: 8, p: 1, keyLength: 32 });
  });

  it('says no when the salt is not on disk, and refuses anything that is not a salt', () => {
    const s = store();
    s.state.writes = false;
    expect(s.salts.remember('u1', A)).toBe(false);
    for (const bad of [undefined, '', 'not hex', 'ab']) expect(s.salts.remember('u1', bad)).toBe(false);
  });

  it('sets a damaged list aside instead of writing over it', () => {
    const s = store();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    fs.writeFileSync(s.file, `{"salts":[{"salt":"${A}"`);
    expect(s.salts.remember('u1', B)).toBe(true);
    const aside = fs.readdirSync(s.dir).find((n) => n.includes('.unreadable-'))!;
    expect(fs.readFileSync(path.join(s.dir, aside), 'utf8')).toContain(A);
  });

  it('never drops the last one', () => {
    const s = store();
    s.salts.remember('u1', A);
    s.salts.forget('u1', A);
    expect(s.values()).toEqual([A]);
    s.salts.remember('u1', B);
    s.salts.forget('u1', A);
    expect(s.values()).toEqual([B]);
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
    const current = () => JSON.parse(fs.readFileSync(path.join(h.userDataDir, 'cadence-accounts.json'), 'utf8')).users[0].encSalt as string;
    const recorded = () => (JSON.parse(fs.readFileSync(file, 'utf8')).salts as { salt: string }[]).map((s) => s.salt);
    const sealed = () => fs.readFileSync(path.join(h.userDataDir, 'attachments', uid, `${ID}.cadenc`), 'utf8');
    return { h, uid, file, write, change, current, recorded, sealed, recoveryCodes: reg.recoveryCodes as string[] };
  }

  it('is written with the first image and opens it together with the password; nothing secret is in it', async () => {
    const a = await account();
    await a.write();
    const { salts } = JSON.parse(fs.readFileSync(a.file, 'utf8'));
    expect(salts).toHaveLength(1);
    expect(Object.keys(salts[0]).sort()).toEqual(['kdf', 'salt', 'since']);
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
  });

  it('no unencrypted copy goes while the salt cannot be recorded, and the image itself is saved all the same', async () => {
    const a = await account();
    fs.mkdirSync(path.dirname(a.file), { recursive: true });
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
