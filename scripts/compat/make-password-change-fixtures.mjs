#!/usr/bin/env node
/**
 * Data folders of people who changed the password in 2026.10.82, 2026.10.83 or 2026.10.84.
 *
 *   node scripts/compat/make-password-change-fixtures.mjs
 *
 * Those releases encrypted only the notes and tasks again: every image stayed under a key nobody has any more, and
 * showed only through the unencrypted copy in the window's IndexedDB. This runs their real main process and their
 * real image store to make that state, in three ways each, as electron/compat/password-change-fixtures/<release>-<how>.json.gz
 * (one packed file each: the whole data folder is about 140 files; `packFolder` in browser-copies.mjs):
 *   changed         the password was changed in Settings
 *   codes           it was reset with the recovery codes
 *   via-2026.12.96  changed, then opened with 2026.12.96, where a note was edited and the password changed once more
 * `electron/compat/passwordChange.test.ts` opens them with the current build.
 *
 *   node scripts/compat/make-password-change-fixtures.mjs went-back
 *
 * The other direction, for `electron/compat/earlierPassword.test.ts`: the build in this checkout writes the data (and has
 * changed the password once), then someone goes back to one of those releases, changes or resets the password there and goes on
 * writing. Writes electron/compat/went-back-fixtures/<release>-<how>.json.gz.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { attachmentBridge, BlobReader, createBrowserStore, loadAttachmentStore, packFolder } from './browser-copies.mjs';
import { loadRenderer, rendererSave } from './renderer.mjs';
import { EDITED_NOTE_ID, EMAIL, IMAGES, NOTE_IDS_WITH_HISTORY, PASSWORD, png, readBack, seed, sha, wait } from './seed.mjs';

const require = createRequire(import.meta.url);
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { loadMain } = require(path.join(root, 'electron', 'testing', 'mainHarness.cjs'));
const { supported } = JSON.parse(fs.readFileSync(path.join(root, 'electron', 'compat', 'releases.json'), 'utf8'));
const dest = path.join(root, 'electron', 'compat', 'password-change-fixtures');

const SECOND = 'compat-new-password-2';
const THIRD = 'compat-new-password-3';
const T = '2026-03-02T10:00:00.000Z';
const uri = (id) => `cadence-attachment://${id}`;
const doc = (id) => JSON.stringify({ type: 'doc', content: [{ type: 'image', attrs: { src: uri(id), alt: null, title: null, attachmentId: id, width: null, height: null } }, { type: 'paragraph' }] });

/**
 * Where each image is used. `noCopy` never had an unencrypted copy (imported from a folder backup), so the password
 * change itself lost it. `undone`: its note was deleted and brought back, which made that release delete the
 * encrypted image. `afterChange` was added under the new password; all others before it.
 */
const USED = {
  richNote: 'note-rich-0a1b2c3d4e5f',
  lockedNote: 'note-locked-1a1b2c3d4e5f',
  versionOnly: 'note-version-2a1b2c3d4e5f',
  snapshotOnly: 'note-snapshot-3a1b2c3d4e5f',
  noCopy: 'note-nocopy-4a1b2c3d4e5f',
  undone: 'note-undone-6a1b2c3d4e5f',
  afterChange: 'note-after-5a1b2c3d4e5f',
};
const BYTES = { ...IMAGES, ...Object.fromEntries(Object.values(USED).map((id, i) => [id, png(20 + i)])) };

const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-pwchange-')));
const worktrees = [];
function checkout(label) {
  const { ref } = supported.find((s) => s.label === label);
  const commit = execFileSync('git', ['rev-parse', '--verify', `${ref}^{commit}`], { cwd: root, encoding: 'utf8' }).trim();
  const dir = path.join(scratch, label);
  execFileSync('git', ['worktree', 'add', '--detach', dir, commit], { cwd: root, stdio: 'ignore' });
  worktrees.push(dir);
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(dir, 'node_modules'));
  const mainPath = path.join(dir, 'electron', 'main.cjs');
  const legacyHistoryInit = !fs.readFileSync(mainPath, 'utf8').includes("initNoteHistory(() => app.getPath('userData'), (uid)");
  return {
    label,
    renderer: loadRenderer(dir, scratch, label),
    store: loadAttachmentStore(dir, scratch, label),
    start: (userDataDir) => loadMain(mainPath, { userDataDir, legacyHistoryInit }),
  };
}

const must = (r, what) => {
  if (!r?.ok) throw new Error(`${what} failed: ${r?.reason ?? r?.error}`);
  return r;
};
/** Point the build's window code at this main process and this browser store. */
function useWindow(h, browser) {
  globalThis.indexedDB = browser.indexedDB;
  globalThis.FileReader = BlobReader;
  globalThis.window = { cadence: attachmentBridge(h) };
}

/** What the user sees: notes, tasks, teams, versions, each image as the build's own window shows it, and the backups list. */
async function seen(h, build, uid) {
  const { loaded, images: _sealedOnly, ...held } = await readBack(h);
  const images = {};
  const sealed = {};
  for (const id of Object.keys(BYTES)) {
    const blob = await build.store.readAttachmentBlobForSync(id, uid);
    images[id] = blob ? sha(Buffer.from(await blob.arrayBuffer())) : null;
    sealed[id] = (await h.invoke('attachment:read', { attachmentId: id })).ok;
  }
  const { backups } = await h.invoke('data:listSources');
  const snapshots = Object.fromEntries(backups.filter((b) => /^data-/.test(b.name) && !b.name.includes('-shard-')).map((b) => [b.name, !!(b.decryptable && b.counts)]));
  return { ...held, extraNotes: loaded.notes.length, images, sealedOpens: sealed, snapshots };
}

async function make(build, how, later) {
  const userDataDir = path.join(scratch, `${build.label}-${how}`, 'userData');
  fs.mkdirSync(userDataDir, { recursive: true });
  const browser = createBrowserStore();
  let h = build.start(userDataDir);
  useWindow(h, browser);
  const { uid, recoveryCodes } = await seed(h);
  const add = (id) => build.store.importAttachmentBlob(uid, id, new Blob([BYTES[id]], { type: 'image/png' }), 'image/png');
  const save = async (edit) => {
    const now = await h.invoke('data:loadResult');
    must(await h.invoke('data:save', edit(now.data), uid, now.writeGeneration), 'save');
    await wait(60);
  };
  const withNotes = (...notes) => (d) => ({ ...d, notes: [...d.notes, ...notes] });
  const withoutNote = (id) => (d) => ({ ...d, notes: d.notes.filter((n) => n.id !== id) });
  // The clean-up runs a moment after a save; an image added before it runs would go with it.
  const cleaned = () => wait(400);
  const rich = (id, title, image) => ({ id, title, body: doc(image), bodyFormat: 'prosemirror', locked: false, createdAt: T, updatedAt: T });

  for (const [id] of Object.entries(IMAGES)) await add(id);
  for (const id of [USED.richNote, USED.lockedNote, USED.versionOnly, USED.snapshotOnly, USED.undone]) await add(id);
  // Written by the main process alone, the way a folder backup is imported: it never had a second copy.
  must(await h.invoke('attachment:write', { attachmentId: USED.noCopy, dataBase64: BYTES[USED.noCopy].toString('base64') }), 'attachment');
  must(
    await h.invoke('noteHistory:append', {
      noteId: NOTE_IDS_WITH_HISTORY[0], trigger: 'manual', title: 'Version with an image', summary: 's', locked: false, body: doc(USED.versionOnly), bodyFormat: 'prosemirror',
    }),
    'history',
  );
  await save(
    withNotes(
      rich('note-rich-0001', 'Rich note', USED.richNote),
      rich('note-undone-0001', 'Deleted and brought back', USED.undone),
      rich('note-nocopy-0001', 'Imported image', USED.noCopy),
      rich('note-snapshot-0001', 'Deleted after the change', USED.snapshotOnly),
      {
        id: 'note-locked-0001', title: 'Locked note', body: '', locked: true, bodyFormat: 'prosemirror',
        cipher: { ivB64: 'AAAAAAAAAAAAAAAA', cipherB64: Buffer.from('sealed by the notes passphrase').toString('base64') },
        attachmentRefs: [USED.lockedNote], createdAt: T, updatedAt: T,
      },
    ),
  );

  await cleaned();
  await save(withoutNote('note-undone-0001'));
  await cleaned();
  await save(withNotes(rich('note-undone-0001', 'Deleted and brought back', USED.undone)));
  await cleaned();

  let password = SECOND;
  if (how === 'codes') {
    must(await h.invoke('account:recoverWithCodes', { email: EMAIL, codes: recoveryCodes, newPassword: SECOND }), 'recovery');
  } else {
    must(await h.invoke('account:changePassword', { oldPassword: PASSWORD, newPassword: SECOND }), 'password change');
  }
  await cleaned();
  await add(USED.afterChange);
  await save(withNotes(rich('note-after-0001', 'After the change', USED.afterChange)));
  await save((d) => ({ ...d, notes: d.notes.map((n) => (n.id === EDITED_NOTE_ID ? { ...n, body: 'Edited after the change' } : n)) }));
  await save(withoutNote('note-snapshot-0001'));
  let codes = must(await h.invoke('account:setupRecovery', { password }), 'recovery setup').recoveryCodes;
  must(await h.invoke('account:confirmRecoverySetup'), 'recovery setup');
  await wait(500);

  /** Quit, start again, sign in. */
  const restart = async (next) => {
    h.dispose();
    h = next.start(userDataDir);
    useWindow(h, browser);
    must(await h.invoke('account:login', { email: EMAIL, password }), 'sign in');
    await wait(500);
  };
  await restart(build);
  const inOctober = await seen(h, build, uid);

  // The same folder in 2026.12.96. For `via` it goes on from there, otherwise it is only a look at a copy.
  let in96;
  if (how.startsWith('via-')) {
    await restart(later);
    await rendererSave(h, later.renderer, uid, (d) => ({ ...d, notes: d.notes.map((n) => (n.id === EDITED_NOTE_ID ? { ...n, body: 'Edited in 2026.12.96' } : n)) }));
    must(await h.invoke('account:changePassword', { oldPassword: password, newPassword: THIRD }), 'second password change');
    password = THIRD;
    codes = must(await h.invoke('account:setupRecovery', { password }), 'recovery setup').recoveryCodes;
    must(await h.invoke('account:confirmRecoverySetup'), 'recovery setup');
    await restart(later);
    in96 = await seen(h, later, uid);
  } else {
    const look = path.join(scratch, `${build.label}-${how}-look`);
    fs.cpSync(userDataDir, look, { recursive: true });
    const other = later.start(look);
    useWindow(other, browser);
    must(await other.invoke('account:login', { email: EMAIL, password }), 'sign in');
    await wait(500);
    in96 = await seen(other, later, uid);
    other.dispose();
  }
  await wait(800);
  h.dispose();

  const expected = { email: EMAIL, password, firstPassword: PASSWORD, recoveryCodes: codes, userId: uid, used: USED, bytes: Object.fromEntries(Object.entries(BYTES).map(([id, b]) => [id, sha(b)])), inOctober, in96 };
  fs.mkdirSync(dest, { recursive: true });
  fs.writeFileSync(path.join(dest, `${build.label}-${how}.json.gz`), gzipSync(JSON.stringify({ expected, browserCopies: await browser.dump(), ...packFolder(userDataDir) })));
  const count = (o) => Object.values(o).filter(Boolean).length;
  for (const [name, s] of [['October', inOctober], ['2026.12.96', in96]]) {
    console.log(
      `${build.label} ${how}, seen in ${name}: ${s.notes.length} notes, ${count(s.images)}/${Object.keys(s.images).length} images (${count(s.sealedOpens)} open from the encrypted file), ` +
        `${Object.values(s.history).flat().length} versions, ${count(s.snapshots)}/${Object.keys(s.snapshots).length} snapshots open`,
    );
  }
}

/** This checkout wrote it, `build` changed (or reset) the password. */
async function makeWentBack(build, how) {
  const userDataDir = path.join(scratch, `went-back-${build.label}`, 'userData');
  fs.mkdirSync(userDataDir, { recursive: true });
  const ZERO = 'compat-password-0';
  const files = { file: 'note-file-7a1b2c3d4e5f-file-0a1b2c3d4e5f' };
  const bytes = { ...Object.fromEntries(Object.entries(BYTES).filter(([id]) => ![USED.noCopy, USED.undone, USED.lockedNote, USED.snapshotOnly].includes(id))), [files.file]: Buffer.alloc(5_000, 'attached file ') };

  let h = loadMain(path.join(root, 'electron', 'main.cjs'), { userDataDir });
  const { uid } = await seed(h);
  // So there is an earlier key and a snapshot under it: they must come back with the rest.
  must(await h.invoke('account:changePassword', { oldPassword: PASSWORD, newPassword: ZERO }), 'password change');
  const codes = must(await h.invoke('account:setupRecovery', { password: ZERO }), 'recovery setup').recoveryCodes;
  must(await h.invoke('account:confirmRecoverySetup'), 'recovery setup');
  for (const [id, b] of Object.entries(bytes)) if (id !== USED.afterChange) must(await h.invoke('attachment:write', { attachmentId: id, dataBase64: b.toString('base64') }), 'attachment');
  must(
    await h.invoke('noteHistory:append', {
      noteId: NOTE_IDS_WITH_HISTORY[0], trigger: 'manual', title: 'Version with an image', summary: 's', locked: false, body: doc(USED.versionOnly), bodyFormat: 'prosemirror',
    }),
    'history',
  );
  const save = async (edit) => {
    const now = await h.invoke('data:loadResult');
    must(await h.invoke('data:save', edit(now.data), uid, now.writeGeneration), 'save');
    await wait(400);
  };
  const rich = (id, title, image) => ({ id, title, body: doc(image), bodyFormat: 'prosemirror', locked: false, createdAt: T, updatedAt: T });
  await save((d) => ({ ...d, notes: [...d.notes, rich('note-rich-0001', 'Rich note', USED.richNote), rich('note-file-0001', 'Note with a file', files.file)] }));
  const before = await readBack(h);
  await wait(800);
  h.dispose();

  h = build.start(userDataDir);
  if (how === 'codes') {
    must(await h.invoke('account:recoverWithCodes', { email: EMAIL, codes, newPassword: SECOND }), 'recovery');
  } else {
    must(await h.invoke('account:login', { email: EMAIL, password: ZERO }), 'sign in');
    must(await h.invoke('account:changePassword', { oldPassword: ZERO, newPassword: SECOND }), 'password change');
  }
  await wait(400);
  const gone = [];
  for (const id of Object.keys(bytes)) if (id !== USED.afterChange && !fs.existsSync(path.join(userDataDir, 'attachments', uid, `${id}.cadenc`))) gone.push(id);
  // It cannot read the list of versions of this note and starts a new one.
  must(await h.invoke('noteHistory:append', { noteId: NOTE_IDS_WITH_HISTORY[0], trigger: 'manual', title: 'Saved there', summary: 's', locked: false, body: 'there', bodyFormat: 'markdown' }), 'history');
  must(await h.invoke('attachment:write', { attachmentId: USED.afterChange, dataBase64: bytes[USED.afterChange].toString('base64') }), 'attachment');
  await save((d) => ({ ...d, notes: [...d.notes, rich('note-after-0001', 'After the change', USED.afterChange)] }));
  const there = await readBack(h);
  await h.invoke('account:logout');
  await wait(400);
  h.dispose();

  const out = path.join(root, 'electron', 'compat', 'went-back-fixtures');
  fs.mkdirSync(out, { recursive: true });
  const expected = {
    email: EMAIL, password: SECOND, earlierPassword: ZERO, firstPassword: PASSWORD, earlierCodes: codes, userId: uid, used: { ...USED, ...files }, gone,
    bytes: Object.fromEntries(Object.entries(bytes).map(([id, b]) => [id, sha(b)])), notes: there.notes, todos: there.todos, teams: there.teams, historyBefore: before.history, historyThere: there.history,
  };
  fs.writeFileSync(path.join(out, `${build.label}-${how}.json.gz`), gzipSync(JSON.stringify({ expected, ...packFolder(userDataDir) })));
  console.log(`${build.label} ${how}: deleted there: ${gone.join(', ') || 'nothing'}; versions listed there: ${Object.values(there.history).flat().length} of ${Object.values(before.history).flat().length} + 1`);
}

try {
  if (process.argv[2] === 'went-back') {
    await makeWentBack(checkout('v2026.10.82'), 'changed');
    await makeWentBack(checkout('v2026.10.84'), 'codes');
  } else await main();
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  for (const dir of worktrees) {
    try {
      execFileSync('git', ['worktree', 'remove', '--force', dir], { cwd: root, stdio: 'ignore' });
    } catch {
      /* removed with the scratch folder below */
    }
  }
  fs.rmSync(scratch, { recursive: true, force: true });
}
process.exit(process.exitCode ?? 0);

async function main() {
  const later = checkout('v2026.12.96');
  for (const label of ['v2026.10.82', 'v2026.10.83', 'v2026.10.84']) {
    const build = checkout(label);
    for (const how of ['changed', 'codes', 'via-2026.12.96']) await make(build, how, later);
  }
}
