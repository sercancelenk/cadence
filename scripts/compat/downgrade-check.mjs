#!/usr/bin/env node
/**
 * Release check: what happens to data written by the CURRENT code when an OLDER release opens it?
 *
 *   node scripts/compat/downgrade-check.mjs <git-ref-of-older-release>
 *
 * Two scenarios run back to back, each a full round trip:
 *   a. the current build writes the data (seed.mjs: notes, tasks, teams, images, history, plus archived and plain
 *      records of every kind the Archive feature touches), then the user changes the password (seals history);
 *   b. the OLDER build (checked out into a throwaway worktree) opens a copy, edits one unrelated note and saves
 *      through its own parser, serialiser and the same `data:save` IPC, then closes;
 *   c. the CURRENT build opens that result and saves again.
 *
 * The notes include one with an attached file, which also goes through the older build's own editor schema.
 * Notes, tasks, teams and the images notes use must be identical, and so must every record of every archive kind
 * (ids, order, content: exit code 1 otherwise). Note history, the archive flags and the active tab ids are only
 * reported: docs/COMPATIBILITY.md lists what an older build is known to hide or replace. The second scenario has
 * every Document and JSON/YAML tab archived. A third one changes the password in the older build: images and files
 * must then open here, either directly or after the screen that asks for the earlier password or codes (electron/earlierPassword.cjs).
 * The records carry labels, which no older build shows: each has to keep its own through all of it.
 * A last one has the older build edit, delete, move, archive, finish and drag tasks that have sub-tasks, with its own
 * actions: every other task must still be there, unchanged, and no sub-task may be hidden behind a parent it lost.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { editorRoundTrip, loadRenderer, rendererSave } from './renderer.mjs';
import { ARCHIVE_IMAGES, EDITED_NOTE_ID, EMAIL, FAMILIES, FILE_DOC, FILE_ID, PASSWORD, PIN, REPAIRED_ID, canon, compareArchive, labelsLost, readArchive, readBack, seed, seedArchive, wait } from './seed.mjs';

const require = createRequire(import.meta.url);
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ref = process.argv[2];
if (!ref) {
  console.error('Usage: node scripts/compat/downgrade-check.mjs <git-ref-of-older-release>');
  process.exit(1);
}
const { loadMain } = require(path.join(root, 'electron', 'testing', 'mainHarness.cjs'));
const NEW_PASSWORD = 'compat-new-password-2';
const EDITED_BODY = 'Edited by the older build to force a save';

const commit = execFileSync('git', ['rev-parse', '--verify', `${ref}^{commit}`], { cwd: root, encoding: 'utf8' }).trim();
// realpath: the harness clears Node's module cache by path, and the cache is keyed by real paths (/var -> /private/var).
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-downgrade-')));
const worktree = path.join(scratch, 'wt');
execFileSync('git', ['worktree', 'add', '--detach', worktree, commit], { cwd: root, stdio: 'ignore' });
fs.symlinkSync(path.join(root, 'node_modules'), path.join(worktree, 'node_modules'));

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const yn = (v) => (v ? 'yes' : 'NO');
let failed = false;
const fail = (msg) => {
  console.log(`✗ ${msg}`);
  failed = true;
};

/** The renderer's view of the active tab ids after loading `stored` (what the user would be looking at). */
const activeIds = (renderer, stored) => {
  const d = renderer.model.normalizeData(stored);
  const tabs = (list) => (list ?? []).length;
  return { activeDocumentTabId: d.activeDocumentTabId ?? null, activeStructuredTabId: d.activeStructuredTabId ?? null, documentTabs: tabs(d.utilityDocumentTabs), structuredTabs: tabs(d.utilityStructuredTabs) };
};

function printComparison(title, cmp, { strict }) {
  console.log(`  ${title}`);
  console.log('    kind             records  intact  content  archived kept  archivedAt kept');
  for (const r of cmp.rows) {
    const kept = (n) => (r.flagged ? `${n}/${r.flagged}` : '-');
    console.log(`    ${r.kind.padEnd(16)} ${String(r.records).padStart(7)}  ${yn(r.intact).padEnd(6)}  ${yn(r.content).padEnd(7)}  ${kept(r.archived).padEnd(13)}  ${kept(r.archivedAt)}`);
    if (strict && (!r.intact || !r.content)) fail(`${title}: ${r.kind} changed`);
  }
  if (strict && !cmp.images) fail(`${title}: archive images differ`);
  console.log(`    archive images identical: ${yn(cmp.images)}`);
  const topLevel = cmp.topLevel.filter((k) => !['activeDocumentTabId', 'activeStructuredTabId'].includes(k));
  console.log(`    other top-level keys that differ: ${topLevel.length ? topLevel.join(', ') : 'none'}`);
  if (strict && topLevel.length) fail(`${title}: top-level keys changed: ${topLevel.join(', ')}`);
}

async function scenario(name, { allTabs }, ctx) {
  console.log(`\n== ${name} (${commit.slice(0, 7)})`);
  const currentMain = path.join(root, 'electron', 'main.cjs');
  let current;
  let older;
  let again;
  try {
    // a. The current build writes the data, then the user changes the password (the case that seals history).
    current = loadMain(currentMain);
    const { uid } = await seed(current);
    await seedArchive(current, uid, ctx.current, { allTabs });
    const changed = await current.invoke('account:changePassword', { oldPassword: PASSWORD, newPassword: NEW_PASSWORD });
    if (!changed.ok) throw new Error(`password change failed: ${changed.error}`);
    const before = await readBack(current);
    const a = await readArchive(current);
    await wait(800);
    const copy = path.join(scratch, `userData-${name}`);
    fs.cpSync(current.userDataDir, copy, { recursive: true });
    // An import that was cut off: the older build must not mind the note about it.
    const importNote = path.join(copy, `cadence-import-${uid}.json`);
    const cutOff = { id: 'cut-off', kind: 'zip', path: '/backup.zip', size: 1, mtimeMs: 1, fromGeneration: 0, replaced: true, startedAt: '2026-12-20T09:00:00.000Z' };
    fs.writeFileSync(importNote, JSON.stringify({ v: 1, imports: [cutOff] }));

    // b. The older build opens the copy, forces a real save through its own renderer code, closes.
    const mainJs = fs.readFileSync(path.join(worktree, 'electron', 'main.cjs'), 'utf8');
    const needsLegacyInit = !mainJs.includes("initNoteHistory(() => app.getPath('userData'), (uid)");
    older = loadMain(path.join(worktree, 'electron', 'main.cjs'), { userDataDir: copy, legacyHistoryInit: needsLegacyInit });
    const login = await older.invoke('account:login', { email: EMAIL, password: NEW_PASSWORD });
    if (!login.ok) throw new Error(`the older build cannot sign in: ${login.error}`);
    const olderView = activeIds(ctx.older, a.stored);
    const saved = await rendererSave(older, ctx.older, login.user.id, (d) => ({
      ...d,
      notes: d.notes.map((n) => (n.id === EDITED_NOTE_ID ? { ...n, body: EDITED_BODY, updatedAt: new Date().toISOString() } : n)),
    }));
    await wait(500); // the deferred attachment clean-up runs after a save
    const after = await readBack(older);
    const b = await readArchive(older);
    older.dispose();
    older = undefined;
    if (b.stored.notes.find((n) => n.id === EDITED_NOTE_ID)?.body !== EDITED_BODY) fail('the older build did not persist its edit (the save did not happen)');
    else console.log(`  the older build saved (write generation ${saved.writeGeneration}) and the edit is on disk`);

    // c. The current build opens the result and saves again.
    again = loadMain(currentMain, { userDataDir: copy });
    const relogin = await again.invoke('account:login', { email: EMAIL, password: NEW_PASSWORD });
    if (!relogin.ok) throw new Error(`the current build cannot sign in again: ${relogin.error}`);
    await again.invoke('auth:verify', { pin: PIN });
    const { imports } = await again.invoke('backupImport:unfinished');
    if (imports.length !== 1 || imports[0].id !== 'cut-off') fail('the note about a cut-off import did not survive the older build');
    const currentView = activeIds(ctx.current, b.stored);
    await rendererSave(again, ctx.current, relogin.user.id, (d) => d);
    await wait(300);
    const c = await readArchive(again);

    // Existing guarantees: notes, tasks, teams and the images notes use.
    const must = [
      // The one note the older build edited is checked on its own below.
      ['notes', same(before.notes.filter((n) => n.id !== EDITED_NOTE_ID), after.notes.filter((n) => n.id !== EDITED_NOTE_ID))],
      ['tasks', same(before.todos, after.todos)],
      ['teams', same(before.teams, after.teams)],
      ['images', same(before.images, after.images)],
    ];
    for (const [label, ok] of must) {
      console.log(`${ok ? '✓' : '✗'} ${label} identical`);
      if (!ok) failed = true;
    }
    const revs = (x) => Object.values(x.history).flat().length;
    console.log(`  note history: ${revs(before)} revisions written by the current build, ${revs(after)} visible to ${commit.slice(0, 7)} (reported, not a failure)`);

    printComparison(`a -> b (current wrote, ${commit.slice(0, 7)} saved)`, compareArchive(a, b), { strict: true });
    const ac = compareArchive(a, c);
    printComparison('a -> c (current opened and saved the result)', ac, { strict: true });
    for (const [step, x] of [['as written', a], ['after the older build saved', b], ['after the current build saved again', c]]) {
      const lost = labelsLost(x.stored);
      if (lost.length) fail(`labels lost ${step}: ${lost.join(', ')}`);
    }
    // The edited note is the only expected change.
    const edited = (x) => x.stored.notes.find((n) => n.id === EDITED_NOTE_ID)?.body;
    if (edited(c) !== EDITED_BODY) fail('the edit was lost between b and c');

    console.log('  active tabs:');
    console.log(`    as written by the current build : ${JSON.stringify({ activeDocumentTabId: a.stored.activeDocumentTabId ?? null, activeStructuredTabId: a.stored.activeStructuredTabId ?? null })}`);
    console.log(`    as read by ${commit.slice(0, 7)}                : ${JSON.stringify(olderView)}`);
    console.log(`    as saved by ${commit.slice(0, 7)}               : ${JSON.stringify({ activeDocumentTabId: b.stored.activeDocumentTabId ?? null, activeStructuredTabId: b.stored.activeStructuredTabId ?? null })}`);
    console.log(`    as read by the current build   : ${JSON.stringify(currentView)}`);
    console.log(`    as saved by the current build  : ${JSON.stringify({ activeDocumentTabId: c.stored.activeDocumentTabId ?? null, activeStructuredTabId: c.stored.activeStructuredTabId ?? null })}`);
    for (const id of [...Object.keys(ARCHIVE_IMAGES), FILE_ID, REPAIRED_ID]) if (!c.images[id]) fail(`image ${id} is missing after step c`);
  } catch (err) {
    fail(err instanceof Error ? err.stack ?? err.message : String(err));
  } finally {
    current?.dispose();
    older?.dispose();
    again?.dispose();
  }
}

/** Someone goes back to the older release and changes the password there, then comes back. */
async function passwordChangedThere(ctx, how) {
  console.log(`\n== the password is ${how} in the older build (${commit.slice(0, 7)})`);
  const currentMain = path.join(root, 'electron', 'main.cjs');
  const open = [];
  const start = (...args) => {
    const h = loadMain(...args);
    open.push(h);
    return h;
  };
  try {
    const first = start(currentMain);
    const { uid, recoveryCodes } = await seed(first);
    await seedArchive(first, uid, ctx.current, { allTabs: false });
    const before = await readBack(first);
    const a = await readArchive(first);
    const ids = [...Object.keys(before.images), ...Object.keys(a.images)];
    const read = async (h) => Object.fromEntries(await Promise.all(ids.map(async (id) => {
      const r = await h.invoke('attachment:read', { attachmentId: id });
      return [id, r.ok ? r.dataBase64 : null];
    })));
    const images = await read(first);
    if (Object.values(images).some((v) => !v)) fail('an image is missing before the older build runs');
    await wait(800);
    const copy = path.join(scratch, `userData-there-${how.split(' ')[0]}`);
    fs.cpSync(first.userDataDir, copy, { recursive: true });
    const record = path.join(copy, 'key-salts', `${uid}.json`);
    const recorded = fs.readFileSync(record);

    // The older build: change the password, save, let its clean-up run, quit, sign in again, save again.
    const mainJs = fs.readFileSync(path.join(worktree, 'electron', 'main.cjs'), 'utf8');
    const options = { userDataDir: copy, legacyHistoryInit: !mainJs.includes("initNoteHistory(() => app.getPath('userData'), (uid)") };
    const withCodes = how !== 'changed';
    for (const run of ['change', 'later']) {
      const older = start(path.join(worktree, 'electron', 'main.cjs'), options);
      const must = async (...args) => {
        const r = await older.invoke(...args);
        if (!r.ok) throw new Error(`${args[0]} failed in the older build: ${r.error}`);
      };
      if (run === 'later') await must('account:login', { email: EMAIL, password: NEW_PASSWORD });
      else if (withCodes) await must('account:recoverWithCodes', { email: EMAIL, codes: recoveryCodes, newPassword: NEW_PASSWORD });
      else {
        await must('account:login', { email: EMAIL, password: PASSWORD });
        await must('account:changePassword', { oldPassword: PASSWORD, newPassword: NEW_PASSWORD });
      }
      await rendererSave(older, ctx.older, uid, (d) => d);
      await older.invoke('attachment:gc', {});
      await wait(500);
      await older.invoke('account:logout');
    }
    // A build that has the record itself (2026.12.97 on) keeps it up to date with the new password.
    const knowsRecord = mainJs.includes("'./keySalts.cjs'");
    if (!fs.existsSync(record)) fail('the salt record is gone');
    else if (!knowsRecord && !fs.readFileSync(record).equals(recorded)) fail('the older build touched the salt record');
    else console.log(`✓ the salt record is ${knowsRecord ? 'kept by the older build itself' : 'as it was'}`);

    const again = start(currentMain, { userDataDir: copy });
    const login = await again.invoke('account:login', { email: EMAIL, password: NEW_PASSWORD });
    if (!login.ok) throw new Error(`the current build cannot sign in again: ${login.error}`);
    const after = await readBack(again);
    for (const kind of ['notes', 'todos', 'teams']) if (!same(before[kind], after[kind])) fail(`${kind} differ after the password change there`);
    const pin = await again.invoke('auth:verify', { pin: PIN });
    if (!pin.ok) throw new Error('the PIN does not unlock the current build');
    const direct = await read(again);
    const closed = ids.filter((id) => direct[id] !== images[id]);
    // Guards the check itself: 2026.10.82 to 84 do leave the images behind, the later ones do not.
    const leavesBehind = !mainJs.includes('stageUserSidecars');
    if (closed.length !== (leavesBehind ? ids.length : 0)) fail(`${closed.length} images and files are closed after the password change there`);
    const offered = (await again.invoke('account:earlierPassword')).closed;
    if (!!offered !== leavesBehind) fail(`the screen for the earlier password is ${offered ? '' : 'not '}offered`);
    if (leavesBehind) {
      // Once with the earlier password and once, on a copy, with the recovery codes of that time.
      const copy2 = `${copy}-codes`;
      fs.cpSync(copy, copy2, { recursive: true });
      const second = start(currentMain, { userDataDir: copy2 });
      await second.invoke('account:login', { email: EMAIL, password: NEW_PASSWORD });
      await second.invoke('auth:verify', { pin: PIN });
      for (const [h, secret] of [[again, { password: PASSWORD }], [second, { codes: recoveryCodes }]]) {
        const wrong = await h.invoke('account:openWithEarlierPassword', { password: 'some-other-password' });
        if (wrong.ok) fail('opened with a wrong password');
        const r = await h.invoke('account:openWithEarlierPassword', secret);
        if (!r.ok || r.failed || Object.values(r.left).some(Boolean)) fail(`not everything opened: ${JSON.stringify(r)}`);
        const now = await read(h);
        for (const id of ids) if (now[id] !== images[id]) fail(`image or file ${id} is not what it was`);
        const back = await readBack(h);
        for (const [noteId, revisions] of Object.entries(before.history)) {
          const have = new Map(back.history[noteId].map((v) => [v.id, v.bodySha]));
          for (const v of revisions) if (have.get(v.id) !== v.bodySha) fail(`a version of ${noteId} is missing`);
        }
        if ((await h.invoke('account:earlierPassword')).closed) fail('the screen is still offered');
      }
    }
    console.log(`✓ ${closed.length} of ${ids.length} images and files were closed${leavesBehind ? '; the earlier password, and the recovery codes of that time, opened all of them and every version' : ''}`);
  } catch (err) {
    fail(err instanceof Error ? err.stack ?? err.message : String(err));
  } finally {
    for (const h of open) h.dispose();
  }
}

/** The older build knows no sub-tasks. It changes parents with its own actions, then the current build opens the result. */
async function parentsChangedThere(ctx) {
  console.log(`\n== parents of sub-tasks are changed in the older build (${commit.slice(0, 7)})`);
  const open = [];
  const start = (...args) => {
    const h = loadMain(...args);
    open.push(h);
    return h;
  };
  try {
    const currentMain = path.join(root, 'electron', 'main.cjs');
    const first = start(currentMain);
    const { uid } = await seed(first);
    await seedArchive(first, uid, ctx.current, { allTabs: false });
    const a = (await readArchive(first)).stored.todoItems;
    const tree = (items) => ctx.current.model.todoTree(items);
    const id = (name, part) => `td-${name}-${part}`;
    const subs = (name) => ['sub1', 'sub2', 'sub3', 'sub4'].map((part) => id(name, part));
    for (const name of FAMILIES) if (tree(a).childrenOf.get(id(name, 'parent0'))?.length !== 4) fail(`the current build did not write the sub-tasks of ${name}`);
    await wait(500);
    const copy = path.join(scratch, 'userData-parents');
    fs.cpSync(first.userDataDir, copy, { recursive: true });

    const mainJs = fs.readFileSync(path.join(worktree, 'electron', 'main.cjs'), 'utf8');
    const older = start(path.join(worktree, 'electron', 'main.cjs'), { userDataDir: copy, legacyHistoryInit: !mainJs.includes("initNoteHistory(() => app.getPath('userData'), (uid)") });
    const login = await older.invoke('account:login', { email: EMAIL, password: PASSWORD });
    if (!login.ok) throw new Error(`the older build cannot sign in: ${login.error}`);
    const act = ctx.older.actions;
    const parent = (name) => id(name, 'parent0');
    await rendererSave(older, ctx.older, uid, (d) => [
      (x) => act.updateTodoItem(x, parent('edited'), { title: 'Renamed there' }),
      (x) => act.updateTodoItem(x, id('edited', 'sub1'), { title: 'Sub renamed there' }),
      (x) => act.removeTodoItem(x, parent('deleted')),
      (x) => act.updateTodoItem(x, parent('moved'), { groupId: 'tg-arch-0002' }),
      (x) => act.updateTodoItem(x, parent('archived'), { archived: true }),
      (x) => act.setTodoStatus(x, parent('done'), 'done'),
      (x) => act.reorderTodoItem(x, parent('dragged'), 'tg-arch-0001', id('edited', 'sub2')),
    ].reduce((x, apply) => apply(x), d));
    await wait(300);

    const again = start(currentMain, { userDataDir: copy });
    const relogin = await again.invoke('account:login', { email: EMAIL, password: PASSWORD });
    if (!relogin.ok) throw new Error(`the current build cannot sign in again: ${relogin.error}`);
    await rendererSave(again, ctx.current, uid, (d) => d);
    const stored = (await readArchive(again)).stored;
    const c = stored.todoItems;
    const unlabelled = labelsLost(stored);
    if (unlabelled.length) fail(`labels lost: ${unlabelled.join(', ')}`);
    const now = new Map(c.map((t) => [t.id, t]));
    const missing = a.filter((t) => !now.has(t.id)).map((t) => t.id);
    if (!same(missing, [parent('deleted')])) fail(`tasks missing: ${missing.join(', ') || 'not even the deleted one'}`);
    if (c.length !== a.length - 1) fail(`${c.length} tasks, expected ${a.length - 1}`);
    // Everything the older build was not asked to change is as it was; a drag renumbers a list.
    const touched = new Set([...FAMILIES.map(parent), id('edited', 'sub1')]);
    const rest = ({ sortOrder: _order, ...t }) => canon(t);
    for (const t of a) if (!touched.has(t.id) && now.has(t.id) && rest(t) !== rest(now.get(t.id))) fail(`${t.id} changed`);
    if (now.get(parent('edited'))?.title !== 'Renamed there' || now.get(id('edited', 'sub1'))?.title !== 'Sub renamed there') fail('an edit made there is lost');
    for (const name of FAMILIES) if (now.get(parent(name)) && now.get(parent(name)).body !== a.find((t) => t.id === parent(name)).body) fail(`the description of ${name} changed`);
    const { parentOf, childrenOf } = tree(c);
    for (const name of ['edited', 'archived', 'done', 'dragged']) if (!same([...(childrenOf.get(parent(name)) ?? [])].map((t) => t.id).sort(), subs(name))) fail(`${name} lost its sub-tasks`);
    // The parent is gone, or in another list: its sub-tasks are ordinary tasks here.
    for (const name of ['deleted', 'moved']) for (const sub of subs(name)) if (parentOf.has(sub)) fail(`${sub} still counts as a sub-task`);
    if (!failed) console.log(`✓ all ${c.length} other tasks are there; sub-tasks of a deleted or moved parent are ordinary tasks, the rest keep their parent`);
  } catch (err) {
    fail(err instanceof Error ? err.stack ?? err.message : String(err));
  } finally {
    for (const h of open) h.dispose();
  }
}

try {
  const ctx = {
    current: loadRenderer(root, scratch, 'current', { actions: true }),
    older: loadRenderer(worktree, scratch, 'older', { actions: true }),
  };
  // A note with an attached file, opened and saved in the older build's own editor.
  const edited = editorRoundTrip(worktree, scratch, 'older', FILE_DOC);
  if (canon(edited.doc) !== canon(FILE_DOC) || edited.ids[0] !== FILE_ID) fail('the older editor changes a note with an attached file');
  else console.log(`✓ the editor of ${commit.slice(0, 7)} keeps an attached file (name, description, id) and counts it as used`);
  await scenario('mixed: archived and plain records', { allTabs: false }, ctx);
  await scenario('every Document and JSON/YAML tab archived', { allTabs: true }, ctx);
  await passwordChangedThere(ctx, 'changed');
  await passwordChangedThere(ctx, 'reset with the recovery codes');
  await parentsChangedThere(ctx);
} catch (err) {
  fail(err instanceof Error ? err.stack ?? err.message : String(err));
} finally {
  try {
    execFileSync('git', ['worktree', 'remove', '--force', worktree], { cwd: root, stdio: 'ignore' });
  } catch {
    /* removed with the scratch folder below */
  }
  fs.rmSync(scratch, { recursive: true, force: true });
}
console.log(failed ? '\nFAILED' : '\nOK');
process.exit(failed ? 1 : 0);
