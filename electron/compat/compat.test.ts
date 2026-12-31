import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it } from 'vitest';
import * as actions from '../../src/core/actions';
import { compactAppDataForPersist, normalizeData, todoTree, type AppData } from '../../src/core/model';
// Shared with scripts/compat/downgrade-check.mjs, so both prove the same records.
import { ARCHIVE_IMAGES, ARCHIVE_KINDS, ARCHIVE_TARGETS, canon, FAMILIES, withArchiveRecords } from '../../scripts/compat/seed.mjs';

/**
 * The support window (docs/COMPATIBILITY.md): data written by each supported earlier release must open in this
 * build with nothing lost. The fixtures are real data folders made by those releases' own code
 * (scripts/compat/make-fixture.mjs); the expectations were read back from that code when the fixture was made.
 */
const require = createRequire(import.meta.url);
const { loadMain } = require('../testing/mainHarness.cjs') as {
  loadMain: (mainPath: string, o?: { userDataDir?: string }) => Harness;
};

type Harness = {
  userDataDir: string;
  invoke: (channel: string, ...args: unknown[]) => Promise<any>;
  has: (channel: string) => boolean;
  pickOpen: (paths: string[] | null) => void;
  pickSave: (p: string | null) => void;
  dispose: () => void;
};
type Expected = {
  email: string;
  password: string;
  pin: string;
  userId: string;
  recoveryCodes: string[] | null;
  notes: { id: string; title: string; bodySha: string }[];
  todos: { id: string; text: string; done: boolean }[];
  teams: string[];
  images: Record<string, string>;
  history: Record<string, { id: string; title: string; bodySha: string }[]>;
  exportFolder?: string;
  snapshots: string[];
};

const MAIN = path.resolve(__dirname, '..', 'main.cjs');
const FIXTURES = path.resolve(__dirname, 'fixtures');
const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');
const labels = (JSON.parse(fs.readFileSync(path.resolve(__dirname, 'releases.json'), 'utf8')) as { supported: { label: string }[] }).supported.map(
  (s) => s.label,
);

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});

function open(label: string) {
  const dir = path.join(FIXTURES, label);
  const expected = JSON.parse(fs.readFileSync(path.join(dir, 'expected.json'), 'utf8')) as Expected;
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), `cadence-compat-${label}-`));
  fs.cpSync(path.join(dir, 'userData'), userData, { recursive: true });
  const h = loadMain(MAIN, { userDataDir: userData });
  cleanups.push(() => {
    h.dispose();
    fs.rmSync(userData, { recursive: true, force: true });
  });
  return { h, expected, dir };
}

async function signIn(h: Harness, e: Expected) {
  const r = await h.invoke('account:login', { email: e.email, password: e.password });
  expect(r.ok, r.error).toBe(true);
}

async function snapshotOf(h: Harness) {
  const loaded = await h.invoke('data:load');
  const notes = (loaded.notes as { id: string; title: string; body?: string }[])
    .map((n) => ({ id: n.id, title: n.title, bodySha: sha(Buffer.from(n.body ?? '')) }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const todos = (loaded.todoItems as { id: string; text: string; done: boolean }[])
    .map((t) => ({ id: t.id, text: t.text, done: t.done }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const teams = (loaded.teams as { id: string }[]).map((t) => t.id).sort();
  const images: Record<string, string> = {};
  for (const id of ['attachment-compat-0001', 'attachment-compat-0002']) {
    const r = await h.invoke('attachment:read', { attachmentId: id });
    if (r.ok) images[id] = sha(Buffer.from(r.dataBase64, 'base64'));
  }
  const history: Expected['history'] = {};
  for (const noteId of ['note-compat-0001', 'note-compat-0002', 'note-compat-0003']) {
    const list = await h.invoke('noteHistory:list', { noteId });
    const revs: Expected['history'][string] = [];
    for (const meta of list.revisions as { id: string }[]) {
      const r = await h.invoke('noteHistory:read', { noteId, revisionId: meta.id });
      revs.push({ id: meta.id, title: r.revision.title, bodySha: sha(Buffer.from(r.revision.body ?? '')) });
    }
    history[noteId] = revs.sort((a, b) => a.id.localeCompare(b.id));
  }
  return { notes, todos, teams, images, history };
}

function wholeWorkspaceMatches(got: Awaited<ReturnType<typeof snapshotOf>>, e: Expected) {
  expect(got.notes).toEqual(e.notes);
  expect(got.todos).toEqual(e.todos);
  expect(got.teams).toEqual(e.teams);
  expect(got.images).toEqual(e.images);
  expect(got.history).toEqual(e.history);
}

describe('there is a fixture for every supported release', () => {
  it('lists every release since the support floor and each has its data', () => {
    // The support floor is permanent (docs/COMPATIBILITY.md): releases are added to the list, never dropped.
    for (const release of ['v2026.10.82', 'v2026.10.83', 'v2026.10.84', 'v2026.10.86']) expect(labels).toContain(release);
    for (const label of labels) {
      for (const file of ['expected.json', 'meta.json']) expect(fs.existsSync(path.join(FIXTURES, label, file)), `${label}/${file}`).toBe(true);
      expect(fs.existsSync(path.join(FIXTURES, label, 'userData'))).toBe(true);
    }
  });
});

describe.each(labels)('data written by release %s', (label) => {
  it('opens with every note, task, team, image and history revision it had', async () => {
    const { h, expected } = open(label);
    await signIn(h, expected);
    wholeWorkspaceMatches(await snapshotOf(h), expected);
  });

  it('still accepts its PIN', async () => {
    const { h, expected } = open(label);
    await signIn(h, expected);
    expect((await h.invoke('auth:verify', { pin: expected.pin })).ok).toBe(true);
    expect((await h.invoke('auth:verify', { pin: '0000' })).ok).toBe(false);
  });

  it('lists the snapshots it made, readable', async () => {
    const { h, expected } = open(label);
    await signIn(h, expected);
    const sources = await h.invoke('data:listSources');
    const names = (sources.backups as { name: string; decryptable: boolean; counts: unknown }[]).filter((b) => !b.name.includes('-shard-'));
    expect(names.length).toBeGreaterThanOrEqual(expected.snapshots.length);
    for (const b of names) expect(b.decryptable && b.counts, b.name).toBeTruthy();
  });

  it('keeps everything through a password change, and its old snapshots can still be restored afterwards', async () => {
    const { h, expected } = open(label);
    await signIn(h, expected);
    const changed = await h.invoke('account:changePassword', { oldPassword: expected.password, newPassword: 'compat-new-password-2' });
    expect(changed.ok, changed.error).toBe(true);
    wholeWorkspaceMatches(await snapshotOf(h), expected);

    const sources = await h.invoke('data:listSources');
    const oldest = (sources.backups as { name: string; path: string }[]).filter((b) => !b.name.includes('-shard-')).pop()!;
    const restored = await h.invoke('data:restoreFromSource', { filePath: oldest.path });
    expect(restored.ok, restored.error).toBe(true);
    const after = await snapshotOf(h);
    expect(after.images).toEqual(expected.images);
    expect(after.history).toEqual(expected.history);
  });

  it('keeps everything through a reset with its recovery codes', async () => {
    const { h, expected } = open(label);
    expect(expected.recoveryCodes).toBeTruthy();
    const r = await h.invoke('account:recoverWithCodes', { email: expected.email, codes: expected.recoveryCodes, newPassword: 'compat-new-password-3' });
    expect(r.ok, r.error).toBe(true);
    wholeWorkspaceMatches(await snapshotOf(h), expected);
  });

  it('can be exported again and imported by this build into a new account', async () => {
    const { h, expected, dir } = open(label);
    await signIn(h, expected);
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-compat-out-'));
    cleanups.push(() => fs.rmSync(out, { recursive: true, force: true }));
    h.pickSave(path.join(out, 'backup.zip'));
    const exported = await h.invoke('backupArchive:export', { data: await h.invoke('data:load') });
    expect(exported.ok, exported.error).toBe(true);

    const second = open(label);
    // A different account on a clean data folder.
    const fresh = loadMain(MAIN, {});
    cleanups.push(() => fresh.dispose());
    void second;
    void dir;
    expect((await fresh.invoke('account:register', { email: 'fresh@example.com', password: 'fresh-password-1' })).ok).toBe(true);
    fresh.pickOpen([path.join(out, 'backup.zip')]);
    const opened = await fresh.invoke('backupArchive:open');
    expect(opened.ok, opened.error).toBe(true);
    const gen = (await fresh.invoke('data:loadResult')).writeGeneration;
    const applied = await fresh.invoke('backupArchive:apply', { token: opened.token, workspace: opened.workspace, mode: 'replace', expectedGeneration: gen });
    expect(applied.ok, applied.error).toBe(true);
    wholeWorkspaceMatches(await snapshotOf(fresh), expected);
  });

  it("imports the full backup folder and the JSON export that release wrote", async () => {
    const { expected, dir } = open(label);
    const fresh = loadMain(MAIN, {});
    cleanups.push(() => fresh.dispose());
    expect((await fresh.invoke('account:register', { email: 'folder@example.com', password: 'fresh-password-1' })).ok).toBe(true);

    if (expected.exportFolder) {
      fresh.pickOpen([path.join(dir, 'exports', expected.exportFolder)]);
      const r = await fresh.invoke('data:importBundle');
      expect(r.ok, r.error).toBe(true);
      const got = await snapshotOf(fresh);
      expect(got.notes).toEqual(expected.notes);
      expect(got.images).toEqual(expected.images);
    }

    const json = path.join(dir, 'exports', 'workspace.json');
    fresh.pickOpen([json]);
    const opened = await fresh.invoke('backupArchive:open');
    expect(opened.ok, opened.error).toBe(true);
    expect(opened.kind).toBe('json');
    const gen = (await fresh.invoke('data:loadResult')).writeGeneration;
    expect((await fresh.invoke('backupArchive:apply', { token: opened.token, workspace: opened.workspace, mode: 'replace', expectedGeneration: gen })).ok).toBe(true);
    expect((await snapshotOf(fresh)).notes).toEqual(expected.notes);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Archive (optional `archived` / `archivedAt` on documents, JSON/YAML tabs, ERD, Sketch, person items, notes, lists,
// todos): old data must never look archived, archiving must stamp only the target, and backup / GC must keep it.
// ---------------------------------------------------------------------------------------------------------------

type Rec = { id: string; archived?: boolean; archivedAt?: string; [k: string]: unknown };
const stamped = (r: Rec) => r.archived === true || r.archivedAt !== undefined;
const sansFlags = (r: Rec) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== 'archived' && k !== 'archivedAt'));
/** Every archivable record of a workspace (raw JSON or parsed), tagged with its kind. */
const archivable = (ws: unknown) =>
  ARCHIVE_KINDS.map(([kind, key]: [string, string]) => ({ kind, records: ((ws as Record<string, Rec[] | undefined>)[key] ?? []) as Rec[] }));
const images = ARCHIVE_IMAGES as Record<string, Buffer>;

/** The ids the archive actions in scripts/compat/seed.mjs shelve (plus the fixture's own note and task below). */
const SEED_ARCHIVED_IDS = [
  'doc-arch-0001', 'yaml-arch-0001', 'erd-arch-0001', 'sketch-arch-0001', 'item-arch-0001',
  'note-arch-0001', 'ng-arch-0002', 'td-arch-0001', 'td-arch-0004', 'td-arch-0005', 'tg-arch-0002',
  ...FAMILIES.map((name: string) => `td-${name}-sub4`),
];

describe.each(labels)('archive and data written by release %s', (label) => {
  it('no record of that release looks archived when this build loads it', async () => {
    const { h, expected } = open(label);
    await signIn(h, expected);
    const parsed = normalizeData((await h.invoke('data:loadResult')).data);
    for (const { kind, records } of archivable(parsed)) {
      for (const r of records) expect(stamped(r), `${kind} ${r.id}`).toBe(false);
    }
    const total = archivable(parsed).reduce((n, k) => n + k.records.length, 0);
    expect(total).toBeGreaterThan(0);
  });

  it('archiving one record of each kind through the real actions stamps those and changes nothing else', async () => {
    const { h, expected } = open(label);
    await signIn(h, expected);
    const loaded = await h.invoke('data:loadResult');
    // The release's own data plus one record of each kind it could not hold, none archived yet.
    const before = normalizeData(withArchiveRecords(normalizeData(loaded.data)));
    let archived: AppData = before;
    for (const apply of ARCHIVE_TARGETS(actions, false) as Array<(d: AppData) => AppData>) archived = apply(archived);
    const ownNote = expected.notes[0]!.id;
    const ownTodo = expected.todos[0]!.id;
    archived = actions.patchNote(archived, ownNote, { archived: true });
    archived = actions.updateTodoItem(archived, ownTodo, { archived: true });

    // Persist through the real save path, read it back from disk, parse again.
    const saved = await h.invoke('data:save', compactAppDataForPersist(archived), expected.userId, loaded.writeGeneration);
    expect(saved.ok, saved.reason ?? saved.error).toBe(true);
    const after = normalizeData(await h.invoke('data:load'));

    // Tasks with sub-tasks next to that release's own tasks: every sub-task is still under its parent.
    for (const name of FAMILIES) expect(todoTree(after.todoItems).childrenOf.get(`td-${name}-parent0`), name).toHaveLength(4);
    const wanted = new Set([...SEED_ARCHIVED_IDS, ownNote, ownTodo]);
    const beforeKinds = archivable(before);
    for (const [i, { kind, records }] of archivable(after).entries()) {
      const was = beforeKinds[i]!.records;
      expect(records.map((r) => r.id), `${kind} ids and order`).toEqual(was.map((r) => r.id));
      for (const r of records) {
        const prior = was.find((w) => w.id === r.id)!;
        // Archiving a note, task or list goes through patchNote / updateTodoItem / update*Group, which bump `updatedAt`
        // and (tasks) clear `planFocusToday`: that is the action's documented effect. Every other record, and every
        // other field of those, must be equal; documents, JSON/YAML tabs, ERD, Sketch and person items are stamped only.
        const loose = wanted.has(r.id) && ['notes', 'todos', 'noteLists', 'todoLists'].includes(kind);
        const drop = (x: Rec) => {
          const { updatedAt: _u, planFocusToday: _p, ...rest } = sansFlags(x);
          return loose ? rest : sansFlags(x);
        };
        expect(canon(drop(r)), `${kind} ${r.id} content`).toBe(canon(drop(prior)));
        expect(r.archived === true, `${kind} ${r.id} archived`).toBe(wanted.has(r.id));
        expect(typeof r.archivedAt === 'string', `${kind} ${r.id} archivedAt`).toBe(wanted.has(r.id));
      }
    }
    // The release's own notes, tasks, teams, images and history are what its fixture says.
    const got = await snapshotOf(h);
    expect(got.notes.filter((n) => expected.notes.some((e) => e.id === n.id))).toEqual(expected.notes);
    expect(got.todos.filter((t) => expected.todos.some((e) => e.id === t.id))).toEqual(expected.todos);
    expect(got.teams).toEqual(expected.teams);
    expect(got.images).toEqual(expected.images);
    expect(got.history).toEqual(expected.history);
  });
});

describe('archived records in the current build', () => {
  /** A fresh account holding archived and plain records of every kind and two images only archived records use. */
  async function archivedAccount(email: string) {
    const h = loadMain(MAIN, {});
    cleanups.push(() => h.dispose());
    const reg = await h.invoke('account:register', { email, password: 'archive-password-1' });
    expect(reg.ok, reg.error).toBe(true);
    for (const [id, bytes] of Object.entries(images)) {
      expect((await h.invoke('attachment:write', { attachmentId: id, dataBase64: bytes.toString('base64') })).ok).toBe(true);
    }
    let data = normalizeData(withArchiveRecords(normalizeData(null)));
    for (const apply of ARCHIVE_TARGETS(actions, false) as Array<(d: AppData) => AppData>) data = apply(data);
    const gen = (await h.invoke('data:loadResult')).writeGeneration;
    const saved = await h.invoke('data:save', compactAppDataForPersist(data), reg.user.id, gen);
    expect(saved.ok, saved.reason ?? saved.error).toBe(true);
    return { h, uid: reg.user.id as string };
  }
  const readImages = async (h: Harness) => {
    const out: Record<string, string | null> = {};
    for (const id of Object.keys(images)) {
      const r = await h.invoke('attachment:read', { attachmentId: id });
      out[id] = r.ok ? sha(Buffer.from(r.dataBase64, 'base64')) : null;
    }
    return out;
  };
  const wantedImages = Object.fromEntries(Object.entries(images).map(([id, b]) => [id, sha(b)]));

  it('the account really holds archived records of every kind (guards the tests below)', async () => {
    const { h } = await archivedAccount('archived-guard@example.com');
    const stored = await h.invoke('data:load');
    for (const { kind, records } of archivable(stored)) {
      if (kind === 'people') continue;
      expect(records.some(stamped), kind).toBe(true);
    }
  });

  it('a .zip backup restored into a fresh profile keeps every archived record, its flags and its images', async () => {
    const { h } = await archivedAccount('archived-export@example.com');
    const stored = await h.invoke('data:load');
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-archive-out-'));
    cleanups.push(() => fs.rmSync(out, { recursive: true, force: true }));
    h.pickSave(path.join(out, 'backup.zip'));
    const exported = await h.invoke('backupArchive:export', { data: stored });
    expect(exported.ok, exported.error).toBe(true);

    const fresh = loadMain(MAIN, {});
    cleanups.push(() => fresh.dispose());
    expect((await fresh.invoke('account:register', { email: 'archived-import@example.com', password: 'fresh-password-1' })).ok).toBe(true);
    fresh.pickOpen([path.join(out, 'backup.zip')]);
    const opened = await fresh.invoke('backupArchive:open');
    expect(opened.ok, opened.error).toBe(true);
    const gen = (await fresh.invoke('data:loadResult')).writeGeneration;
    const applied = await fresh.invoke('backupArchive:apply', { token: opened.token, workspace: opened.workspace, mode: 'replace', expectedGeneration: gen });
    expect(applied.ok, applied.error).toBe(true);

    const restored = await fresh.invoke('data:load');
    const was = archivable(stored);
    for (const [i, { kind, records }] of archivable(restored).entries()) {
      expect(canon(records), kind).toBe(canon(was[i]!.records));
    }
    expect(await readImages(fresh)).toEqual(wantedImages);
  });

  it('the attachment clean-up keeps images used only by an archived note or an archived person item, and still removes a real orphan', async () => {
    const { h, uid } = await archivedAccount('archived-gc@example.com');
    const orphan = 'attachment-orphan-0001';
    expect((await h.invoke('attachment:write', { attachmentId: orphan, dataBase64: Buffer.from('orphan-bytes-'.repeat(10)).toString('base64') })).ok).toBe(true);
    const stored = await h.invoke('data:load');
    const note = (stored.notes as Rec[]).find((n) => n.id === 'note-arch-0001')!;
    const item = (stored.items as Rec[]).find((i) => i.id === 'item-arch-0001')!;
    expect(note.archived && item.archived).toBe(true);
    expect(String(note.body)).toContain('attachment-arch-0001');
    expect(String(item.body)).toContain('attachment-arch-0002');

    // The first pass only starts the wait (docs/BACKUP-RECOVERY-STANDARD.md, B15); once it is over the orphan goes.
    expect(await h.invoke('attachment:gc', {})).toMatchObject({ ok: true, pruned: 0 });
    const record = path.join(h.userDataDir, 'attachments', uid, 'unused-files.json');
    expect(Object.keys(JSON.parse(fs.readFileSync(record, 'utf8')).unused)).toEqual([orphan]);
    fs.writeFileSync(record, JSON.stringify({ at: Date.now(), unused: { [orphan]: 7 * 24 * 60 * 60 * 1000 } }));
    const gc = await h.invoke('attachment:gc', {});
    expect(gc.ok, gc.error).toBe(true);
    expect(gc.pruned).toBe(1);
    expect(await readImages(h)).toEqual(wantedImages);
    expect((await h.invoke('attachment:read', { attachmentId: orphan })).ok).toBe(false);
  });
});
