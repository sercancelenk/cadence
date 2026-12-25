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
 * every Document and JSON/YAML tab archived.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { editorRoundTrip, loadRenderer, rendererSave } from './renderer.mjs';
import { ARCHIVE_IMAGES, EDITED_NOTE_ID, EMAIL, FILE_DOC, FILE_ID, PASSWORD, REPAIRED_ID, canon, compareArchive, readArchive, readBack, seed, seedArchive, wait } from './seed.mjs';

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

try {
  const ctx = {
    current: loadRenderer(root, scratch, 'current', { actions: true }),
    older: loadRenderer(worktree, scratch, 'older'),
  };
  // A note with an attached file, opened and saved in the older build's own editor.
  const edited = editorRoundTrip(worktree, scratch, 'older', FILE_DOC);
  if (canon(edited.doc) !== canon(FILE_DOC) || edited.ids[0] !== FILE_ID) fail('the older editor changes a note with an attached file');
  else console.log(`✓ the editor of ${commit.slice(0, 7)} keeps an attached file (name, description, id) and counts it as used`);
  await scenario('mixed: archived and plain records', { allTabs: false }, ctx);
  await scenario('every Document and JSON/YAML tab archived', { allTabs: true }, ctx);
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
