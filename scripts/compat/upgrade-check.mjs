#!/usr/bin/env node
/**
 * Release check: does the CURRENT code open what a published BETA wrote, without losing or changing anything?
 *
 *   node scripts/compat/upgrade-check.mjs                     # the latest stable and every beta after it (or the last eight), side by side
 *   node scripts/compat/upgrade-check.mjs v2026.12.97-beta.1  # one tag or commit
 *
 * The beta's own code (main process, parser, actions, serialiser, notes crypto, settings files; from a throwaway
 * worktree) writes the data: notes, tasks with sub-tasks, teams, images, an attached file, note versions, archived
 * records of every kind, a PIN, locked notes with their passphrase, pinned notes on the desktop, assistant access with
 * its record, and snapshots. Then the app "updates": the current code opens the same folder still signed in, saves, and
 * opens it a second time. Everything must be as the beta left it and nothing may warn. A second run changes the
 * password in the beta first.
 *
 * The stable releases have frozen fixtures instead (electron/compat); betas are checked from their tags.
 * Pinned notes and assistant access exist only on macOS: their files are written and read with each build's own
 * modules, the window and the helper program are not started here.
 */
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';
import { editorRoundTrip, loadRenderer, rendererSave } from './renderer.mjs';
import { EMAIL, FAMILIES, FILE_DOC, LOCKED_NOTES_PASSPHRASE, PASSWORD, PIN, canon, compareArchive, readArchive, readBack, seed, seedArchive, wait } from './seed.mjs';

const require = createRequire(import.meta.url);
const self = fileURLToPath(import.meta.url);
const root = path.join(path.dirname(self), '..', '..');
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

if (!process.argv[2]) {
  const semver = require('semver');
  const tags = git('tag', '-l', 'v2*').split('\n').filter((t) => semver.valid(t)).sort(semver.compare);
  const stable = tags.filter((t) => !semver.prerelease(t)).at(-1);
  if (!stable) throw new Error('no release tags found (git fetch --tags?)');
  const newer = tags.filter((t) => semver.gt(t, stable));
  const checked = [stable, ...(newer.length ? newer : tags.filter((t) => semver.prerelease(t)).slice(-8))];
  const results = await Promise.all(checked.map((tag) => new Promise((done) => {
    const run = spawn(process.execPath, [self, tag]);
    let out = '';
    for (const s of [run.stdout, run.stderr]) s.on('data', (d) => (out += d));
    run.on('close', (code) => (console.log(`=== ${tag}\n${out.trim()}\n`), done(code)));
  })));
  process.exit(results.some(Boolean) ? 1 : 0);
}

const commit = git('rev-parse', '--verify', `${process.argv[2]}^{commit}`);
const { loadMain } = require(path.join(root, 'electron', 'testing', 'mainHarness.cjs'));
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-upgrade-')));
const worktree = path.join(scratch, 'wt');
git('worktree', 'add', '--detach', worktree, commit);
fs.symlinkSync(path.join(root, 'node_modules'), path.join(worktree, 'node_modules'));

const NEW_PASSWORD = 'compat-new-password-2';
const RESET_PASSWORD = 'compat-reset-password-3';
const LOCKED_BODIES = { 'note-locked-0001': 'Locked by the beta, one', 'note-locked-0002': 'Locked by the beta, two' };
let failed = false;
const fail = (msg) => {
  console.log(`✗ ${msg}`);
  failed = true;
};
const same = (what, a, b) => canon(a) === canon(b) || fail(`${what} changed:\n    was ${canon(a)?.slice(0, 300)}\n    now ${canon(b)?.slice(0, 300)}`);

// Anything the app itself would log as a warning or an error while it opens the beta's data.
const complaints = [];
let listening = false;
for (const level of ['warn', 'error']) {
  console[level] = (...args) => listening && complaints.push(args.map(String).join(' ').slice(0, 300));
}

/** Stands in for the OS keychain, so the account stays signed in across the update as on a real machine. */
const keychain = {
  isEncryptionAvailable: () => true,
  encryptString: (text) => Buffer.from(`kc:${text}`),
  decryptString: (bytes) => bytes.toString().slice(3),
};
const open = [];
const start = (build, userDataDir) => {
  const h = loadMain(path.join(build, 'electron', 'main.cjs'), { userDataDir, safeStorage: keychain });
  open.push(h);
  return h;
};

function loadCrypto(build, tag) {
  const outfile = path.join(scratch, `${tag}-crypto.cjs`);
  buildSync({ entryPoints: [path.join(build, 'src', 'lib', 'notesCrypto.ts')], bundle: true, platform: 'node', format: 'cjs', outfile, logLevel: 'error' });
  return require(outfile);
}

/** The settings files of pinned notes and assistant access, through a build's own modules. */
function settingsOf(build, dir, uid) {
  const from = (...p) => require(path.join(build, 'electron', ...p));
  const key = crypto.createHash('sha256').update('settings key').digest();
  const seal = (text, k) => {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', k, iv);
    return JSON.stringify([iv, Buffer.concat([c.update(text, 'utf8'), c.final()]), c.getAuthTag()].map((b) => b.toString('base64')));
  };
  const unseal = (sealed, k) => {
    const [iv, body, tag] = JSON.parse(sealed).map((s) => Buffer.from(s, 'base64'));
    const d = crypto.createDecipheriv('aes-256-gcm', k, iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(body), d.final()]).toString('utf8');
  };
  const file = (name) => ({
    readText: () => (fs.existsSync(path.join(dir, name)) ? fs.readFileSync(path.join(dir, name), 'utf8') : null),
    writeText: (_id, text) => (fs.writeFileSync(path.join(dir, name), text), true),
    getKey: () => key,
    seal,
    open: unseal,
  });
  const { createAccessStore } = from('agentAccess', 'accessStore.cjs');
  const { createActivityLog } = from('agentAccess', 'activityLog.cjs');
  const prefs = from('stickies', 'prefs.cjs');
  const stickies = path.join(dir, prefs.STICKIES_FILENAME);
  return {
    uid,
    access: createAccessStore(file('check-access')),
    newClient: from('agentAccess', 'accessStore.cjs').newClient,
    activity: createActivityLog({ ...file('check-activity'), setAside: () => fail('the record of the assistant did not open') }),
    readStickies: () => prefs.loadStickyPrefs(fs, stickies),
    saveStickies: (raw, value) => prefs.saveStickyPrefs(fs, stickies, raw, value),
  };
}
const readSettings = (s) => ({ access: s.access.load(s.uid), activity: s.activity.list(s.uid, true).rows, stickies: s.readStickies().prefs });

function writeSettings(s) {
  const client = { ...s.newClient('codex', new Date('2026-12-20T09:00:00.000Z')), allowed: true };
  const grants = {
    noteLists: ['ng-arch-0001'], unlistedNotes: true, taskLists: ['tg-arch-0001'], hiddenNotes: ['note-arch-0002'], hiddenTasks: ['td-arch-0002'],
    write: { noteLists: ['ng-arch-0001'], unlistedNotes: false, taskLists: ['tg-arch-0001'] },
  };
  if (!s.access.save(s.uid, { enabled: true, stamp: 'compat-agent-stamp', grants, clients: [client], paused: false, recorded: true })) throw new Error('agent access was not saved');
  // Once through its own reader: a field that beta did not know yet must not be in its file.
  s.access.save(s.uid, s.access.load(s.uid).state);
  const line = { client: client.id, kind: 'codex', outcome: 'answered', hidden: 1 };
  s.activity.append(s.uid, { ...line, action: 'search', records: 2, ids: ['note-compat-0001', 'note-compat-0002'] });
  s.activity.append(s.uid, { ...line, action: 'add_task', records: 1, ids: ['td-agent-0001'], key: 'change-1', undo: { kind: 'remove', id: 'td-agent-0001' } }, { expected: true });
  const { raw, prefs } = s.readStickies();
  const place = (n) => ({ x: 100 * n, y: 80 * n, w: 300, h: 260, displayId: 1, color: 'yellow', onTop: n === 1, accountId: s.uid });
  Object.assign(prefs.entries, { 'note-compat-0001': place(1), 'note-compat-0002': place(2) });
  if (!s.saveStickies(raw, prefs).ok) throw new Error('pinned notes were not saved');
}

async function scenario(name, ctx, { passwordChanged }) {
  // The beta writes everything, then quits.
  const beta = start(worktree);
  const { uid, ...made } = await seed(beta);
  let codes = made.recoveryCodes;
  await seedArchive(beta, uid, ctx.beta, { allTabs: false });
  const { lock, masterKey } = await ctx.betaCrypto.createNotesLock(LOCKED_NOTES_PASSPHRASE);
  const ciphers = {};
  for (const [id, body] of Object.entries(LOCKED_BODIES)) ciphers[id] = await ctx.betaCrypto.encryptBodyWithMaster(masterKey, body);
  await rendererSave(beta, ctx.beta, uid, (d) => ({ ...d, notesLock: lock, notes: d.notes.map((n) => (ciphers[n.id] ? { ...n, cipher: ciphers[n.id] } : n)) }));
  let password = PASSWORD;
  if (passwordChanged) {
    const r = await beta.invoke('account:changePassword', { oldPassword: PASSWORD, newPassword: NEW_PASSWORD });
    if (!r.ok) throw new Error(`password change failed in the beta: ${r.error}`);
    password = NEW_PASSWORD;
    // A password change ends the old codes; the user writes down new ones.
    codes = (await beta.invoke('account:setupRecovery', { password })).recoveryCodes;
    if (!(await beta.invoke('account:confirmRecoverySetup')).ok) throw new Error('no new recovery codes in the beta');
  }
  const { loaded: _all, ...before } = await readBack(beta);
  const a = await readArchive(beta);
  if (Object.keys(before.images).length !== 2 || Object.keys(a.images).length !== 4) throw new Error('the beta did not write all images');
  const snapshots = async (h) => (await h.invoke('data:listSources')).backups.map((b) => [path.basename(b.path), b.decryptable, b.counts]).sort();
  const kept = await snapshots(beta);
  if (kept.length < 2) throw new Error('the beta made no snapshots');
  await wait(800);
  const dir = path.join(scratch, name);
  fs.cpSync(beta.userDataDir, dir, { recursive: true });
  // 2026.12.96 and older have neither assistant access nor pinned notes.
  const hasSettings = fs.existsSync(path.join(worktree, 'electron', 'agentAccess', 'accessStore.cjs'));
  if (hasSettings) writeSettings(settingsOf(worktree, dir, uid));
  const settings = hasSettings ? readSettings(settingsOf(worktree, dir, uid)) : null;
  if (settings && (settings.access.status !== 'ok' || settings.activity.length !== 2 || Object.keys(settings.stickies.entries).length !== 2)) throw new Error('the beta did not write its settings');

  // The update: the current code on the same folder, still signed in. Twice, with a save in between.
  listening = true;
  for (const time of ['first', 'second']) {
    const now = start(root, dir);
    const { user, ...session } = await now.invoke('account:session');
    if (user?.id !== uid) fail(`${time} start: signed out (${JSON.stringify(session)})`);
    const auth = await now.invoke('auth:status');
    if (auth.enabled !== true) fail(`${time} start: the PIN is off (${JSON.stringify(auth)})`);
    if ((await now.invoke('auth:verify', { pin: '9999' })).ok) fail('a wrong PIN was taken');
    const pin = await now.invoke('auth:verify', { pin: PIN });
    if (!pin.ok) fail(`${time} start: the PIN does not open Cadence (${pin.error})`);
    const result = await now.invoke('data:loadResult');
    if (!result.ok) fail(`${time} start: the workspace does not open (${result.reason})`);
    const { loaded: _now, ...held } = await readBack(now);
    for (const kind of Object.keys(before)) same(`${time} start: ${kind}`, before[kind], held[kind]);
    const c = await readArchive(now);
    const cmp = compareArchive(a, c);
    for (const r of cmp.rows) if (!r.intact || !r.content || r.archived !== r.flagged) fail(`${time} start: ${r.kind} changed`);
    if (cmp.topLevel.length) fail(`${time} start: changed: ${cmp.topLevel.join(', ')}`);
    if (!cmp.images) fail(`${time} start: images or the attached file changed`);

    // What the screen shows after the current parser: every sub-task under its parent, the locked notes open.
    const view = ctx.current.model.normalizeData(result.data);
    const { childrenOf } = ctx.current.model.todoTree(view.todoItems);
    for (const f of FAMILIES) if (childrenOf.get(`td-${f}-parent0`)?.length !== 4) fail(`${time} start: ${f} lost sub-tasks`);
    const master = await ctx.currentCrypto.unlockMaster(LOCKED_NOTES_PASSPHRASE, view.notesLock);
    if (!master) fail(`${time} start: the notes passphrase does not open the locked notes`);
    else for (const [id, body] of Object.entries(LOCKED_BODIES)) same(`${time} start: ${id}`, body, await ctx.currentCrypto.decryptBodyWithMaster(master, view.notes.find((n) => n.id === id).cipher));
    if (await ctx.currentCrypto.unlockMaster('not the passphrase', view.notesLock)) fail('a wrong passphrase was taken');

    if ((await now.invoke('account:earlierPassword')).closed) fail(`${time} start: asks for an earlier password`);
    if ((await now.invoke('backupImport:unfinished')).imports.length) fail(`${time} start: reports an unfinished import`);
    const listed = canon(await snapshots(now));
    for (const one of kept) if (!listed.includes(canon(one))) fail(`${time} start: a snapshot of the beta is gone or reads differently: ${canon(one)}`);
    const mine = settingsOf(root, dir, uid);
    if (settings) same(`${time} start: assistant access, its record or pinned notes`, settings, readSettings(mine));
    const access = mine.access.load(uid);
    if (!settings && access.state?.enabled) fail(`${time} start: assistant access is on although the older build did not have it`);
    const { editNoteLists, editUnlistedNotes } = access.state?.grants?.write ?? {};
    if (editNoteLists?.length || editUnlistedNotes) fail(`${time} start: an assistant may edit notes although nobody allowed it`);

    if (time === 'first') {
      await rendererSave(now, ctx.current, uid, (d) => d);
      const s = mine.readStickies();
      if (settings && (!mine.saveStickies(s.raw, s.prefs).ok || !mine.access.save(uid, mine.access.load(uid).state))) fail('the settings are not saved again');
      await now.invoke('attachment:gc', {});
      await wait(500);
    } else {
      const r = await now.invoke('account:recoverWithCodes', { email: EMAIL, codes, newPassword: RESET_PASSWORD });
      if (!r.ok) fail(`the recovery codes written down in the beta do not work: ${r.error}`);
      const after = await readBack(now);
      same('images after a reset with the recovery codes', before.images, after.images);
      same('notes after a reset with the recovery codes', before.notes, after.notes);
    }
  }
  // Signing in by hand works too (after signing out, or on a machine without a keychain).
  const again = start(root, dir);
  await again.invoke('account:logout');
  if ((await again.invoke('account:login', { email: EMAIL, password })).ok) fail('the replaced password still signs in');
  const login = await again.invoke('account:login', { email: EMAIL, password: RESET_PASSWORD });
  if (!login.ok) fail(`cannot sign in: ${login.error}`);
  listening = false;
  for (const line of new Set(complaints.splice(0))) fail(`the app logged: ${line}`);
  const versions = Object.values(before.history).flat().length;
  if (!failed) console.log(`✓ ${name}: ${a.stored.notes.length} notes, ${a.stored.todoItems.length} tasks with sub-tasks, 6 images and files, ${versions} versions, ${kept.length} snapshots, PIN, passphrase${hasSettings ? ', pinned notes and assistant access' : ''} are as the beta left them, twice; no warning`);
}

try {
  const ctx = {
    beta: loadRenderer(worktree, scratch, 'beta', { actions: true }),
    current: loadRenderer(root, scratch, 'current', { actions: true }),
    betaCrypto: loadCrypto(worktree, 'beta'),
    currentCrypto: loadCrypto(root, 'current'),
  };
  const doc = editorRoundTrip(worktree, scratch, 'beta', FILE_DOC).doc;
  same('a note with an attached file in the current editor', doc, editorRoundTrip(root, scratch, 'current', doc).doc);
  await scenario('update', ctx, { passwordChanged: false });
  await scenario('update after a password change', ctx, { passwordChanged: true });
} catch (err) {
  fail(err instanceof Error ? (err.stack ?? err.message) : String(err));
} finally {
  for (const h of open) h.dispose();
  try {
    git('worktree', 'remove', '--force', worktree);
  } catch {
    /* removed with the scratch folder below */
  }
  fs.rmSync(scratch, { recursive: true, force: true });
}
console.log(failed ? 'FAILED' : 'OK');
process.exit(failed ? 1 : 0);
