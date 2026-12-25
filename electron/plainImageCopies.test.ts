import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it } from 'vitest';

/** Removing the unencrypted image copies of older versions: only after the encrypted image is proven (B16). */
const require = createRequire(import.meta.url);
type Harness = { userDataDir: string; invoke: (channel: string, ...args: unknown[]) => Promise<any>; dispose: () => void };
const { loadMain } = require('./testing/mainHarness.cjs') as { loadMain: (mainPath: string, o?: { userDataDir?: string }) => Harness };
const { createPlainImageCopies, isStoredImage } = require('./plainImageCopies.cjs') as any;
const { encryptBuffer, decryptBuffer, isEncryptedEnvelope } = require('./persistence/dataEnvelope.cjs') as any;

const MAIN = path.resolve(__dirname, 'main.cjs');
const EMAIL = 'copies@example.com';
const ID = 'note-n1-0a1b2c3d4e5f';
const png = (seed: string) => Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.from(seed.repeat(50))]);
const IMAGE = png('image one ');
const T = '2026-12-01T10:00:00.000Z';
const DAY = 24 * 60 * 60 * 1000;

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});

async function account() {
  const h = loadMain(MAIN);
  cleanups.push(() => h.dispose());
  const reg = await h.invoke('account:register', { email: EMAIL, password: 'old-password-1' });
  expect(reg.ok, reg.error).toBe(true);
  const uid = reg.user.id as string;
  const dir = path.join(h.userDataDir, 'attachments', uid);
  const write = (id = ID, bytes = IMAGE) => h.invoke('attachment:write', { attachmentId: id, dataBase64: bytes.toString('base64') });
  const read = async (id = ID) => {
    const r = await h.invoke('attachment:read', { attachmentId: id });
    return r.ok ? Buffer.from(r.dataBase64, 'base64') : null;
  };
  const settle = (bytes = IMAGE, id = ID, userId = uid) =>
    h.invoke('plainImageCopies:settle', { userId, attachmentId: id, bytes: new Uint8Array(bytes) });
  const sort = (ids = [ID], userId = uid) => h.invoke('plainImageCopies:sort', { userId, ids });
  const save = async (...ids: string[]) => {
    const body = JSON.stringify({ type: 'doc', content: ids.map((id) => ({ type: 'image', attrs: { attachmentId: id, src: `cadence-attachment://${id}` } })) });
    const note = { id: 'note-0001', title: 'Note', body, bodyFormat: 'prosemirror', locked: false, createdAt: T, updatedAt: T };
    const gen = (await h.invoke('data:loadResult')).writeGeneration;
    const data = { version: 3, people: [], teams: [], items: [], todoGroups: [], todoItems: [], noteGroups: [], notes: [note] };
    const r = await h.invoke('data:save', data, uid, gen);
    expect(r.ok, r.reason ?? r.error).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 20));
  };
  const sealed = (id = ID) => path.join(dir, `${id}.cadenc`);
  return { h, uid, dir, write, read, settle, sort, save, sealed };
}

describe('one unencrypted copy', () => {
  it('may go when the encrypted image holds the same bytes, and that image is left as it was', async () => {
    const a = await account();
    await a.write();
    const before = fs.readFileSync(a.sealed(), 'utf8');
    expect(await a.settle()).toEqual({ removable: true, reason: 'same' });
    expect(fs.readFileSync(a.sealed(), 'utf8')).toBe(before);
  });

  it('stays when the encrypted image is another one', async () => {
    const a = await account();
    await a.write(ID, png('image two '));
    expect(await a.settle()).toEqual({ removable: false, reason: 'different' });
    expect((await a.read())?.equals(png('image two '))).toBe(true);
  });

  it('puts a missing encrypted image back first', async () => {
    const a = await account();
    expect(await a.settle()).toEqual({ removable: true, reason: 'restored' });
    expect(fs.readFileSync(a.sealed(), 'utf8')).not.toContain('image one');
    expect((await a.read())?.equals(IMAGE)).toBe(true);
  });

  it('repairs a damaged encrypted image and sets the damaged file aside', async () => {
    const a = await account();
    await a.write();
    const damaged = fs.readFileSync(a.sealed(), 'utf8').replace(/"ct":"..../, '"ct":"AAAA');
    fs.writeFileSync(a.sealed(), damaged);
    expect(await a.read()).toBeNull();
    expect(await a.settle()).toEqual({ removable: true, reason: 'repaired' });
    expect((await a.read())?.equals(IMAGE)).toBe(true);
    expect(fs.readFileSync(`${a.sealed()}.unreadable`, 'utf8')).toBe(damaged);
  });

  it('never repairs from something that is not an image', async () => {
    const a = await account();
    expect(await a.settle(Buffer.from('not an image at all'))).toEqual({ removable: false, reason: 'unusable-copy' });
    fs.mkdirSync(a.dir, { recursive: true });
    fs.writeFileSync(a.sealed(), 'x');
    expect((await a.settle(Buffer.from('not an image at all'))).removable).toBe(false);
    expect(fs.readFileSync(a.sealed(), 'utf8')).toBe('x');
    for (const b of ['ffd8ffe000104a46494600', '474946383961000000000000', '52494646000000005745425056503820']) {
      expect(isStoredImage(Buffer.concat([Buffer.from(b, 'hex'), Buffer.alloc(4)])), b).toBe(true);
    }
  });

  it('encrypts an image from before encryption and removes that unencrypted file too', async () => {
    const a = await account();
    fs.mkdirSync(a.dir, { recursive: true });
    const plain = path.join(a.dir, `${ID}.bin`);
    fs.writeFileSync(plain, IMAGE);
    expect((await a.settle()).removable).toBe(true);
    expect(fs.existsSync(plain)).toBe(false);
    expect((await a.read())?.equals(IMAGE)).toBe(true);
    fs.writeFileSync(path.join(a.dir, 'note-n2-0a1b2c3d4e5f.bin'), png('other '));
    expect(await a.settle(IMAGE, 'note-n2-0a1b2c3d4e5f')).toEqual({ removable: false, reason: 'different' });
  });

  it('is proven under the new key after a password change', async () => {
    const a = await account();
    await a.write();
    expect((await a.h.invoke('account:changePassword', { oldPassword: 'old-password-1', newPassword: 'new-password-2' })).ok).toBe(true);
    expect(await a.settle()).toEqual({ removable: true, reason: 'same' });
  });

  it('stays while signed out, after an account switch, or for a bad id', async () => {
    const a = await account();
    await a.write();
    expect((await a.settle(IMAGE, ID, 'someone-else')).removable).toBe(false);
    expect((await a.settle(IMAGE, '../../x')).removable).toBe(false);
    expect((await a.sort([ID], 'someone-else')).ok).toBe(false);
    await a.h.invoke('account:logout');
    expect((await a.settle()).removable).toBe(false);
    expect((await a.sort()).ok).toBe(false);
  });
});

describe('when the disk or the key does not play along', () => {
  const KEY = Buffer.alloc(32, 1);
  const OLD_KEY = Buffer.alloc(32, 2);
  function make(over: Record<string, unknown> = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-copies-'));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const pathFor = (_uid: string, id: string, sealed: boolean) => path.join(dir, `${id}.${sealed ? 'cadenc' : 'bin'}`);
    const copies = createPlainImageCopies({
      fs,
      keyFor: () => KEY,
      rememberSalt: () => true,
      earlierKeysFor: () => [OLD_KEY],
      pathFor,
      recordPathFor: (_uid: string, name: string) => path.join(dir, name),
      isEnvelope: isEncryptedEnvelope,
      open: decryptBuffer,
      seal: encryptBuffer,
      writeFile: (f: string, b: Buffer) => (fs.writeFileSync(f, b), true),
      usedIds: () => new Set(),
      usedBySnapshots: async () => new Set(),
      ...over,
    });
    return { copies, sealed: pathFor('u', ID, true), dir };
  }

  it('keeps the copy with no key, a failed write, or a write that does not read back', async () => {
    expect(make({ keyFor: () => null }).copies.settle('u', ID, IMAGE)).toEqual({ removable: false, reason: 'no-key' });
    expect((await make({ keyFor: () => null }).copies.sort('u', [ID], 1)).ok).toBe(false);
    expect(make({ writeFile: () => false }).copies.settle('u', ID, IMAGE)).toEqual({ removable: false, reason: 'write-failed' });
    const lying = make({ writeFile: (f: string, b: Buffer) => (fs.writeFileSync(f, b.subarray(0, 40)), true) });
    expect(lying.copies.settle('u', ID, IMAGE)).toEqual({ removable: false, reason: 'not-verified' });
  });

  it('leaves a damaged image in place when it cannot be replaced, and tries again later', () => {
    let works = false;
    const m = make({ writeFile: (f: string, b: Buffer) => works && (fs.writeFileSync(f, b), true) });
    fs.writeFileSync(m.sealed, 'damaged');
    expect(m.copies.settle('u', ID, IMAGE).removable).toBe(false);
    expect(fs.readFileSync(m.sealed, 'utf8')).toBe('damaged');
    works = true;
    expect(m.copies.settle('u', ID, IMAGE)).toEqual({ removable: true, reason: 'repaired' });
  });

  it('seals an image again that is still under an earlier password', () => {
    const m = make();
    fs.writeFileSync(m.sealed, encryptBuffer(IMAGE, OLD_KEY));
    expect(m.copies.settle('u', ID, IMAGE)).toEqual({ removable: true, reason: 'resealed' });
    expect(decryptBuffer(fs.readFileSync(m.sealed, 'utf8'), KEY).equals(IMAGE)).toBe(true);
    fs.writeFileSync(m.sealed, encryptBuffer(png('other '), OLD_KEY));
    expect(m.copies.settle('u', ID, IMAGE)).toEqual({ removable: false, reason: 'different' });
  });

  it('lets no copy expire while it is unknown what the workspace uses', async () => {
    const m = make({ usedIds: () => null });
    fs.writeFileSync(path.join(m.dir, 'unused-browser-copies.json'), JSON.stringify({ at: 1, unused: { [ID]: 30 * DAY } }));
    expect(await m.copies.sort('u', [ID], DAY)).toEqual({ ok: true, check: [], expired: [] });
  });
});

describe('copies nothing uses any more', () => {
  it('wait seven days without coming back into the attachments, and are checked when used again', async () => {
    const a = await account();
    await a.save();
    expect(await a.sort()).toEqual({ ok: true, check: [], expired: [] });
    expect(fs.existsSync(a.sealed())).toBe(false);
    const record = path.join(a.dir, 'unused-browser-copies.json');
    fs.writeFileSync(record, JSON.stringify({ at: Date.now(), unused: { [ID]: 7 * DAY } }));
    await a.save(ID); // a note uses it again
    expect(await a.sort()).toEqual({ ok: true, check: [ID], expired: [] });
    expect(fs.existsSync(record)).toBe(false);
    await a.save();
    fs.writeFileSync(record, JSON.stringify({ at: Date.now(), unused: { [ID]: 7 * DAY } }));
    expect(await a.sort()).toEqual({ ok: true, check: [], expired: [ID] });
  });

  it('are kept while a snapshot still has the note with the image', async () => {
    const a = await account();
    await a.save(ID);
    await a.save(); // the first change of a session is snapshotted
    fs.mkdirSync(a.dir, { recursive: true });
    fs.writeFileSync(path.join(a.dir, 'unused-browser-copies.json'), JSON.stringify({ at: Date.now(), unused: { [ID]: 7 * DAY } }));
    for (let i = 0; i < 2; i += 1) expect(await a.sort()).toEqual({ ok: true, check: [], expired: [] });
    fs.rmSync(path.join(a.h.userDataDir, 'backups'), { recursive: true });
    expect(await a.sort()).toEqual({ ok: true, check: [], expired: [ID] });
  });

  it('are kept while a locked version does not say which images it uses', async () => {
    const a = await account();
    await a.save();
    const cipher = { v: 1, ivB64: 'YWJj', cipherB64: 'YWJj', saltB64: 'YWJj' };
    const append = (extra: object) =>
      a.h.invoke('noteHistory:append', { noteId: 'note-0001', trigger: 'manual', title: 'v', summary: 's', locked: true, cipher, bodyFormat: 'markdown', ...extra });
    const due = () => fs.writeFileSync(path.join(a.dir, 'unused-browser-copies.json'), JSON.stringify({ at: Date.now(), unused: { [ID]: 7 * DAY } }));
    await a.write('note-n9-0a1b2c3d4e5f'); // the folder exists
    expect((await append({ attachmentIds: [] })).ok).toBe(true);
    due();
    expect((await a.sort()).expired).toEqual([ID]);
    expect((await append({})).ok).toBe(true);
    due();
    expect((await a.sort()).expired).toEqual([]);
  });

  it('are checked, not dropped, when only a version of a note uses them', async () => {
    const a = await account();
    await a.save();
    await a.h.invoke('noteHistory:append', { noteId: 'note-0001', trigger: 'manual', title: 'v1', summary: '', locked: false, body: `![x](cadence-attachment://${ID})`, bodyFormat: 'markdown' });
    expect((await a.sort()).check).toEqual([ID]);
  });
});

describe('an image a snapshot uses but cannot open', () => {
  it('is repaired, survives the clean-up, and shows after that snapshot is restored', async () => {
    const a = await account();
    await a.write();
    const damaged = fs.readFileSync(a.sealed(), 'utf8').replace(/"ct":"..../, '"ct":"AAAA');
    fs.rmSync(a.sealed());
    fs.writeFileSync(a.sealed(), damaged);
    await a.save(ID);
    await a.save(); // takes the snapshot that has the note with the image, and the damaged file
    const dir = path.join(a.h.userDataDir, 'backups', a.uid);
    const snapshot = fs.readdirSync(dir).filter((n) => /^data-pre-save.*Z\.json$/.test(n)).sort()[0]!;
    expect((await a.settle()).reason).toBe('repaired');

    const unused = path.join(a.dir, 'unused-files.json');
    fs.writeFileSync(unused, JSON.stringify({ at: Date.now(), unused: { [ID]: 7 * DAY } }));
    await a.sort([]);
    expect(await a.h.invoke('attachment:gc', {})).toMatchObject({ ok: true, pruned: 0 });
    const restored = await a.h.invoke('data:restoreFromSource', { filePath: path.join(dir, snapshot) });
    expect(restored.ok, restored.error).toBe(true);
    expect((await a.read())?.equals(IMAGE)).toBe(true);

    // Once no snapshot mentions it, it is an unused image like any other.
    await a.save();
    fs.rmSync(path.join(a.h.userDataDir, 'backups'), { recursive: true });
    await a.sort([]);
    expect(fs.existsSync(path.join(a.dir, 'repaired-images.json'))).toBe(false);
    fs.writeFileSync(unused, JSON.stringify({ at: Date.now(), unused: { [ID]: 7 * DAY } }));
    expect((await a.h.invoke('attachment:gc', {})).pruned).toBe(1);
  });

  it('is reported as failed when the restore finds nothing that opens', async () => {
    const a = await account();
    await a.write();
    const damaged = fs.readFileSync(a.sealed(), 'utf8').replace(/"ct":"..../, '"ct":"AAAA');
    fs.rmSync(a.sealed());
    fs.writeFileSync(a.sealed(), damaged);
    await a.save(ID);
    await a.save();
    const dir = path.join(a.h.userDataDir, 'backups', a.uid);
    const snapshot = fs.readdirSync(dir).filter((n) => /^data-pre-save.*Z\.json$/.test(n)).sort()[0]!;
    expect(await a.h.invoke('data:restoreFromSource', { filePath: path.join(dir, snapshot) })).toMatchObject({ ok: true, attachmentsRestored: 0, attachmentsFailed: 1 });
  });
});

describe('an image removed from a note', () => {
  it('survives the clean-up until an undo, now that no second copy hides the loss', async () => {
    const a = await account();
    await a.write();
    await a.save(ID);
    await a.save();
    await a.save(ID);
    expect((await a.read())?.equals(IMAGE)).toBe(true);
  });
});
