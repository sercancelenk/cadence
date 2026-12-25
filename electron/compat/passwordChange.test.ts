import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { gunzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { attachmentBridge, createBrowserStore, unpackFolder } from '../../scripts/compat/browser-copies.mjs';
import { compactAppDataForPersist, normalizeData } from '../../src/core/model';
import { retirePlainImageCopies } from '../../src/lib/retirePlainImageCopies';
import { attachmentDbName, readAttachmentBlobForSync } from '../../src/lib/richTextAttachmentStore';

/**
 * People who changed the password in 2026.10.82, 2026.10.83 or 2026.10.84 and update to this build. Those releases
 * left every image under the old key, which nobody has any more; the images showed only through the unencrypted copy
 * in the window. This build removes those copies (B16), so each image must first be written again under the new key.
 * The data was made by the releases' own code: scripts/compat/make-password-change-fixtures.mjs.
 */
const require = createRequire(import.meta.url);
type Harness = { userDataDir: string; invoke: (channel: string, ...args: unknown[]) => Promise<any>; dispose: () => void };
const { loadMain } = require('../testing/mainHarness.cjs') as { loadMain: (mainPath: string, o?: { userDataDir?: string }) => Harness };

type Seen = {
  notes: { id: string; title: string; bodySha: string }[];
  todos: unknown[];
  teams: string[];
  history: Record<string, { id: string; title: string; bodySha: string }[]>;
  images: Record<string, string | null>;
  snapshots: Record<string, boolean>;
};
type Expected = {
  email: string;
  password: string;
  recoveryCodes: string[];
  userId: string;
  used: Record<'richNote' | 'lockedNote' | 'versionOnly' | 'snapshotOnly' | 'noCopy' | 'undone' | 'afterChange', string>;
  bytes: Record<string, string>;
  inOctober: Seen;
  in96: Seen;
};

const MAIN = path.resolve(__dirname, '..', 'main.cjs');
const DIR = path.resolve(__dirname, 'password-change-fixtures');
const cases = fs.readdirSync(DIR).map((n) => n.replace(/\.json\.gz$/, ''));
const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');
const DAY = 24 * 60 * 60 * 1000;

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (window as { cadence?: unknown }).cadence;
});

async function open(name: string, { signIn = true } = {}) {
  const packed = JSON.parse(gunzipSync(fs.readFileSync(path.join(DIR, `${name}.json.gz`))).toString('utf8'));
  const e = packed.expected as Expected;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-pwchange-'));
  const userDataDir = path.join(root, 'userData');
  unpackFolder(packed, userDataDir);
  cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }));

  const hooks: { beforeDelete?: (name: string, id: string) => void } = {};
  const browser = createBrowserStore(hooks);
  browser.load(packed.browserCopies);
  vi.stubGlobal('indexedDB', browser.indexedDB);

  let h!: Harness;
  let password = e.password;
  const start = () => {
    h?.dispose();
    h = loadMain(MAIN, { userDataDir });
    cleanups.push(() => h.dispose());
    (window as { cadence?: unknown }).cadence = {
      ...attachmentBridge(h),
      plainImageCopiesSort: (p: unknown) => h.invoke('plainImageCopies:sort', p),
      plainImageCopySettle: (p: unknown) => h.invoke('plainImageCopies:settle', p),
    };
  };
  const login = async () => {
    const r = await h.invoke('account:login', { email: e.email, password });
    expect(r.ok, r.error).toBe(true);
  };
  /** Quit and start again, signed in. */
  const restart = async () => {
    start();
    await login();
  };
  start();
  if (signIn) await login();

  const uid = e.userId;
  const encrypted = async (id: string) => {
    const r = await h.invoke('attachment:read', { attachmentId: id });
    return r.ok ? sha(Buffer.from(r.dataBase64, 'base64')) : null;
  };
  /** Each image the way the note editor gets it. */
  const shown = async () => {
    const out: Record<string, string | null> = {};
    for (const id of Object.keys(e.bytes)) {
      const blob = await readAttachmentBlobForSync(id, uid);
      out[id] = blob ? sha(Buffer.from(await blob.arrayBuffer())) : null;
    }
    return out;
  };
  const rest = async () => {
    const d = await h.invoke('data:load');
    const history: Seen['history'] = {};
    for (const noteId of Object.keys(e.in96.history)) {
      const list = await h.invoke('noteHistory:list', { noteId });
      history[noteId] = [];
      for (const { id } of list.revisions) {
        const r = await h.invoke('noteHistory:read', { noteId, revisionId: id });
        history[noteId]!.push({ id, title: r.revision.title, bodySha: sha(Buffer.from(r.revision.body ?? '')) });
      }
      history[noteId]!.sort((a, b) => a.id.localeCompare(b.id));
    }
    return {
      notes: d.notes.map((n: any) => ({ id: n.id, title: n.title, bodySha: sha(Buffer.from(n.body ?? '')) })).sort((a: any, b: any) => a.id.localeCompare(b.id)),
      todos: d.todoItems.map((t: any) => ({ id: t.id, text: t.text, done: t.done })).sort((a: any, b: any) => a.id.localeCompare(b.id)),
      teams: d.teams.map((t: any) => t.id).sort(),
      history,
    };
  };
  const { notes, todos, teams, history } = e.in96;
  return {
    e, uid, hooks, browser, encrypted, shown, rest, start, login, restart,
    get h() {
      return h;
    },
    setPassword: (p: string) => (password = p),
    pass: () => retirePlainImageCopies(uid, { pauseMs: 0 }),
    copies: () => [...(browser.dbs.get(attachmentDbName(uid))?.keys() ?? [])],
    wanted: { notes, todos, teams, history },
    sealedFile: (id: string) => path.join(userDataDir, 'attachments', uid, `${id}.cadenc`),
    saveAsWindow: async (edit: (d: any) => any = (d) => d) => {
      const now = await h.invoke('data:loadResult');
      const r = await h.invoke('data:save', compactAppDataForPersist(edit(normalizeData(now.data))), uid, now.writeGeneration);
      expect(r.ok, r.reason ?? r.error).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 60));
    },
  };
}

it('there is data for every way and every release that did this', () => {
  expect(cases.sort()).toEqual(
    ['v2026.10.82', 'v2026.10.83', 'v2026.10.84'].flatMap((r) => [`${r}-changed`, `${r}-codes`, `${r}-via-2026.12.96`]),
  );
});

describe.each(cases)('updating with %s', (name) => {
  it('is the case it says it is: images show, but only the one added later opens from its encrypted file', async () => {
    const t = await open(name);
    const { noCopy, afterChange } = t.e.used;
    for (const id of Object.keys(t.e.bytes)) expect(await t.encrypted(id), id).toBe(id === afterChange ? t.e.bytes[id] : null);
    // The one thing already lost before the update: it never had a copy. Its file is still there.
    expect(t.e.inOctober.images).toEqual({ ...t.e.bytes, [noCopy]: null });
    expect(fs.existsSync(t.sealedFile(noCopy))).toBe(true);
  });

  it('shows every image, note, task and version before, during and after the copies go', async () => {
    const t = await open(name);
    const { noCopy, snapshotOnly } = t.e.used;
    const everyImage = t.e.in96.images;
    expect(await t.shown()).toEqual(everyImage);
    expect(await t.rest()).toEqual(t.wanted);
    const damaged = fs.readFileSync(t.sealedFile(noCopy));

    // During: after each single step everything still shows, and no copy goes before its image opens from disk.
    const bridge = (window as any).cadence;
    const settle = bridge.plainImageCopySettle;
    const opensOnDisk = new Map<string, string | null>();
    bridge.plainImageCopySettle = async (p: { attachmentId: string }) => {
      const r = await settle(p);
      expect(await t.shown()).toEqual(everyImage);
      opensOnDisk.set(p.attachmentId, await t.encrypted(p.attachmentId));
      return r;
    };
    t.hooks.beforeDelete = (_db, id) => {
      if (opensOnDisk.get(id) !== t.e.bytes[id]) throw new Error(`the copy of ${id} went too early`);
    };
    expect(await t.pass()).toEqual({ removed: 7, kept: 1 });
    expect(opensOnDisk.size).toBe(7);

    // After, and after a restart: from the encrypted files alone, but for the image only a snapshot still needs.
    expect(t.copies()).toEqual([snapshotOnly]);
    await t.restart();
    expect(await t.shown()).toEqual(everyImage);
    for (const id of Object.keys(t.e.bytes)) if (id !== noCopy && id !== snapshotOnly) expect(await t.encrypted(id), id).toBe(t.e.bytes[id]);
    expect(await t.rest()).toEqual(t.wanted);
    // What nobody can open is left alone.
    expect(fs.readFileSync(t.sealedFile(noCopy)).equals(damaged)).toBe(true);
    expect(await t.pass()).toEqual({ removed: 0, kept: 1 });
  });

  it('puts the salt of the current key on record at sign-in, also when no copy is left to remove', async () => {
    const t = await open(name);
    const file = path.join(t.h.userDataDir, 'key-salts', `${t.uid}.json`);
    const current = () => JSON.parse(fs.readFileSync(path.join(t.h.userDataDir, 'cadence-accounts.json'), 'utf8')).users[0].encSalt;
    const recorded = () => JSON.parse(fs.readFileSync(file, 'utf8')).salts.map((s: { salt: string }) => s.salt);
    expect(recorded()).toEqual([current()]);
    // Signed in for weeks without a new sign-in: the pass does it as well.
    fs.rmSync(file);
    t.browser.dbs.clear();
    expect(await t.pass()).toEqual({ removed: 0, kept: 0 });
    expect(recorded()).toEqual([current()]);
  });

  it('lists the versions and automatic snapshots 2026.12.96 lists, and opens the same ones', async () => {
    const t = await open(name);
    const { backups } = await t.h.invoke('data:listSources');
    const opens = Object.fromEntries(backups.map((b: any) => [b.name, !!(b.decryptable && b.counts)]));
    for (const [snapshot, was] of Object.entries(t.e.in96.snapshots)) if (snapshot in t.e.inOctober.snapshots || name.includes('via')) expect(opens[snapshot], snapshot).toBe(was);
    expect(t.e.in96.history).toEqual(t.e.inOctober.history);
    expect((await t.rest()).history).toEqual(t.e.in96.history);
  });

  it('keeps the copy of an image only a snapshot uses until the snapshot is restored, then repairs it', async () => {
    const t = await open(name);
    const { snapshotOnly } = t.e.used;
    vi.spyOn(Date, 'now');
    const real = Date.now();
    for (let day = 0; day <= 20; day += 1) {
      vi.mocked(Date.now).mockReturnValue(real + day * DAY);
      await t.pass();
    }
    vi.mocked(Date.now).mockRestore();
    expect(t.copies()).toEqual([snapshotOnly]);

    const { backups } = await t.h.invoke('data:listSources');
    let restored = false;
    for (const b of backups.filter((x: any) => x.decryptable && !x.name.includes('-shard-'))) {
      const r = await t.h.invoke('data:restoreFromSource', { filePath: b.path });
      expect(r.ok, r.error).toBe(true);
      restored = (await t.h.invoke('data:load')).notes.some((n: any) => n.id === 'note-snapshot-0001');
      if (restored) break;
    }
    expect(restored).toBe(true);
    const everyImage = t.e.in96.images;
    expect(await t.shown()).toEqual(everyImage);
    await t.pass();
    expect(await t.encrypted(snapshotOnly)).toBe(t.e.bytes[snapshotOnly]);
    expect(await t.shown()).toEqual(everyImage);
  });

  it('repairs them for someone who first signs in here with the recovery codes', async () => {
    const t = await open(name, { signIn: false });
    const r = await t.h.invoke('account:recoverWithCodes', { email: t.e.email, codes: t.e.recoveryCodes, newPassword: 'compat-new-password-9' });
    expect(r.ok, r.error).toBe(true);
    t.setPassword('compat-new-password-9');
    expect(await t.shown()).toEqual(t.e.in96.images);
    expect(await t.pass()).toEqual({ removed: 7, kept: 1 });
    await t.restart();
    expect(await t.shown()).toEqual(t.e.in96.images);
    expect(await t.rest()).toEqual(t.wanted);
  });

  it('keeps them through a password change here, before or after the pass, and through a save and the clean-up', async () => {
    const t = await open(name);
    const change = async (to: string) => {
      const r = await t.h.invoke('account:changePassword', { oldPassword: current, newPassword: to });
      expect(r.ok, r.error).toBe(true);
      current = to;
      t.setPassword(to);
    };
    let current = t.e.password;
    await change('compat-new-password-7');
    expect(await t.shown()).toEqual(t.e.in96.images);
    await t.saveAsWindow();
    expect((await t.h.invoke('attachment:gc', {})).ok).toBe(true);
    expect(await t.pass()).toEqual({ removed: 7, kept: 1 });
    await change('compat-new-password-8');
    await t.saveAsWindow();
    expect((await t.h.invoke('attachment:gc', {})).ok).toBe(true);
    await t.restart();
    expect(await t.shown()).toEqual(t.e.in96.images);
    expect((await t.rest()).history).toEqual(t.wanted.history);
  });
});

// One folder is enough: the pass is the same code for all of them, and this tries every point in turn.
it('keeps everything when the app is killed at any point of the pass', async () => {
  let finished = false;
  let killed = 0;
  // Every change to a file or to the window's store counts; from the chosen one on, none gets through any more.
  for (let killAt = 0; !finished; killAt += 1) {
    const t = await open('v2026.10.82-changed');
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
    t.hooks.beforeDelete = step;
    const result = await t.pass().catch(() => null);
    [...spies, ...quiet].forEach((s) => s.mockRestore());
    t.hooks.beforeDelete = undefined;
    finished = count < killAt;
    if (!finished) killed += 1;
    else expect(result).toEqual({ removed: 7, kept: 1 });

    await t.restart();
    const at = `killed at change ${killAt}`;
    expect(await t.shown(), at).toEqual(t.e.in96.images);
    await t.pass();
    expect(t.copies(), at).toEqual([t.e.used.snapshotOnly]);
    expect(await t.shown(), at).toEqual(t.e.in96.images);
    expect((await t.rest()).notes, at).toEqual(t.wanted.notes);
  }
  // Guards the test itself: the pass does change files this way.
  expect(killed).toBeGreaterThan(20);
}, 120_000);
