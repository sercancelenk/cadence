import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { gunzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { unpackFolder } from '../../scripts/compat/browser-copies.mjs';

/**
 * Someone went back to 2026.10.82 or 2026.10.84, changed (or reset) the password there and came back: images, files
 * and versions are still under the earlier key. The earlier password or codes open them for good (earlierPassword.cjs).
 * The data was made by those releases' own code: scripts/compat/make-password-change-fixtures.mjs went-back.
 */
const require = createRequire(import.meta.url);
type Harness = { userDataDir: string; invoke: (channel: string, ...args: unknown[]) => Promise<any>; dispose: () => void };
const { loadMain } = require('../testing/mainHarness.cjs') as { loadMain: (mainPath: string, o?: { userDataDir?: string }) => Harness };

type Revision = { id: string; title: string; bodySha: string };
type Expected = {
  email: string;
  password: string;
  earlierPassword: string;
  firstPassword: string;
  earlierCodes: string[];
  userId: string;
  used: { versionOnly: string; afterChange: string };
  gone: string[];
  bytes: Record<string, string>;
  notes: unknown[];
  historyBefore: Record<string, Revision[]>;
  historyThere: Record<string, Revision[]>;
};
const MAIN = path.resolve(__dirname, '..', 'main.cjs');
const DIR = path.resolve(__dirname, 'went-back-fixtures');
const cases = fs.readdirSync(DIR).map((n) => n.replace(/\.json\.gz$/, ''));
const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');
const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id);
const NOTHING = { images: 0, files: 0, versions: 0 };

const cleanups: Array<() => void> = [];
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  while (cleanups.length) cleanups.pop()!();
});

async function open(name: string) {
  const packed = JSON.parse(gunzipSync(fs.readFileSync(path.join(DIR, `${name}.json.gz`))).toString('utf8'));
  const e = packed.expected as Expected;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-wentback-'));
  const userDataDir = path.join(root, 'userData');
  unpackFolder(packed, userDataDir);
  cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }));
  let password = e.password;
  let h!: Harness;
  const restart = async () => {
    h?.dispose();
    h = loadMain(MAIN, { userDataDir });
    cleanups.push(() => h.dispose());
    const r = await h.invoke('account:login', { email: e.email, password });
    expect(r.ok, r.error).toBe(true);
    expect((await h.invoke('auth:verify', { pin: '1234' })).ok).toBe(true);
  };
  await restart();
  const images = async () => {
    const out: Record<string, string | null> = {};
    for (const id of Object.keys(e.bytes)) {
      const r = await h.invoke('attachment:read', { attachmentId: id });
      out[id] = r.ok ? sha(Buffer.from(r.dataBase64, 'base64')) : null;
    }
    return out;
  };
  const versions = async () => {
    const out: Record<string, Revision[] | null> = {};
    for (const noteId of Object.keys(e.historyBefore)) {
      const list = await h.invoke('noteHistory:list', { noteId });
      if (!list.ok) {
        out[noteId] = null;
        continue;
      }
      out[noteId] = [];
      for (const { id } of list.revisions) {
        const r = await h.invoke('noteHistory:read', { noteId, revisionId: id });
        out[noteId]!.push({ id, title: r.revision.title, bodySha: sha(Buffer.from(r.revision.body ?? '')) });
      }
      out[noteId]!.sort(byId);
    }
    return out;
  };
  const notes = async () =>
    (await h.invoke('data:load')).notes.map((n: any) => ({ id: n.id, title: n.title, bodySha: sha(Buffer.from(n.body ?? '')) })).sort(byId);
  const record = path.join(userDataDir, 'key-salts', `${e.userId}.json`);
  return {
    e, restart, images, versions, notes, userDataDir,
    get h() {
      return h;
    },
    setPassword: (p: string) => (password = p),
    status: async () => (await h.invoke('account:earlierPassword')).closed,
    unlock: (secret: { password: string } | { codes: string[] }) => h.invoke('account:openWithEarlierPassword', secret),
    salts: () => JSON.parse(fs.readFileSync(record, 'utf8')).salts as { salt: string; keptUnder?: string[] }[],
    record,
    snapshotsOpen: async () => {
      const { backups } = await h.invoke('data:listSources');
      return backups.filter((b: any) => /^data-/.test(b.name) && !b.name.includes('-shard-')).map((b: any) => !!(b.decryptable && b.counts));
    },
    /** Every sealed file as it is on disk, to show that nothing was touched. */
    onDisk: () => {
      const out: Record<string, string> = {};
      for (const dir of ['attachments', 'note-history']) {
        for (const f of fs.readdirSync(path.join(userDataDir, dir), { recursive: true, withFileTypes: true })) {
          if (f.isFile()) out[path.join(f.parentPath, f.name)] = sha(fs.readFileSync(path.join(f.parentPath, f.name)));
        }
      }
      return out;
    },
    /** All images, files and versions of both times. */
    whole: async () => {
      expect(await images()).toEqual({ ...e.bytes, ...Object.fromEntries(e.gone.map((id) => [id, null])) });
      const all = Object.fromEntries(Object.keys(e.historyBefore).map((id) => [id, [...new Map([...e.historyBefore[id]!, ...e.historyThere[id]!].map((r) => [r.id, r])).values()].sort(byId)]));
      expect(await versions()).toEqual(all);
      expect(await notes()).toEqual(e.notes);
    },
  };
}

it('there is data for a changed password and for one reset with the codes', () => {
  expect(cases.sort()).toEqual(['v2026.10.82-changed', 'v2026.10.84-codes']);
});

describe.each(cases)('back from %s', (name) => {
  it('is the case it says it is: notes are fine, images, the file and versions are closed, and it is offered', async () => {
    const t = await open(name);
    const { afterChange, versionOnly } = t.e.used;
    for (const [id, now] of Object.entries(await t.images())) expect(now, id).toBe(id === afterChange ? t.e.bytes[id] : null);
    expect(await t.notes()).toEqual(t.e.notes);
    // Deleted by that release: only a version it could not read used it (a known gap, docs/COMPATIBILITY.md).
    expect(t.e.gone).toEqual([versionOnly]);
    expect(await t.status()).toEqual({ images: 3, files: 1, versions: 5, codes: true });
  });

  it.each(['password', 'codes'] as const)('opens everything with the earlier %s, for good', async (way) => {
    const t = await open(name);
    const snapshotsBefore = (await t.snapshotsOpen()).filter(Boolean).length;
    const r = await t.unlock(way === 'password' ? { password: t.e.earlierPassword } : { codes: t.e.earlierCodes });
    expect(r).toEqual({ ok: true, opened: { images: 3, files: 1, versions: 5 }, left: NOTHING, failed: 0, more: false });
    await t.whole();
    expect(await t.status()).toBeNull();
    // The entry is gone, the snapshots of that time open again, also those from before an earlier password change.
    expect(t.salts()).toHaveLength(1);
    const snapshots = await t.snapshotsOpen();
    expect(snapshotsBefore).toBeLessThan(snapshots.length);
    expect(snapshots.every(Boolean)).toBe(true);

    await t.restart();
    await t.whole();
    const changed = await t.h.invoke('account:changePassword', { oldPassword: t.e.password, newPassword: 'compat-new-password-7' });
    expect(changed.ok, changed.error).toBe(true);
    t.setPassword('compat-new-password-7');
    await t.h.invoke('attachment:gc', {});
    await t.restart();
    await t.whole();
    expect((await t.snapshotsOpen()).every(Boolean)).toBe(true);
    expect(t.salts()).toHaveLength(1);
  });

  it('changes nothing for a wrong password or wrong codes, and slows down guessing', async () => {
    const t = await open(name);
    // Signing in seals the versions that release wrote unsealed, in the background.
    await new Promise((resolve) => setTimeout(resolve, 200));
    const before = t.onDisk();
    const record = fs.readFileSync(t.record, 'utf8');
    for (const secret of [{ password: 'not-the-one' }, { password: t.e.password }, { codes: Array(8).fill('AAAA-AAAA-AAAA-AAAA') }, { password: '' }, { codes: ['x'] }]) {
      expect(await t.unlock(secret)).toMatchObject({ ok: false, error: expect.stringMatching(/Nothing was changed|required/) });
    }
    expect(t.onDisk()).toEqual(before);
    expect(fs.readFileSync(t.record, 'utf8')).toBe(record);
    // All at once: they must not slip through one check together.
    await Promise.all(Array.from({ length: 12 }, (_, i) => t.unlock({ password: `guess-${i}` })));
    expect(await t.unlock({ password: t.e.earlierPassword })).toMatchObject({ ok: false, lockedOut: true });
    expect((await t.h.invoke('account:verifyPassword', { password: t.e.password })).ok).toBe(true);
  }, 30_000);

  it('still works after a password change and a new version here, before anyone was asked', async () => {
    const t = await open(name);
    const changed = await t.h.invoke('account:changePassword', { oldPassword: t.e.password, newPassword: 'compat-new-password-7' });
    expect(changed.ok, changed.error).toBe(true);
    t.setPassword('compat-new-password-7');
    await t.restart();
    expect(await t.status()).toEqual({ images: 3, files: 1, versions: 5, codes: true });
    expect((await t.unlock({ password: t.e.earlierPassword })).ok).toBe(true);
    await t.whole();
    expect((await t.snapshotsOpen()).every(Boolean)).toBe(true);
    expect(t.salts()).toHaveLength(1);
  });
});

it('an entry whose key was kept only under a password from before the trip back is not dropped', async () => {
  const t = await open('v2026.10.82-changed');
  const record = JSON.parse(fs.readFileSync(t.record, 'utf8'));
  // As a password change here leaves it when one image did not open, or when it fails: the salt named is not the current one.
  record.salts[0].keptUnder = ['ee'.repeat(16)];
  fs.writeFileSync(t.record, JSON.stringify(record));
  expect(await t.status()).toEqual({ images: 3, files: 1, versions: 5, codes: true });
  expect(await t.status()).not.toBeNull();
  expect((await t.unlock({ password: t.e.earlierPassword })).ok).toBe(true);
  await t.whole();
});

it('someone with a damaged image and a left-over salt is asked once, and only until the right password', async () => {
  const t = await open('v2026.10.82-changed');
  await t.unlock({ password: t.e.earlierPassword });
  const id = Object.keys(t.e.bytes).find((x) => !t.e.gone.includes(x))!;
  const file = path.join(t.userDataDir, 'attachments', t.e.userId, `${id}.cadenc`);
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/"ct":\s*"..../, '"ct":"AAAA'));
  const changed = await t.h.invoke('account:changePassword', { oldPassword: t.e.password, newPassword: 'compat-new-password-7' });
  expect(changed.ok, changed.error).toBe(true);
  // What 2026.12.98 to 100 left behind here: the old salt without any mark.
  const record = JSON.parse(fs.readFileSync(t.record, 'utf8'));
  expect(record.salts).toHaveLength(2);
  delete record.salts[0].keptUnder;
  fs.writeFileSync(t.record, JSON.stringify(record));
  expect(await t.status()).toMatchObject({ images: 1 });
  expect(await t.unlock({ password: t.e.password })).toMatchObject({ ok: true, opened: NOTHING, left: { images: 1 }, more: false });
  expect(await t.status()).toBeNull();
  expect(t.salts()).toHaveLength(1);
});

it('with a salt nobody was asked about, a later start reads only files that are new', async () => {
  const t = await open('v2026.10.82-changed');
  const sealed = path.join(t.userDataDir, 'attachments', t.e.userId, `${t.e.used.afterChange}.cadenc`);
  const others = fs.readdirSync(path.dirname(sealed)).filter((n) => n.endsWith('.cadenc') && n !== path.basename(sealed));
  const away = path.join(t.userDataDir, 'away');
  fs.mkdirSync(away);
  for (const n of others) fs.renameSync(path.join(path.dirname(sealed), n), path.join(away, n));
  fs.renameSync(path.join(t.userDataDir, 'note-history'), path.join(away, 'note-history'));
  expect(await t.status()).toBeNull();
  const now = Date.now();
  vi.useFakeTimers({ toFake: ['Date'], now: now + 120_000 });
  expect(await t.status()).toBeNull();
  const read = vi.spyOn(fs, 'readFileSync');
  vi.setSystemTime(now + 240_000);
  expect(await t.status()).toBeNull();
  expect(read.mock.calls.filter(([f]) => String(f).endsWith('.cadenc'))).toEqual([]);
  read.mockRestore();
  vi.useRealTimers();
  // One comes back from a snapshot, with its old time of writing.
  const record = JSON.parse(fs.readFileSync(t.record, 'utf8'));
  fs.writeFileSync(t.record, JSON.stringify({ ...record, lastLook: { ...record.lastLook, at: Date.now() } }));
  fs.renameSync(path.join(away, others[0]!), path.join(path.dirname(sealed), others[0]!));
  fs.utimesSync(path.join(path.dirname(sealed), others[0]!), new Date(0), new Date(0));
  expect(await t.status()).not.toBeNull();
});

it('a list of versions that cannot be read for a moment is never written back shorter', async () => {
  const t = await open('v2026.10.82-changed');
  const read = fs.readFileSync;
  const quiet = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  let hits = 0;
  const spy = vi.spyOn(fs, 'readFileSync').mockImplementation(((f: any, ...rest: any[]) => {
    if (/note-compat-0001.index\.json$/.test(String(f)) && (hits += 1) % 2 === 0) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
    return (read as any)(f, ...rest);
  }) as any);
  await t.unlock({ password: t.e.earlierPassword });
  spy.mockRestore();
  quiet.mockRestore();
  expect(hits).toBeGreaterThan(1);
  await t.status();
  expect(await t.status()).toBeNull();
  await t.whole();
});

it('says nothing and opens nothing while the PIN lock is up', async () => {
  const t = await open('v2026.10.82-changed');
  t.h.dispose();
  const h = loadMain(MAIN, { userDataDir: t.userDataDir });
  cleanups.push(() => h.dispose());
  await h.invoke('account:login', { email: t.e.email, password: t.e.password });
  expect(await h.invoke('account:earlierPassword')).toEqual({ closed: null });
  expect(await h.invoke('account:openWithEarlierPassword', { password: t.e.earlierPassword })).toMatchObject({ ok: false });
});

it('nobody else is asked, and no file is read to find that out', async () => {
  const t = await open('v2026.10.82-changed');
  await t.unlock({ password: t.e.earlierPassword });
  const read = vi.spyOn(fs, 'readFileSync');
  expect(await t.status()).toBeNull();
  expect(read.mock.calls.filter(([f]) => /attachments|note-history/.test(String(f)))).toEqual([]);
});

// Every change to a file counts; from the chosen one on, none gets through any more.
it('loses nothing when the app is killed at any point, and goes on by itself once the key was saved', async () => {
  let finished = false;
  let killed = 0;
  let wentOnAlone = 0;
  let saltStays = 0;
  for (let killAt = 0; !finished; killAt += 1) {
    const t = await open('v2026.10.84-codes');
    let count = 0;
    const step = () => {
      if (count >= killAt) throw new Error('the app is gone');
      count += 1;
    };
    const spies = (['openSync', 'writeSync', 'renameSync', 'copyFileSync', 'rmSync', 'unlinkSync'] as const).map((fn) => {
      const original = (fs as any)[fn] as (...a: any[]) => unknown;
      return vi.spyOn(fs as any, fn).mockImplementation(((...a: any[]) => {
        if (fn !== 'openSync' || String(a[1]).startsWith('w')) step();
        return original.apply(fs, a);
      }) as any);
    });
    const quiet = [vi.spyOn(console, 'error').mockImplementation(() => undefined), vi.spyOn(console, 'warn').mockImplementation(() => undefined)];
    await t.unlock({ codes: t.e.earlierCodes }).catch(() => null);
    [...spies, ...quiet].forEach((s) => s.mockRestore());
    finished = count < killAt;
    if (!finished) killed += 1;

    await t.restart();
    const at = `killed at change ${killAt}`;
    if ((await t.status()) === null) wentOnAlone += 1;
    else expect((await t.unlock({ codes: t.e.earlierCodes })).ok, at).toBe(true);
    await t.whole();
    expect(await t.status(), at).toBeNull();
    if (t.salts().length > 1) saltStays += 1;
  }
  expect(killed).toBeGreaterThan(30);
  // All but the first few: up to the key being on the list.
  expect(killed - wentOnAlone).toBeLessThan(12);
  // Killed right between saving the key and marking the salt: everything opens, only the used-up salt stays.
  expect(saltStays).toBeLessThan(5);
}, 240_000);
