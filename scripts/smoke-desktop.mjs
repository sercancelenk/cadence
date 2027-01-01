#!/usr/bin/env node
/**
 * Clicks through the real desktop app the way a user would and checks what survives a restart:
 * list order, the JSON / YAML buttons, the PIN lock, agent access and notes pinned to the desktop (macOS), and data
 * written by an older release, and a window whose page crashes.
 *
 *   node scripts/smoke-desktop.mjs [path to the packaged executable]
 *
 * Without a path it runs this checkout's `electron/` with the built `dist/` (`npm run build:web` first).
 * It only uses throwaway data folders (CADENCE_USER_DATA_DIR). It uses the real keychain, and on macOS with
 * CI=true it also installs the terminal command into ~/.local/bin and connects the real Claude Code and Codex, so run
 * that on a throwaway machine.
 * Screenshots of a failed run: CADENCE_SMOKE_SHOTS=<folder>.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright';
import { startAgent } from './smoke/agentClient.mjs';
import { agentStart } from './smoke/agentStart.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const executablePath = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
const shots = process.env.CADENCE_SMOKE_SHOTS;
const isMac = process.platform === 'darwin';
const mod = isMac ? 'Meta' : 'Control';
const EMAIL = 'smoke@example.invalid';
const PASSWORD = 'smoke-password-123';
const PIN = '4826';
/** What an agent is offered (electron/agentAccess/tools.cjs). By name: a new tool is added here on purpose. */
const AGENT_TOOLS = [
  'cadence_lists', 'cadence_search', 'cadence_read', 'cadence_tasks', 'cadence_today', 'cadence_finished', 'cadence_planning', 'cadence_labels',
  'cadence_add_note', 'cadence_add_task', 'cadence_set_task_status', 'cadence_plan_task',
  'cadence_edit_task', 'cadence_move_task', 'cadence_link_note', 'cadence_add_task_list',
  'cadence_edit_note', 'cadence_archive_task', 'cadence_set_labels',
];

const temp = [];
/** Short on purpose: the agent socket lies in this folder, and a macOS socket path has room for 103 bytes. */
const tempDir = () => {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'cad-'));
  temp.push(dir);
  return dir;
};

let failed = 0;
const check = (ok, what, detail = '') => {
  console.log(`${ok ? '✓' : '✗'} ${what}${ok || !detail ? '' : `: ${detail}`}`);
  if (!ok) failed += 1;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, probe, ms = 15_000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await probe().catch(() => undefined);
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await sleep(150);
  }
}

let current = null;
/** @param {string | null} userData null: the folder an installed Cadence uses */
async function launch(userData) {
  const args = [];
  if (!executablePath) {
    // No keyring on a bare Linux machine: let Chromium's own store stand in for the keychain.
    if (process.platform === 'linux') {
      const hook = path.join(tempDir(), 'hook.cjs');
      fs.writeFileSync(hook, "require('electron').app.whenReady().then(() => require('electron').safeStorage.setUsePlainTextEncryption(true));\n");
      args.push('--no-sandbox', '-r', hook);
    }
    args.push(root);
  }
  const app = await electron.launch({ executablePath, args, env: { ...process.env, ...(userData ? { CADENCE_USER_DATA_DIR: userData } : {}) }, timeout: 90_000 });
  const page = await app.firstWindow();
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  await page.waitForLoadState('domcontentloaded');
  current = { app, page };
  return { app, page, problems, stop: () => app.close() };
}

const goto = async (page, hash) => {
  await page.evaluate((h) => void (location.hash = h), hash);
  await sleep(300);
};
const lockScreen = (page) => page.getByPlaceholder('PIN', { exact: true });
const signedIn = (page) => page.getByRole('button', { name: 'Account menu' }).first();

/** The welcome tour opens a moment after a new account; closed the way a user closes it. */
async function closeTour(page) {
  const tour = page.locator('.welcome-tour__backdrop');
  await tour.waitFor({ timeout: 6000 }).catch(() => undefined);
  for (let i = 0; i < 14 && (await tour.isVisible().catch(() => false)); i += 1) {
    const personal = tour.getByRole('button', { name: /^Personal\b/ });
    if (await personal.isVisible().catch(() => false)) await personal.click();
    const box = tour.getByRole('checkbox', { name: /saved these codes/i });
    if (await box.isVisible().catch(() => false)) await box.check();
    for (const name of [/get started/i, /^skip$/i, /^(next|i saved them)/i]) {
      const button = tour.getByRole('button', { name }).first();
      if ((await button.isVisible().catch(() => false)) && (await button.isEnabled())) {
        await button.click();
        break;
      }
    }
    await sleep(300);
  }
}

async function register(page) {
  await page.getByText(/sign in/i).first().waitFor({ timeout: 60_000 });
  await goto(page, '#/register');
  await page.getByPlaceholder('e.g. Jane Doe').fill('Smoke');
  await page.locator('input[type="email"]').fill(EMAIL);
  await page.locator('input[type="password"]').nth(0).fill(PASSWORD);
  await page.locator('input[type="password"]').nth(1).fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await signedIn(page).waitFor({ timeout: 60_000 });
  await closeTour(page);
}

async function signInIfAsked(page, email = EMAIL, password = PASSWORD) {
  await until('sign-in, lock screen or workspace', async () =>
    (await lockScreen(page).isVisible()) || (await signedIn(page).isVisible()) || (await page.locator('input[type="email"]').isVisible()), 60_000);
  if (!(await page.locator('input[type="email"]').isVisible())) return false;
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').first().fill(password);
  await page.getByRole('button', { name: /^sign in$/i }).click();
  await until('signed in', async () => (await lockScreen(page).isVisible()) || (await signedIn(page).isVisible()), 60_000);
  return true;
}

async function unlock(page, pin) {
  await lockScreen(page).fill(pin);
  await page.getByRole('button', { name: 'Unlock' }).click();
}

const listNames = (page) => page.locator('.notes-page__group-name').allInnerTexts();
const editorText = (page, index = 0) =>
  page.locator('.cm-content').nth(index).evaluate((el) => [...el.querySelectorAll('.cm-line')].map((l) => l.textContent).join('\n').trim());

async function newList(page, name) {
  await page.getByRole('button', { name: 'New note or list' }).click();
  await page.getByRole('menuitem', { name: 'New list' }).click();
  await page.getByRole('textbox', { name: 'New list name' }).fill(name);
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await page.locator('.notes-page__group-name', { hasText: name }).waitFor();
}

const goSettings = async (page, section) => {
  await goto(page, '#/settings');
  await page.getByRole('button', { name: section }).first().click();
};

/** Opens a settings card by its title when it is collapsed. */
async function openCard(page, section, title, inside) {
  await goSettings(page, section);
  await page.getByRole('button', { name: title }).first().waitFor();
  if (!(await inside.isVisible().catch(() => false))) await page.getByRole('button', { name: title }).first().click();
  await inside.waitFor();
}

const language = (page, name) => page.getByRole('group', { name: 'Language' }).getByText(name, { exact: true });

const chosen = (page) => page.getByRole('group', { name: 'Language' }).locator('[aria-current="true"]').innerText();

async function typeInEditor(page, text) {
  await page.locator('.cm-content').first().click();
  await page.keyboard.press(`${mod}+a`);
  await page.keyboard.insertText(text);
}

async function createPin(page) {
  await openCard(page, /^Account & security/, /PIN protection/, page.getByLabel('New PIN', { exact: true }));
  await page.getByLabel('New PIN', { exact: true }).fill(PIN);
  await page.getByLabel('Confirm PIN').fill(PIN);
  await page.getByLabel('Account password (to create a PIN)').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create PIN' }).click();
  await page.getByRole('button', { name: 'Lock now' }).first().waitFor();
}

async function workspaceScenario() {
  const userData = tempDir();
  let run = await launch(userData);
  let { page } = run;
  await register(page);
  check(await run.app.evaluate(({ app }) => app.getPath('userData')).then((d) => path.resolve(d) === path.resolve(userData)), 'uses the throwaway data folder');

  // Lists: keyboard order and a real mouse drag.
  await goto(page, '#/notes');
  for (const name of ['Alpha', 'Beta', 'Gamma']) await newList(page, name);
  const before = await listNames(page);
  const last = before.at(-1);
  await page.locator('.notes-page__group-toggle', { hasText: last }).focus();
  await page.keyboard.press('Alt+ArrowUp');
  await until('Alt+Up moves the list', async () => (await listNames(page)).at(-2) === last);
  check(true, 'Alt+Up moves a list up');
  const names = await listNames(page);
  const head = (name) => page.locator('.notes-page__group-head', { hasText: name });
  await head(names[2]).hover();
  const from = await head(names[2]).locator('.notes-page__group-grip').boundingBox();
  const to = await head(names[0]).boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + 40, to.y + to.height / 2, { steps: 8 });
  await page.mouse.move(to.x + 40, to.y + 3, { steps: 4 });
  await sleep(200);
  await page.mouse.up();
  const wanted = [names[2], names[0], names[1]];
  await until('drag moves the list', async () => String(await listNames(page)) === String(wanted), 5000).catch(() => undefined);
  check(String(await listNames(page)) === String(wanted), 'dragging moves a list to the top', `${await listNames(page)} instead of ${wanted}`);
  const order = await listNames(page);

  await fileScenario(run);

  // JSON / YAML.
  await goto(page, '#/utilities/structured');
  await page.locator('.cm-content').first().waitFor();
  const empty = await editorText(page);
  await language(page, 'YAML').click();
  await until('empty document becomes YAML', async () => !/[{}]/.test(await editorText(page)));
  check(true, 'an empty document leaves no {} behind in YAML');
  await language(page, 'JSON').click();
  await until('and back to JSON', async () => (await editorText(page)) === empty);
  check(true, 'and is the empty JSON document again after switching back');
  await typeInEditor(page, '{"name":"cadence","tags":["a","b"]}');
  await language(page, 'YAML').click();
  await until('converted', async () => /^name: cadence\ntags:/.test(await editorText(page)));
  check(true, 'the YAML button converts JSON');
  await page.locator('.cm-content').first().click();
  await page.keyboard.press(`${mod}+z`);
  await until('undo', async () => /^\{/.test(await editorText(page)) && (await chosen(page)) === 'JSON');
  check(true, 'undo brings back the text and the language');
  await language(page, 'YAML').click();
  await until('converted again', async () => /^name: cadence/.test(await editorText(page)));
  const yaml = await editorText(page);

  await createPin(page);
  await page.getByRole('button', { name: 'Lock now' }).click();
  await lockScreen(page).waitFor();
  await unlock(page, '0000');
  await page.locator('.auth-err').waitFor();
  check(await lockScreen(page).isVisible(), 'a wrong PIN keeps it locked');
  await unlock(page, PIN);
  await signedIn(page).waitFor();
  check(true, 'the PIN unlocks');
  await sleep(1000);
  await run.stop();

  const pinFile = path.join(userData, 'auth-lock.json');
  check(fs.existsSync(pinFile), 'the PIN file older releases read is there');
  for (const [what, damage] of [
    ['deleted', () => fs.rmSync(pinFile)],
    ['damaged', () => fs.writeFileSync(pinFile, 'x')],
  ]) {
    damage();
    run = await launch(userData);
    page = run.page;
    const asked = await signInIfAsked(page);
    if (isMac || process.platform === 'win32') check(!asked, `stays signed in after a restart (PIN file ${what})`);
    check(await lockScreen(page).isVisible(), `asks for the PIN after the PIN file was ${what}`);
    check((await page.getByText(order[0]).count()) === 0, `shows nothing of the workspace while locked (PIN file ${what})`);
    await unlock(page, PIN);
    await signedIn(page).waitFor();
    if (what === 'deleted') await run.stop();
  }

  await goto(page, '#/notes');
  await page.locator('.notes-page__group-name').first().waitFor();
  check(String(await listNames(page)) === String(order), 'the list order survives restarts');
  await goto(page, '#/utilities/structured');
  await page.locator('.cm-content').first().waitFor();
  await sleep(500);
  check((await editorText(page)) === yaml && (await chosen(page)) === 'YAML', 'the converted document survives restarts');

  if (isMac) run = await agentScenario(run, order, userData);
  else await agentAccessAbsent(page);
  check(run.problems.length === 0, 'no page error', run.problems.join(' | '));
  await run.stop();
}

/**
 * A brand-new account whose only note or task is deleted: the delete is saved, the next note opens and can be typed
 * in, and a restart brings back exactly what was left.
 */
async function newUserScenario() {
  const userData = tempDir();
  let run = await launch(userData);
  let { page } = run;
  await register(page);
  const onDisk = () => page.evaluate(() => window.cadence.loadData());
  const saved = (what, probe) => until(what, async () => probe(await onDisk()));
  const editor = () => page.locator('.ProseMirror[contenteditable="true"]').first();
  const firstNote = () => page.getByRole('button', { name: 'Create your first note' });
  const banner = () => page.locator('.save-error-banner');
  const confirmDelete = () => page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
  const write = async (text) => {
    await editor().click();
    await page.keyboard.type(text);
  };
  /** Typing alone is written every 30 seconds. */
  const writeAndSave = async (text) => {
    await write(text);
    await page.keyboard.press(`${mod}+s`);
  };
  const emptied = async (how) => {
    await saved(`${how}: the delete is saved`, (d) => d.notes.length === 0);
    await firstNote().waitFor();
    await sleep(700);
    check((await banner().count()) === 0, `${how}: the delete of the only note is saved without a warning`);
  };

  await goto(page, '#/notes');
  await firstNote().click();
  await writeAndSave('First words');
  await saved('the first note is saved', (d) => d.notes.some((n) => /First words/.test(n.title)));
  await page.getByRole('button', { name: 'Delete note' }).click();
  await confirmDelete();
  await emptied('trash button');

  await firstNote().click();
  await write('Second words');
  await page.locator('.notes-page__list-item').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await confirmDelete();
  await emptied('right-click, straight after typing');

  await newList(page, 'Work');
  await page.getByRole('button', { name: 'Add note to Work' }).click();
  await writeAndSave('Third words');
  await saved('the note in a list is saved', (d) => d.notes.some((n) => n.groupId && /Third words/.test(n.title)));
  await page.getByRole('button', { name: 'Delete note' }).click();
  await confirmDelete();
  await saved('last note of a list: the delete is saved', (d) => d.notes.length === 0 && d.noteGroups.some((g) => g.name === 'Work'));
  check((await banner().count()) === 0, 'the only note of a list is deleted, the list stays');

  await run.stop();
  run = await launch(userData);
  page = run.page;
  await signInIfAsked(page);
  await signedIn(page).waitFor({ timeout: 60_000 });
  await goto(page, '#/notes');
  await page.locator('.notes-page__group-name', { hasText: 'Work' }).waitFor();
  check((await onDisk()).notes.length === 0 && (await page.locator('.notes-page__list-item').count()) === 0, 'the deleted note does not come back after a restart');
  check((await page.locator('.data-integrity-banner').count()) === 0, 'and the empty workspace is not reported as missing data');

  // The only task, with no note beside it.
  await goto(page, '#/todos');
  await page.getByRole('button', { name: /add task to/i }).first().click();
  const field = page.getByRole('textbox', { name: /^New task in/ });
  await field.fill('Only task');
  await field.press('Enter');
  await field.press('Escape');
  await saved('the task is saved', (d) => d.todoItems.length === 1);
  const row = page.locator('.todos-row').first();
  await row.hover();
  await row.getByRole('button', { name: /^delete/i }).first().click();
  await row.getByRole('button', { name: /delete/i }).first().click();
  await saved('the delete of the only task is saved', (d) => d.todoItems.length === 0);
  await sleep(700);
  check((await banner().count()) === 0, 'the only task is deleted without a warning');

  await goto(page, '#/notes');
  await page.getByRole('button', { name: 'Add note to Work' }).click();
  await writeAndSave('Still here');
  await saved('a new note after all that is saved', (d) => d.notes.some((n) => /Still here/.test(n.title)));
  const problems = [...run.problems];
  await run.stop();
  run = await launch(userData);
  page = run.page;
  await signInIfAsked(page);
  await signedIn(page).waitFor({ timeout: 60_000 });
  const left = await onDisk();
  check(left.notes.length === 1 && /Still here/.test(left.notes[0].title) && left.todoItems.length === 0, 'after a restart exactly the new note is there');
  check([...problems, ...run.problems].length === 0, 'no page error', [...problems, ...run.problems].join(' | '));
  await run.stop();
}

/**
 * The window's page crashes, as it does when macOS runs out of memory: it comes back by itself with everything that was
 * saved, and saves again. One that keeps crashing asks instead of trying forever.
 */
async function crashScenario() {
  const userData = tempDir();
  const run = await launch(userData);
  const { app } = run;
  await register(run.page);
  await goto(run.page, '#/notes');
  await newList(run.page, 'Before the crash');
  await until('the list is saved', () => run.page.evaluate(async () => (await window.cadence.loadData()).noteGroups.some((g) => g.name === 'Before the crash')));
  await createPin(run.page);
  await app.evaluate(({ dialog }) => {
    globalThis.__asked = 0;
    dialog.showMessageBox = async () => ((globalThis.__asked += 1), { response: 0 });
  });
  const main = (body) => app.evaluate(({ BrowserWindow }, code) => BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(code), body);
  const lockScreen = () => main(`!!document.querySelector('input[placeholder="PIN"]') && !document.querySelector('[aria-label="Account menu"]')`);
  /** Back on the lock screen, and then with the PIN. */
  const back = async () => {
    if (!(await until('the lock screen', lockScreen, 30_000).catch(() => false))) return false;
    await main(`(() => {
      const field = document.querySelector('input[placeholder="PIN"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, ${JSON.stringify(PIN)});
      field.dispatchEvent(new Event('input', { bubbles: true }));
      setTimeout(() => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Unlock').click(), 100);
    })()`);
    return until('the window is back', () => main(`!!document.querySelector('[aria-label="Account menu"]')`), 30_000).catch(() => false);
  };
  const crash = async () => {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer());
    await sleep(500);
  };
  const has = (name) => main(`window.cadence.loadData().then((d) => !!d?.noteGroups?.some((g) => g.name === ${JSON.stringify(name)}))`);
  await crash();
  check(await until('the lock screen', lockScreen, 30_000).catch(() => false), 'a window whose page crashed comes back by itself, and asks for the PIN');
  check(!(await main('document.body.innerText')).includes('Before the crash'), 'nothing shows before that');
  check(await back(), 'the PIN opens it');
  check(await has('Before the crash'), 'with everything that was saved');
  // Playwright cannot use a page again that crashed once, so this clicks from inside.
  await main(`(async () => {
    const wait = async (find) => { for (let i = 0; i < 100; i += 1) { const el = find(); if (el) return el; await new Promise((r) => setTimeout(r, 100)); } throw new Error('not found: ' + find); };
    const named = (tag, name) => [...document.querySelectorAll(tag)].find((el) => (el.getAttribute('aria-label') ?? el.textContent).trim() === name);
    location.hash = '#/notes';
    (await wait(() => named('button', 'New note or list'))).click();
    (await wait(() => named('[role="menuitem"]', 'New list'))).click();
    const field = await wait(() => document.querySelector('input[aria-label="New list name"]'));
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, 'After the crash');
    field.dispatchEvent(new Event('input', { bubbles: true }));
    (await wait(() => named('button', 'Create'))).click();
  })()`);
  check(await until('saved after the crash', () => has('After the crash')).catch(() => false), 'and saves again');
  await crash();
  await back();
  check((await app.evaluate(() => globalThis.__asked)) === 0, 'nothing is asked about a crash or two');
  await crash();
  check((await back()) && (await app.evaluate(() => globalThis.__asked)) === 1, 'after more of them Cadence asks once and goes on');
  check((await has('Before the crash')) && (await has('After the crash')), 'nothing saved was lost');
  await run.stop();
}

/**
 * Opened and quit again with nothing changed, locked and unlocked, as an assistant may do it many times a day: no new
 * backup, or the copies of what was there earlier would be pushed out one by one.
 */
async function idleStartsScenario() {
  const userData = tempDir();
  let run = await launch(userData);
  await register(run.page);
  await goto(run.page, '#/notes');
  await newList(run.page, 'Kept');
  await fileScenario(run);
  await createPin(run.page);
  await sleep(1000);
  await run.stop();
  const sets = () => {
    const root = path.join(userData, 'backups');
    return fs.readdirSync(root).flatMap((user) => fs.readdirSync(path.join(root, user)).filter((name) => name.startsWith('data-'))).length;
  };
  const counts = [];
  for (let i = 0; i < 5; i += 1) {
    run = await launch(userData);
    await lockScreen(run.page).waitFor({ timeout: 60_000 });
    if (i % 2 === 0) {
      await unlock(run.page, PIN);
      await signedIn(run.page).waitFor({ timeout: 60_000 });
      await sleep(1000);
    }
    await run.stop();
    counts.push(sets());
  }
  // The first two still save what was made in the first session in its final form.
  const settled = counts.slice(1);
  check(settled[0] > 0 && settled.every((n) => n === settled[0]), 'starts without a change add no backup', counts.join(', '));
}

/** A file goes into a note, is encrypted on disk, and comes back out through Open and Save a copy. */
async function fileScenario({ app, page }) {
  const dir = tempDir();
  const source = path.join(dir, 'Smoke report.pdf');
  const bytes = Buffer.from(`%PDF-1.7 ${'attached by the smoke run '.repeat(200)}`);
  fs.writeFileSync(source, bytes);
  await goto(page, '#/notes');
  await page.getByRole('button', { name: 'New note or list' }).click();
  await page.getByRole('menuitem', { name: 'New note' }).click();
  await page.locator('.ProseMirror[contenteditable="true"]').first().click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /^Attach files/ }).click();
  await (await chooser).setFiles(source);
  const chip = page.locator('.rich-editor-file').first();
  await chip.waitFor();
  check(/Smoke report\.pdf/.test(await chip.innerText()), 'an attached file shows in the note');

  // The system's own viewer and dialog cannot be clicked from here: record the first, answer the second.
  const target = path.join(dir, 'saved.pdf');
  await app.evaluate(({ shell, dialog }, filePath) => {
    shell.openPath = async (p) => ((globalThis.smokeOpened = p), '');
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, target);
  await chip.getByRole('button', { name: /^Open/ }).click();
  const opened = await until('the file opens', () => app.evaluate(() => globalThis.smokeOpened));
  check(fs.readFileSync(opened).equals(bytes), 'Open hands over the same bytes');
  await chip.getByRole('button', { name: /^Save a copy/ }).click();
  await until('the copy is saved', async () => fs.existsSync(target));
  check(fs.readFileSync(target).equals(bytes), 'Save a copy writes the same bytes');
  const stored = path.join(await app.evaluate(({ app: a }) => a.getPath('userData')), 'attachments');
  const files = fs.readdirSync(stored, { recursive: true }).filter((n) => /-file-[a-z0-9]+\.cadenc$/.test(String(n)));
  check(files.length === 1 && !fs.readFileSync(path.join(stored, String(files[0])), 'utf8').includes('smoke run'), 'the file is encrypted on disk');
}

async function agentAccessAbsent(page) {
  const status = await page.evaluate(() => window.cadence?.agentAccess?.status?.().catch(() => null) ?? null);
  await goSettings(page, /^Integrations/);
  await sleep(800);
  check(!status?.enabled, 'agent access is off here');
  check((await page.getByRole('button', { name: /Agent access/ }).count()) === 0, 'agent access is not offered here');
}

/** Runs the native helper with `args`; `input` is what an agent would write to it. */
function helper(file, args, input, done) {
  return new Promise((resolve) => {
    const child = spawn(file, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const end = (code) => {
      clearTimeout(timer);
      child.kill();
      resolve({ out, err, code });
    };
    const timer = setTimeout(() => end('timeout'), 30_000);
    child.stdout.on('data', (d) => {
      out += d;
      if (done?.(out)) end(0);
    });
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) => {
      err += e.message;
      end('error');
    });
    child.on('close', end);
    if (input) child.stdin.write(input);
    else child.stdin.end();
  });
}

const connectButton = (page) => page.getByRole('button', { name: /^Connect (an assistant|another)$/ });

async function pinDialogOn(page, confirm) {
  const dialog = page.getByRole('dialog').last();
  await dialog.getByLabel('PIN', { exact: true }).fill(PIN);
  await dialog.getByRole('button', { name: confirm }).click();
}

/** The wizard up to the point where it shows what to add. `boxes`: what is ticked in it, lists first. */
async function startWizardOn(page, agent, boxes, confirm = 'Open lists and continue') {
  await connectButton(page).click();
  const dialog = page.getByRole('dialog').last();
  await dialog.getByRole('button', { name: agent }).click();
  for (const name of boxes) await dialog.getByRole('checkbox', { name, exact: true }).check();
  await pinDialogOn(page, confirm);
  await dialog.locator('.agent-access__code').first().waitFor();
  return dialog;
}

/** @returns {Promise<string>} the settings the user would copy into the agent */
async function connectByHand(page, boxes) {
  await openCard(page, /^Integrations/, /^Agent access/, connectButton(page));
  const manual = await startWizardOn(page, /^Another assistant/, boxes);
  const settings = await manual.locator('.agent-access__code').first().innerText();
  await manual.getByRole('button', { name: 'I added it' }).click();
  await manual.getByRole('button', { name: 'Done' }).click();
  return settings;
}

/** One note with a secret in the list that will be opened, one in a list that stays closed. */
async function writeAgentNotes(page, openList, closedList) {
  await goto(page, '#/notes');
  for (const [list, text] of [[openList, 'Smoke open note\nPassword: kedi1234'], [closedList, 'Smoke closed note']]) {
    await page.locator('.notes-page__group-head', { hasText: list }).hover();
    await page.getByRole('button', { name: `Add note to ${list}` }).click();
    const editor = page.locator('.ProseMirror').first();
    await editor.waitFor();
    await editor.click();
    await page.keyboard.insertText(text);
    await sleep(1200);
  }
}

async function agentScenario(run, lists, userData) {
  const { app, page } = run;
  const [openList, closedList] = lists;
  await writeAgentNotes(page, openList, closedList);

  // The question is a native sheet that a script cannot press; answer it at Electron's dialog call instead.
  await app.evaluate(({ dialog }) => {
    globalThis.__asked = [];
    globalThis.__answer = 'Allow';
    dialog.showMessageBox = async (...a) => {
      const options = a.at(-1);
      globalThis.__asked.push(options.message);
      const index = (options.buttons ?? []).indexOf(globalThis.__answer);
      return { response: index < 0 ? options.cancelId ?? 0 : index, checkboxChecked: false };
    };
  });

  const pinDialog = (confirm) => pinDialogOn(page, confirm);
  const startWizard = (agent) => startWizardOn(page, agent, [openList]);
  const settings = await connectByHand(page, [openList]);
  check(true, 'the wizard opens one list with the PIN and connects an agent');

  await page.getByRole('button', { name: 'Change what assistants can see' }).click();
  await page.getByRole('button', { name: `Preview ${openList} as an assistant` }).click();
  const preview = page.getByRole('dialog').last();
  await preview.getByText('Smoke open note').first().click();
  await until('preview text', async () => /⟦hidden:password⟧/.test(await preview.innerText()), 5000).catch(() => undefined);
  const shown = await preview.innerText();
  check(shown.includes('⟦hidden:password') && !shown.includes('kedi1234'), 'the preview masks the password', shown);
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').last().getByRole('button', { name: 'Cancel' }).click();

  const [entry] = Object.values(JSON.parse(settings).mcpServers);
  const file = entry.command;
  const clientFile = entry.args[1];
  check(fs.existsSync(file) && fs.existsSync(clientFile), 'the shown settings name a helper and a client file that exist', settings);

  const rpc = (id, method, params) => `${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`;
  const call = (id, name, args = {}) => rpc(id, 'tools/call', { name, arguments: args });
  const hello =
    rpc(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } }) +
    `${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`;
  const listing = await helper(file, ['mcp', clientFile], hello + rpc(2, 'tools/list', {}), (o) => /"id":2\b/.test(o));
  const tools = JSON.parse(listing.out.split('\n').find((l) => /"id":2\b/.test(l)) ?? '{}').result?.tools?.map((t) => t.name) ?? [];
  check(tools.length > 0, 'the native helper reaches the app over its socket', listing.err || listing.out);
  console.log(`  tools: ${tools.join(', ')}`);
  const search = tools.find((t) => /search/.test(t));
  const found = await helper(file, ['mcp', clientFile], hello + call(2, search, { query: 'Smoke' }), (o) => /"id":2\b/.test(o));
  check(found.out.includes('Smoke open note') && !found.out.includes('Smoke closed note'), 'an agent finds the open note and not the closed one', found.err || found.out);
  check(!found.out.includes('kedi1234'), 'the password never reaches the agent');
  check((await app.evaluate(() => globalThis.__asked)).length === 0, 'the PIN was the permission: no question for each chat');

  // "Refresh connection" runs the real helper itself, the way an assistant does.
  await page.getByRole('button', { name: 'Refresh connection' }).click();
  const refreshed = await until('the connection check', async () => {
    const said = await page.locator('.agent-access p[role="status"]').last().innerText();
    return /Checking/.test(said) ? '' : said;
  }, 30_000).catch((err) => err.message);
  check(/^Assistants can reach Cadence\./.test(refreshed), '"Refresh connection" reaches Cadence through the real helper', refreshed);
  await assistantLoad(app, file, clientFile);

  if (process.env.CI) {
    await realAgents(page, startWizard);
    await page.locator('.agent-access__more > summary').click();
    await page.getByRole('button', { name: /^Install the cadence(-dev)? command$/ }).click();
    await pinDialog('Install');
    const cli = path.join(os.homedir(), '.local/bin', executablePath ? 'cadence' : 'cadence-dev');
    await until('command file', async () => fs.existsSync(cli));
    const lists1 = await helper(cli, ['lists']);
    check(lists1.code === 0 && lists1.out.includes(openList) && !lists1.out.includes(closedList), 'the terminal command shows only the open list', lists1.err || lists1.out);
    const lockNow = page.getByRole('button', { name: 'Lock now' });
    await openCard(page, /^Account & security/, /PIN protection/, lockNow);
    await lockNow.click();
    await lockScreen(page).waitFor();
    const locked = await helper(cli, ['lists']);
    check(locked.code !== 0 && !locked.out.includes(openList), 'and nothing while Cadence is locked', locked.out);
    await unlock(page, PIN);
    await signedIn(page).waitFor();
  }
  if (process.env.CI) {
    await goto(page, '#/notes');
    await helper('/usr/bin/open', ['cadence://connect?agent=chatgpt']);
    const asked = await until('wizard from a link', async () => /asked ChatGPT and Codex to connect/.test(await page.getByRole('dialog').last().innerText()), 10_000).catch(() => false);
    check(asked, 'an agent’s link opens the wizard');
    if (asked) await page.getByRole('dialog').last().getByRole('button', { name: 'Cancel' }).click();
  }
  return awayAndBack(run, file, clientFile, { hello, rpc, call }, userData);
}

/**
 * Whether the activity record weighs on the app: an assistant asks 100 times without a pause through the real helper,
 * while the main process's event loop is measured (the same thread takes the window's input on macOS). Each answer
 * writes a line to the record first, synced to disk.
 */
async function assistantLoad(app, file, clientFile) {
  const agent = startAgent(file, clientFile);
  await agent.open();
  await agent.call('cadence_search', { query: 'Smoke' });
  await app.evaluate(() => {
    const { monitorEventLoopDelay } = process.mainModule.require('perf_hooks');
    globalThis.__loop = monitorEventLoopDelay({ resolution: 1 });
    globalThis.__loop.enable();
  });
  const from = Date.now();
  let refused = 0;
  for (let i = 0; i < 100; i += 1) if ((await agent.call('cadence_search', { query: 'Smoke' })).error) refused += 1;
  const took = Date.now() - from;
  const loop = await app.evaluate(() => {
    const h = globalThis.__loop;
    h.disable();
    const ms = (ns) => Math.round(ns / 1e5) / 10;
    return { p50: ms(h.percentile(50)), p99: ms(h.percentile(99)), max: ms(h.max) };
  });
  agent.child.stdin.end();
  console.log(`  assistant at work: 100 questions in ${took} ms; main process delay p50 ${loop.p50} ms, p99 ${loop.p99} ms, max ${loop.max} ms`);
  check(refused === 0, 'an assistant that asks without a pause gets every answer', `${refused} refused`);
  // A frame is 16 ms: a few frames now and then would not be felt, a stall every question would.
  check(loop.p99 < 50, 'an assistant at work does not hold up the app', JSON.stringify(loop));
}

/** Desktop apps start the helper once and keep it: Cadence may be closed then, and be opened only later. */
async function awayAndBack(run, file, clientFile, { hello, rpc, call }, userData) {
  await run.stop();
  const child = spawn(file, ['mcp', clientFile], { stdio: ['pipe', 'pipe', 'inherit'] });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  const answer = (id) => out.split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((m) => m?.id === id);
  child.stdin.write(hello + rpc(2, 'tools/list', {}) + call(3, 'cadence_today'));
  await until('answers while Cadence is closed', async () => answer(1) && answer(2) && answer(3));
  check(answer(1).result?.capabilities && answer(3).result?.isError && /not open/.test(answer(3).result.content[0].text), 'the helper answers for itself while Cadence is closed', out);
  const next = await launch(userData);
  await signInIfAsked(next.page);
  await next.app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async (...a) => ({ response: (a.at(-1).buttons ?? []).indexOf('Allow') });
  });
  await unlock(next.page, PIN);
  await signedIn(next.page).waitFor();
  // It connects when the agent asks something, not before. Cadence begins to listen a moment after the unlock.
  let id = 3;
  await until('the same helper is answered again', async () => {
    id += 1;
    child.stdin.write(call(id, 'cadence_search'));
    await until('an answer', async () => answer(id));
    return !answer(id).result.isError;
  }, 20_000);
  const found = answer(id).result.content[0].text;
  child.stdin.write(rpc(id + 1, 'tools/list', {}));
  await until('the tools', async () => answer(id + 1));
  const { tools } = answer(id + 1).result;
  check(out.includes('list_changed'), 'the agent hears that the tools may have changed');
  const missing = AGENT_TOOLS.filter((name) => !tools.some((t) => t.name === name));
  check(missing.length === 0 && tools.length === AGENT_TOOLS.length, 'every tool is offered again', `missing: ${missing.join(', ') || 'none'}, offered: ${tools.length}`);
  check(found.includes('Smoke open note'), 'the same helper reaches Cadence once it is open again', out);
  child.stdin.end();
  return next;
}

/**
 * Claude Code and Codex as installed on this machine: the wizard adds Cadence, the agent itself sees it, and
 * disconnecting leaves their settings as they were. Only on throwaway machines: these are the real settings files.
 */
async function realAgents(page, startWizard) {
  const home = os.homedir();
  const read = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);
  const claude = path.join(home, '.local/bin/claude');
  const claudeServers = () => JSON.stringify(JSON.parse(read(path.join(home, '.claude.json')) ?? '{}').mcpServers ?? {});
  const agents = [
    { label: 'ChatGPT and Codex', program: 'codex', settings: () => read(path.join(home, '.codex/config.toml')), sees: (o) => o.includes('cadence-agent') },
    // Claude Code starts the server to see whether it answers.
    { label: 'Claude Code', program: claude, settings: claudeServers, sees: (o) => o.includes('cadence-agent') && /connected/i.test(o) },
  ];
  for (const { label, program, settings, sees } of agents) {
    if ((await helper(program, ['--version'])).code !== 0) {
      console.log(`  ${label} is not installed, not tried`);
      continue;
    }
    const before = settings();
    const dialog = await startWizard(new RegExp(`^${label}`));
    await dialog.getByRole('button', { name: 'Connect', exact: true }).click();
    const done = dialog.getByRole('button', { name: 'Done' });
    await done.or(dialog.getByRole('alert')).first().waitFor({ timeout: 60_000 });
    const added = await done.isVisible();
    check(added, `Cadence adds itself to ${label}`, await dialog.innerText());
    if (!added) {
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      continue;
    }
    await done.click();
    const got = await helper(program, ['mcp', 'get', 'cadence']);
    check(got.code === 0 && sees(got.out), `${label} sees Cadence`, got.err || got.out);
    const row = page.locator('.agent-access__client', { hasText: label });
    await row.getByRole('button', { name: `More for ${label}` }).click();
    await page.getByRole('menuitem', { name: 'Disconnect' }).click();
    await page.getByRole('dialog').last().getByRole('button', { name: 'Disconnect' }).click();
    await row.waitFor({ state: 'detached' });
    check(settings() === before, `disconnecting leaves the settings of ${label} as they were`, JSON.stringify([before, settings()]));
  }
}

/** Quits the way the menu does and waits for the process. False when it is still there after 30 s (then it is ended). */
async function quits({ app }) {
  const child = app.process();
  const gone = child.exitCode === null ? new Promise((resolve) => child.once('exit', () => resolve(true))) : Promise.resolve(true);
  await app.evaluate(({ app: a }) => void setImmediate(() => a.quit())).catch(() => undefined);
  const done = await Promise.race([gone, sleep(30_000).then(() => false)]);
  if (!done) child.kill('SIGKILL');
  return done;
}

/** macOS: notes pinned to the desktop never keep Cadence from quitting, and are back at the next start. */
async function pinnedNotesScenario() {
  if (!isMac) {
    console.log('- skipped: notes are pinned to the desktop on macOS only');
    return;
  }
  const shown = (run) =>
    run.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.getTitle() === 'Sticky note' && w.isVisible()).length);
  const userData = tempDir();
  let run = await launch(userData);
  await register(run.page);
  await goto(run.page, '#/notes');
  for (const [i, text] of ['Smoke pinned one', 'Smoke pinned two'].entries()) {
    await run.page.getByRole('button', { name: 'New note or list' }).click();
    await run.page.getByRole('menuitem', { name: 'New note' }).click();
    await run.page.locator('.ProseMirror[contenteditable="true"]').first().click();
    await run.page.keyboard.insertText(text);
    await run.page.getByRole('button', { name: 'Pin to desktop' }).click();
    await until(`sticky note ${i + 1} shows`, async () => (await shown(run)) === i + 1);
  }
  check(await quits(run), 'quits with two notes pinned to the desktop');

  run = await launch(userData);
  await signInIfAsked(run.page);
  await signedIn(run.page).waitFor({ timeout: 60_000 });
  check((await until('the sticky notes are back', async () => (await shown(run)) === 2).catch(() => false)) === true, 'both are back after the restart');
  const texts = JSON.stringify(await run.page.evaluate(() => window.cadence.loadData()));
  check(['Smoke pinned one', 'Smoke pinned two'].every((t) => texts.includes(t)), 'and nothing typed before quitting is lost');
  await run.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle() === 'Sticky note')?.close());
  await until('one is hidden', async () => (await shown(run)) === 1);
  check(run.problems.length === 0, 'no page error', run.problems.join(' | '));
  check(await quits(run), 'quits with one of them hidden');
}

/** A data folder made by the oldest supported release opens here, with its notes and its PIN. */
async function oldDataScenario() {
  const fixtures = path.join(root, 'electron/compat/fixtures');
  const label = fs.readdirSync(fixtures).sort()[0];
  const expected = JSON.parse(fs.readFileSync(path.join(fixtures, label, 'expected.json'), 'utf8'));
  const userData = tempDir();
  fs.cpSync(path.join(fixtures, label, 'userData'), userData, { recursive: true });
  for (const again of [false, true]) {
    const run = await launch(userData);
    await signInIfAsked(run.page, expected.email, expected.password);
    if (await lockScreen(run.page).isVisible()) await unlock(run.page, expected.pin);
    await signedIn(run.page).waitFor({ timeout: 60_000 });
    await closeTour(run.page);
    await goto(run.page, '#/notes');
    const data = await run.page.evaluate(() => window.cadence.loadData());
    const ids = new Set(data.notes.map((n) => n.id));
    const todos = new Set(data.todoItems.map((t) => t.id));
    check(
      expected.notes.every((n) => ids.has(n.id)) && expected.todos.every((t) => todos.has(t.id)),
      `${label} data opens with every note and task${again ? ', also after a restart' : ''}`,
    );
    await run.page.getByText('Plain body one').first().waitFor();
    check(run.problems.length === 0, 'no page error', run.problems.join(' | '));
    await run.stop();
  }
}

/**
 * Cadence is quit and an assistant asks (scripts/smoke/agentStart.mjs). macOS opens the installed app with the account's own
 * data folder, so this runs only on a throwaway machine, with the app in a folder it would be installed to.
 */
async function agentStartScenario() {
  const bundle = executablePath?.match(/^(.*\.app)\/Contents\/MacOS\/[^/]+$/)?.[1];
  if (!isMac || !process.env.CI || !bundle) {
    console.log('- skipped: needs the packaged app on a throwaway Mac');
    return;
  }
  const dataDir = path.join(os.homedir(), 'Library/Application Support/Cadence');
  if (fs.existsSync(dataDir)) throw new Error(`there is Cadence data on this machine: ${dataDir}`);
  const state = path.join(tempDir(), 'appstate');
  execFileSync('swiftc', ['-O', path.join(root, 'scripts/smoke/mac-app-state.swift'), '-o', state]);
  const { page, app } = await launch(null);
  await register(page);
  await goto(page, '#/notes');
  await newList(page, 'Open list');
  await newList(page, 'Closed list');
  await writeAgentNotes(page, 'Open list', 'Closed list');
  const taskList = await page.evaluate(async () => (await window.cadence.loadData()).todoGroups[0].name);
  await createPin(page);
  const settings = await connectByHand(page, ['Open list', 'Can add and label notes in Open list', 'Can edit notes in Open list', taskList, `Can add and change tasks in ${taskList}`]);
  const [entry] = Object.values(JSON.parse(settings).mcpServers);
  await sleep(1000);
  await app.close();
  await agentStart({
    check,
    until,
    sleep,
    bundle,
    dataDir,
    helper: entry.command,
    clientFile: entry.args[1],
    pin: PIN,
    noteList: 'Open list',
    taskList,
    secret: 'kedi1234',
    userGoesTo: async (name) => {
      execFileSync('open', ['-a', name]);
      await sleep(2000);
    },
    openByHand: () => execFileSync('open', ['-a', bundle]),
    state: (pid) => JSON.parse(execFileSync(state, [String(pid)], { encoding: 'utf8' })),
    watch: (seconds) => new Promise((resolve) => {
      const child = spawn(state, ['watch', String(seconds)]);
      let out = '';
      child.stdout.on('data', (d) => (out += d));
      child.once('close', () => resolve(out.trim().replaceAll('\n', ' | ')));
    }),
  });
}

/**
 * The published app updates itself to the published `CADENCE_SMOKE_UPDATE_TO`, as on a user's Mac: found, downloaded, installed by
 * macOS and started again. What comes back is as users get it and cannot be driven from outside, so this looks at the screen,
 * types the PIN on the keyboard and asks for a note through the assistant that was connected before.
 */
async function updateScenario() {
  const to = process.env.CADENCE_SMOKE_UPDATE_TO;
  const bundle = executablePath?.match(/^(.*\.app)\/Contents\/MacOS\/[^/]+$/)?.[1];
  if (!isMac || !process.env.CI || !bundle || !to) {
    console.log('- skipped: needs a published app on a throwaway Mac, and the version to update to');
    return;
  }
  const dataDir = path.join(os.homedir(), 'Library/Application Support/Cadence');
  if (fs.existsSync(dataDir)) throw new Error(`there is Cadence data on this machine: ${dataDir}`);
  const reader = path.join(tempDir(), 'screen-text');
  execFileSync('swiftc', ['-O', path.join(root, 'scripts/smoke/screen-text.swift'), '-o', reader]);
  const folder = shots ?? tempDir();
  fs.mkdirSync(folder, { recursive: true });
  const screen = (name) => {
    const file = path.join(folder, `update-${name}.png`);
    execFileSync('screencapture', ['-x', file]);
    return execFileSync(reader, [file], { encoding: 'utf8' });
  };
  const seen = (what, pattern, ms = 60_000) => until(what, async () => (pattern.test(screen('now')) ? screen(what.replace(/\W+/g, '-')) : ''), ms);
  const click = async (words) => {
    screen('now');
    const r = spawnSync(reader, ['click', path.join(folder, 'update-now.png'), words], { encoding: 'utf8' });
    await sleep(1500);
    return r.status === 0;
  };
  const typePin = () => execFileSync('osascript', [
    '-e', 'tell application "Cadence" to activate', '-e', 'delay 1',
    '-e', `tell application "System Events" to keystroke "${PIN}"`, '-e', 'delay 0.5', '-e', 'tell application "System Events" to key code 36',
  ]);
  const version = () => execFileSync('plutil', ['-extract', 'CFBundleShortVersionString', 'raw', path.join(bundle, 'Contents/Info.plist')], { encoding: 'utf8' }).trim();
  const pids = () => {
    try {
      return execFileSync('pgrep', ['-x', 'Cadence'], { encoding: 'utf8' }).trim().split('\n').map(Number);
    } catch {
      return [];
    }
  };

  /** What each native helper says when it is started: an unloadable one would say nothing and end by a signal. */
  const helpers = () => Object.fromEntries([['cadence-notify-schedule', 'agent'], ['cadence-keysafe', 'none'], ['cadence-agent', 'none']].map(([name, arg]) => {
    const r = spawnSync(path.join(bundle, 'Contents/MacOS/helpers', name), [arg], { encoding: 'utf8', input: '', timeout: 10_000 });
    // JSON from Swift has its keys in any order.
    return [name, `${r.signal ?? r.status} ${[...r.stdout, ...r.stderr].sort().join('').trim()}`];
  }));
  const crashes = () => {
    const reports = path.join(os.homedir(), 'Library/Logs/DiagnosticReports');
    return fs.existsSync(reports) ? fs.readdirSync(reports).filter((name) => /^cadence/i.test(name)) : [];
  };

  // Versions whose doors are closed cannot be driven from outside: the one installed first then only makes the data.
  const via = process.env.CADENCE_SMOKE_UPDATE_VIA;
  let from = version();
  let helpersBefore = helpers();
  const { page, app } = await launch(null);
  await register(page);
  check((await page.evaluate(() => window.cadence.accountGetRememberMe())).enabled, 'stay signed in is on');
  await goto(page, '#/notes');
  await newList(page, 'Open list');
  await newList(page, 'Closed list');
  await writeAgentNotes(page, 'Open list', 'Closed list');
  // A picture with words in it: whoever can read them on the screen later has seen it decrypted and drawn.
  await page.locator('.notes-page__group-head', { hasText: 'Closed list' }).hover();
  await page.getByRole('button', { name: 'Add note to Closed list' }).click();
  await page.locator('.ProseMirror').first().click();
  await page.keyboard.insertText('Smoke picture note');
  await page.keyboard.press('Enter');
  await page.locator('.ProseMirror').first().evaluate(async (editor) => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 600, height: 160 });
    const c = canvas.getContext('2d');
    c.fillStyle = '#fff';
    c.fillRect(0, 0, 600, 160);
    c.fillStyle = '#000';
    c.font = 'bold 64px Helvetica';
    c.fillText('PICTURE 7391', 60, 100);
    const data = new DataTransfer();
    data.items.add(new File([await new Promise((done) => canvas.toBlob(done))], 'words.png', { type: 'image/png' }));
    editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await page.locator('.ProseMirror img').first().waitFor();
  await sleep(2500);
  await createPin(page);
  const [entry] = Object.values(JSON.parse(await connectByHand(page, ['Open list'])).mcpServers);

  const before = await page.evaluate(async () => {
    const d = await window.cadence.loadData();
    return { notes: d.notes.length, lists: d.noteGroups?.length, tasks: d.todoItems.length };
  });
  let install;
  if (via) {
    await app.close();
    await until('it quits', async () => pids().length === 0, 30_000);
    fs.rmSync(bundle, { recursive: true });
    execFileSync('ditto', [via, bundle]);
    from = version();
    helpersBefore = helpers();
    execFileSync('open', ['-a', bundle]);
    await seen('lock screen of the version in between', /Unlock/);
    typePin();
    await sleep(5000);
    if (/find\s+devices on local networks/.test(screen('now'))) (await click("Don't Allow")) || (await click('Don’t Allow'));
    execFileSync('osascript', ['-e', 'tell application "System Events" to keystroke "," using command down']);
    await sleep(3000);
    // About is below what the screen shows; the search brings it up.
    await click('Search settings');
    execFileSync('osascript', ['-e', 'tell application "System Events" to keystroke "About"']);
    await sleep(1500);
    await click('App profile'); // the keyboard scrolls what was clicked last
    const key = (code) => execFileSync('osascript', ['-e', `tell application "System Events" to key code ${code}`]);
    for (let n = 0; n < 8 && !/Check for updates/.test(screen('now')); n += 1) {
      // The card, not the line with a tick in the description of a profile.
      if (/^Auto updates/m.test(screen('now'))) await click('Auto updates');
      else key(121); // page down
      await sleep(1000);
    }
    // While its own check of the start runs, a press is not answered.
    let said = '';
    for (let n = 0; n < 3 && !/ready to install/i.test(said); n += 1) {
      await click('Check for updates');
      said = await seen('the new version', /ready to install/i, 45_000).catch(() => screen('no-update'));
    }
    if (/ready to install/i.test(said)) {
      check(true, 'the new version is found and downloaded');
      install = async () => {
        if (!(await click('Install & restart'))) await click('restart');
      };
    } else {
      console.log(`  the button was not reached, so it updates as it does by itself: found after the start, installed when it quits. Seen: ${said}`);
      install = async () => {
        execFileSync('osascript', ['-e', 'tell application "Cadence" to quit']);
        await until('it installs the new version when it quits', async () => pids().length === 0 && version() === to, 180_000);
        check(true, 'the new version is found and downloaded by itself, and installed when it quits');
        execFileSync('open', ['-a', bundle]);
      };
    }
  } else {
    await openCard(page, /^About/, /^Auto updates/, page.getByRole('button', { name: 'Check for updates' }));
    const askForUpdates = async () => {
      await page.getByRole('button', { name: 'Check for updates' }).click();
      const modal = page.locator('.updater-backdrop');
      await modal.getByText(/ready to install|latest version|could not|failed/i).first().waitFor({ timeout: 10 * 60_000 });
      return modal;
    };
    const betas = page.getByRole('radio', { name: 'Stable and beta versions' });
    if (to.includes('-beta')) {
      const modal = await askForUpdates();
      const said = await modal.innerText();
      check(/latest version/i.test(said), 'with stable versions only it is offered nothing', said);
      await modal.getByRole('button', { name: 'OK' }).click();
      // It moves once the main process has kept the choice, so Playwright's check(), which looks at once, would call it broken.
      await betas.click();
      await until('betas are chosen', () => betas.isChecked());
      await sleep(3000);
    }
    const modal = await askForUpdates();
    // The dialog opens on the answer of the check before; the new one follows by itself.
    await modal.getByText(/ready to install|could not|failed/i).first().waitFor({ timeout: 10 * 60_000 }).catch(() => undefined);
    const said = await modal.innerText();
    check(/ready to install/i.test(said), 'the new version is found and downloaded', said);
    install = async () => {
      const closed = app.waitForEvent('close', { timeout: 120_000 });
      await modal.getByRole('button', { name: 'Install & restart' }).click();
      await closed;
    };
  }
  console.log(`  before: ${from}, ${JSON.stringify(before)}`);
  const [old] = pids();
  // A chat that stays open through the update, as agent apps keep theirs: its helper is the old version's program.
  const kept = startAgent(entry.command, entry.args[1]);
  await kept.open();
  const keptBefore = await kept.call('cadence_search', { query: 'Smoke' }, 60_000);
  check(keptBefore.text.includes('Smoke open note'), 'before the update, the chat that stays open reads the note', keptBefore.text);
  await install();
  await until('the old version is closed', async () => !pids().includes(old), 120_000);
  const during = await kept.call('cadence_search', { query: 'Smoke' }, 60_000).catch((err) => ({ error: true, text: err.message }));
  console.log(`  during the update it hears: ${during.text}`);
  check(during.error && /nothing was read or changed|may or may not have been made/i.test(during.text), 'during the update, the open chat hears why, and whether anything was done', during.text);
  await until('the new version starts by itself', async () => version() === to && pids().length > 0 && !pids().includes(old), 180_000);
  // For the first seconds the new version runs but does not listen yet, and the helper still says that it is being updated.
  let beforePin;
  await until('it listens', async () => {
    beforePin = await kept.call('cadence_search', { query: 'Smoke' }, 60_000).catch((err) => ({ error: true, text: err.message }));
    return !/being updated/i.test(beforePin.text);
  }, 60_000).catch(() => undefined);
  console.log(`  after the update, before the PIN, it hears: ${beforePin.text}`);
  check(beforePin.error && /locked|unlock/i.test(beforePin.text) && !beforePin.text.includes('Smoke open note'), 'after the update, before the PIN, the open chat hears that Cadence is locked', beforePin.text);
  check(true, `${from} became ${to} and started again by itself`);
  execFileSync('codesign', ['--verify', '--deep', '--strict', bundle]);
  execFileSync('spctl', ['--assess', '--type', 'execute', bundle]);
  check(true, 'macOS accepts what was installed');
  const helpersNow = helpers();
  check(JSON.stringify(helpersNow) === JSON.stringify(helpersBefore), 'its helpers start and say what they said before', JSON.stringify([helpersBefore, helpersNow]));

  /** Through the signed helper of the new version, with the key the old one kept in the keychain. */
  const readsTheNote = async (when) => {
    const agent = startAgent(entry.command, entry.args[1]);
    await agent.open();
    const answer = await until('an answer', async () => {
      const a = await agent.call('cadence_search', { query: 'Smoke' }, 60_000);
      return a.error ? null : a;
    }, 90_000).catch((err) => ({ text: err.message }));
    check(answer.text.includes('Smoke open note') && !answer.text.includes('kedi1234') && !answer.text.includes('closed note'), `${when}: the note is there, and the assistant connected before reads it`, answer.text);
    agent.child.stdin.end();
  };
  for (const when of ['after the update', 'after one more start']) {
    // A lost keychain key would show the sign-in page, a refused one a question of macOS.
    const text = await seen(`lock screen ${when}`, /Unlock/);
    check(!/create account|keychain/i.test(text), `${when}: still signed in, only the PIN is asked for`, text);
    typePin();
    if (when === 'after the update') {
      const from = Date.now();
      const again = await until('the open chat is answered', async () => {
        const a = await kept.call('cadence_search', { query: 'Smoke' }, 60_000);
        return a.error ? null : a;
      }, 60_000).catch((err) => ({ text: err.message }));
      console.log(`  the open chat is answered ${Date.now() - from} ms after the PIN`);
      check(again.text.includes('Smoke open note') && !again.text.includes('kedi1234'), 'the chat that stayed open through the update is answered after the PIN, by the old helper', again.text);
      kept.child.stdin.end();
    }
    await readsTheNote(when);
    // The assistant's answer can be faster than the window.
    await sleep(3000);
    if (when === 'after the update') {
      // GitHub's own program on this machine asks for something of its own, right over the note.
      if (/find\s+devices on local networks/.test(screen('now'))) (await click("Don't Allow")) || (await click('Don’t Allow'));
      // Versions from 2027.1.110 on show their notes once, in front of everything.
      if (/What.s new in Cadence/.test(screen('whats-new'))) {
        check(true, 'after the update it shows what is new');
        await click('Close');
        const left = screen('closed');
        check(!/What.s new in Cadence/.test(left), 'and closes', left);
      }
      if (!/Smoke picture note/.test(screen('open'))) await click('Notes');
      await click('Smoke picture note');
      const shown = screen('picture');
      check(/PICTURE 7391/.test(shown), 'a picture in a note is drawn', shown);
      // Typed as a user types: the spelling check of macOS looks at words that are written.
      if (!(await click('Smoke picture note'))) console.log('  the text of the note is not on the screen');
      execFileSync('osascript', ['-e', 'tell application "System Events" to key code 124 using command down', '-e', 'tell application "System Events" to keystroke " wrongg"', '-e', 'delay 0.5', '-e', 'tell application "System Events" to keystroke " table "']);
      await sleep(4000);
      const typed = screen('spelling');
      const red = (words) => Number(spawnSync(reader, ['red', path.join(folder, 'update-spelling.png'), words], { encoding: 'utf8' }).stdout);
      const [wrong, right] = [red('wrongg'), red('table')];
      check(wrong > 5 && !(right > 5), 'the spelling check marks a wrong word and no right one', `${wrong} and ${right}: ${typed}`);
      execFileSync('osascript', ['-e', 'tell application "Cadence" to quit']);
      await until('it quits', async () => pids().length === 0, 30_000);
      execFileSync('open', ['-a', bundle]);
    } else {
      const again = screen('again');
      check(!/What.s new in Cadence/.test(again), `${when}: what is new is not shown a second time`, again);
    }
  }
  execFileSync('osascript', ['-e', 'tell application "Cadence" to quit']);
  await until('it quits', async () => pids().length === 0, 30_000);
  check(crashes().length === 0, 'macOS has seen no crash of Cadence', crashes().join(', '));
}

const scenarios = [
  ['New user', newUserScenario],
  ['Workspace', workspaceScenario],
  ['Pinned notes', pinnedNotesScenario],
  ['Crash', crashScenario],
  ['Starts without a change', idleStartsScenario],
  ['Data of an older release', oldDataScenario],
];
/** On its own only: it uses the data folder of an installed Cadence. */
const alone = [
  ['Assistant opens Cadence', agentStartScenario],
  ['Updates itself', updateScenario],
];
/** CADENCE_SMOKE_ONLY="New user" runs one of them. */
const only = process.env.CADENCE_SMOKE_ONLY;
for (const [name, scenario] of only ? [...scenarios, ...alone].filter(([n]) => n === only) : scenarios) {
  console.log(`\n${name}`);
  try {
    await scenario();
  } catch (err) {
    check(false, name, err instanceof Error ? err.message : String(err));
    if (shots && current) {
      fs.mkdirSync(shots, { recursive: true });
      await current.page.screenshot({ path: path.join(shots, `${name.replace(/\W+/g, '-')}.png`), timeout: 5000 }).catch(() => undefined);
    }
    await current?.app.close().catch(() => undefined);
  }
}
for (const dir of temp) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
