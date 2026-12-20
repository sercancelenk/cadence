#!/usr/bin/env node
/**
 * File mode checks against a PACKAGED build (release gate before a beta). Same style as smoke-packaged.mjs:
 * it runs against a throwaway data folder (CADENCE_USER_DATA_DIR) and throwaway files, so it never touches
 * real data.
 *
 *   node scripts/smoke-packaged-file-mode.mjs <path to Cadence.app/Contents/MacOS/Cadence> [work dir]
 *
 * What it checks:
 *  1. Preview of a .md file with raw HTML: the HTML-parser chunk loads from file://, no failed request,
 *     no page error, no console error; <script> does not run; HTML renders as (sanitised) elements.
 *  2. Hand-over: `open-file` emitted in main (the event Finder / `open -a` sends) while signed in.
 *  3. Save in place: Cmd+S writes the text; extended attribute and Finder tag survive; a session backup
 *     exists while the file is open and is gone after close.
 *  4. Sign-out with unsaved text: "Don't save" leaves the file bytes as they were, "Save" writes the text.
 *  5. Main routes have no console error / failed request; sidebar choice survives a restart; quit with a
 *     dirty file asks first.
 * Screenshots go to <work dir>/shots. Exit code 1 when a check fails.
 *
 * Keychain: Cadence keeps the "Stay signed in" key with Electron `safeStorage` (macOS Keychain item
 * "Cadence Safe Storage", the same name as the installed app's). A locally signed copy is not on that
 * item's access list, so macOS asks for the login password. To keep the run away from the Keychain, the
 * script replaces `safeStorage` in the main process right after launch (before any account exists) with
 * "not available", and turns "Stay signed in" off after sign-up, so the restart does not read it either.
 * Set CADENCE_QA_KEYCHAIN=1 to run with the real `safeStorage` (macOS may then show the prompt).
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron } from 'playwright';

const executablePath = process.argv[2];
if (!executablePath || !fs.existsSync(executablePath)) {
  console.error('Usage: node scripts/smoke-packaged-file-mode.mjs <path to the packaged executable> [work dir]');
  process.exit(1);
}
const work = process.argv[3] ? path.resolve(process.argv[3]) : fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-fm-'));
fs.mkdirSync(work, { recursive: true });
const userData = fs.mkdtempSync(path.join(work, 'userdata-'));
const filesDir = fs.mkdtempSync(path.join(work, 'files-'));
const shots = path.join(work, 'shots');
fs.mkdirSync(shots, { recursive: true });

const EMAIL = 'qa@example.invalid';
const PASSWORD = 'qa-password-123';

let failed = false;
const check = (ok, what, detail) => {
  console.log(`${ok ? '✓' : '✗'} ${what}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failed = true;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isMac = process.platform === 'darwin';

/** Problems the page reports: page errors, console errors, failed requests (file:// included). */
function watch(page, log) {
  page.on('pageerror', (e) => log.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') log.push(`console.error: ${m.text()}`);
  });
  page.on('requestfailed', (r) => log.push(`requestfailed: ${r.url()} ${r.failure()?.errorText ?? ''}`));
}

const USE_KEYCHAIN = process.env.CADENCE_QA_KEYCHAIN === '1';

/** safeStorage reports "not available"; every call is counted (main: globalThis.__qaKeychainCalls). */
async function keepAwayFromKeychain(app) {
  return app.evaluate(({ safeStorage }) => {
    const calls = (globalThis.__qaKeychainCalls = globalThis.__qaKeychainCalls ?? []);
    safeStorage.isEncryptionAvailable = () => {
      calls.push('isEncryptionAvailable');
      return false;
    };
    safeStorage.encryptString = () => {
      calls.push('encryptString');
      throw new Error('qa: keychain disabled');
    };
    safeStorage.decryptString = () => {
      calls.push('decryptString');
      throw new Error('qa: keychain disabled');
    };
    return safeStorage.isEncryptionAvailable() === false && calls.splice(0).length === 1;
  });
}

async function keychainCalls(app) {
  return app.evaluate(() => [...(globalThis.__qaKeychainCalls ?? [])]);
}

async function launch() {
  const app = await electron.launch({ executablePath, env: { ...process.env, CADENCE_USER_DATA_DIR: userData }, timeout: 60000 });
  if (!USE_KEYCHAIN) check(await keepAwayFromKeychain(app), 'safeStorage replaced in main (no Keychain access)');
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  const log = [];
  const requests = [];
  watch(page, log);
  page.on('requestfinished', (r) => requests.push(r.url()));
  return { app, page, log, requests };
}

/**
 * Dialogs that can sit over a fresh account (welcome tour, recovery codes), closed the way a user would.
 * The tour can open a moment after sign-up, and its first step has no Skip: a profile is picked, then Next.
 */
async function dismissOnboarding(page) {
  for (let i = 0; i < 12; i += 1) {
    const tour = page.locator('.welcome-tour__backdrop');
    if (await tour.isVisible().catch(() => false)) {
      const personal = tour.getByText('Personal', { exact: true });
      if (await personal.isVisible().catch(() => false)) await personal.click().catch(() => undefined);
      const box = tour.getByRole('checkbox').first();
      if (await box.isVisible().catch(() => false)) await box.check().catch(() => undefined);
      const skip = tour.getByRole('button', { name: /^skip$/i });
      const next = tour.locator('.app-modal__btn-confirm, .btn--primary').last();
      if (await skip.isVisible().catch(() => false)) await skip.click().catch(() => undefined);
      else await next.click().catch(() => undefined);
      await sleep(400);
      continue;
    }
    const dialog = page.getByRole('dialog').first();
    if (!(await dialog.isVisible().catch(() => false))) return;
    const button = dialog.getByRole('button', { name: /saved them|i have saved|done|skip|close|got it|not now|continue/i }).first();
    if (!(await button.isVisible().catch(() => false))) return;
    const box = dialog.getByRole('checkbox').first();
    if (await box.isVisible().catch(() => false)) await box.check().catch(() => undefined);
    await button.click().catch(() => undefined);
    await sleep(400);
  }
}

/** Waits out the tour's late start once after sign-up, so later steps are not covered by it. */
async function settleOnboarding(page) {
  await page.locator('.welcome-tour__backdrop').waitFor({ timeout: 5000 }).catch(() => undefined);
  await dismissOnboarding(page);
}

async function register(page) {
  await page.waitForSelector('text=/sign in/i', { timeout: 30000 });
  await page.getByRole('link', { name: /create one|create (an )?account|sign up|register/i }).first().click();
  await page.getByPlaceholder('e.g. Jane Doe').fill('QA');
  await page.locator('input[type="email"]').fill(EMAIL);
  const pwd = page.locator('input[type="password"]');
  await pwd.nth(0).fill(PASSWORD);
  await pwd.nth(1).fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.waitForFunction(() => !/#\/(login|register)/.test(location.hash), null, { timeout: 30000 });
  await sleep(1500);
  await settleOnboarding(page);
}

async function signIn(page) {
  // A restart may resume the session ("Stay signed in"): then there is no sign-in form.
  await page.waitForFunction(() => /#\/login/.test(location.hash) || !!document.querySelector('[aria-label="Account menu"]'), null, { timeout: 30000 });
  if (!/#\/login/.test(page.url())) return;
  await page.locator('input[type="email"]').fill(EMAIL);
  await page.locator('input[type="password"]').first().fill(PASSWORD);
  await page.getByRole('button', { name: /^sign in$/i }).click();
  await page.waitForFunction(() => !/#\/(login|register)/.test(location.hash), null, { timeout: 30000 });
  await sleep(1500);
  await dismissOnboarding(page);
}

/** The event Finder and `open -a` send (electron/main.cjs `open-file`). */
async function handOver(app, filePath) {
  // The welcome tour can open a moment after sign-up; it would sit over the file page.
  const page = app.windows()[0];
  if (page) await dismissOnboarding(page);
  await app.evaluate(({ app: a }, p) => {
    a.emit('open-file', { preventDefault() {} }, p);
  }, filePath);
}

async function waitForFilePage(page, name) {
  await page.waitForFunction(() => location.hash.startsWith('#/file/'), null, { timeout: 15000 });
  await page.getByRole('textbox', { name: `Text of ${name}` }).waitFor({ timeout: 15000 });
}

const editor = (page, name) => page.getByRole('textbox', { name: `Text of ${name}` });

async function typeAtEnd(page, name, text) {
  const box = editor(page, name);
  await box.click();
  await page.keyboard.press('Meta+ArrowDown');
  await page.keyboard.type(text);
}

function xattrList(p) {
  try {
    return execFileSync('/usr/bin/xattr', [p], { encoding: 'utf8' }).trim().split('\n').filter(Boolean);
  } catch {
    return [];
  }
}
function xattrRead(p, key) {
  try {
    return execFileSync('/usr/bin/xattr', ['-p', key, p], { encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
}

function backupFiles() {
  const root = path.join(userData, 'external-file-backups');
  if (!fs.existsSync(root)) return [];
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out.push(path.relative(root, p));
    }
  };
  walk(root);
  return out;
}

async function closeFile(page) {
  await dismissOnboarding(page);
  await page.getByRole('button', { name: 'Close', exact: true }).first().click();
  await page.waitForFunction(() => !location.hash.startsWith('#/file/'), null, { timeout: 10000 });
}

// ---------------------------------------------------------------------------------------------------------

const HTML_MD = [
  '# Preview check',
  '',
  '<div class="qa-div" id="qa-div">Raw div text</div>',
  '',
  '<details id="qa-details"><summary>More</summary>Hidden body</details>',
  '',
  '| A | B |',
  '|---|---|',
  '| 1 | 2 |',
  '',
  '<table id="qa-table"><tr><td>cell</td></tr></table>',
  '',
  '<script>window.__qaScriptRan = true; document.title = "PWNED";</script>',
  '',
  '<img src="x" onerror="window.__qaOnerrorRan = true">',
  '',
].join('\n');

const previewFile = path.join(filesDir, 'preview.md');
fs.writeFileSync(previewFile, HTML_MD);
const saveFile = path.join(filesDir, 'save.md');
fs.writeFileSync(saveFile, 'first line\n');
const signOutFile = path.join(filesDir, 'signout.md');
fs.writeFileSync(signOutFile, 'sign-out base\n');
const quitFile = path.join(filesDir, 'quit.md');
fs.writeFileSync(quitFile, 'quit base\n');

/** The sidebar row hidden before the restart: { label, on }. */
let sidebarSet = null;

let s = await launch();
try {
  await register(s.page);
  check(!/#\/(login|register)/.test(s.page.url()), 'registered and signed in');
  if (!USE_KEYCHAIN) {
    const r = await s.page.evaluate(() => window.cadence.accountSetRememberMe({ value: false }));
    check(r?.ok === true, '"Stay signed in" turned off', JSON.stringify(r));
    console.log(`  safeStorage calls so far (stubbed): ${JSON.stringify(await keychainCalls(s.app))}`);
  }

  // 1. Preview with raw HTML.
  s.log.length = 0;
  await handOver(s.app, previewFile);
  await waitForFilePage(s.page, 'preview.md');
  // Preview is on by default (FileModePage `showPreview`); press it only when it is off.
  const previewButton = s.page.getByRole('button', { name: 'Preview' });
  if ((await previewButton.getAttribute('aria-pressed')) !== 'true') await previewButton.click();
  await s.page.locator('.md-prose details').first().waitFor({ timeout: 10000 }).catch(() => undefined);
  await sleep(1500);
  const preview = await s.page.evaluate(() => {
    const root = document.querySelector('.md-prose');
    if (!root) return { missing: true };
    return {
      scriptRan: window.__qaScriptRan === true,
      onerrorRan: window.__qaOnerrorRan === true,
      title: document.title,
      missing: false,
      div: !!root.querySelector('div#user-content-qa-div'),
      classKept: !!root.querySelector('.qa-div'),
      html: root.innerHTML.slice(0, 1500),
      details: !!root.querySelector('details'),
      summary: root.querySelector('details summary')?.textContent ?? null,
      tables: root.querySelectorAll('table').length,
      scriptsInPreview: root.querySelectorAll('script').length,
      imgOnerror: [...root.querySelectorAll('img')].map((i) => i.getAttribute('onerror')),
      rawTextShown: /<div|<details|<script/.test(root.textContent ?? ''),
    };
  });
  const chunk = s.requests.filter((u) => /vendor-html-parse-[^/]*\.js$/.test(u));
  await s.page.screenshot({ path: path.join(shots, 'q1-preview.png') });
  console.log('  preview', JSON.stringify(preview));
  console.log('  html-parse chunk', JSON.stringify(chunk));
  console.log('  problems', JSON.stringify(s.log));
  check(chunk.length > 0 && chunk.every((u) => u.startsWith('file://')), 'vendor-html-parse chunk loaded from file://');
  check(s.log.length === 0, 'no page error / console error / failed request while previewing');
  check(!preview.scriptRan && !preview.onerrorRan && preview.title === 'Cadence', 'no script ran from the file');
  check(!preview.missing && preview.div && preview.details && preview.tables >= 2 && !preview.rawTextShown, 'raw HTML rendered as elements');
  check(preview.scriptsInPreview === 0 && preview.imgOnerror.every((v) => v === null) && !preview.classKept, 'preview sanitised (no script, no on* handler, no class)');
  await closeFile(s.page);

  // 3. Save in place: metadata and session backup.
  if (isMac) {
    execFileSync('/usr/bin/xattr', ['-w', 'com.example.qa', 'qa-value', saveFile]);
    const tagPlist =
      '<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><array><string>Red\n6</string></array></plist>';
    execFileSync('/usr/bin/xattr', ['-w', 'com.apple.metadata:_kMDItemUserTags', tagPlist, saveFile]);
  }
  const before = fs.statSync(saveFile);
  const xBefore = xattrList(saveFile);
  await handOver(s.app, saveFile);
  await waitForFilePage(s.page, 'save.md');
  await typeAtEnd(s.page, 'save.md', 'added by qa\n');
  await s.page.keyboard.press('Meta+s');
  await s.page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'), null, { timeout: 10000 }).catch(() => undefined);
  await sleep(1500);
  const afterText = fs.readFileSync(saveFile, 'utf8');
  const after = fs.statSync(saveFile);
  const xAfter = xattrList(saveFile);
  const backupsWhileOpen = backupFiles();
  console.log(`  inode ${before.ino} -> ${after.ino}; xattrs before ${JSON.stringify(xBefore)} after ${JSON.stringify(xAfter)}`);
  console.log(`  tag after: ${JSON.stringify(xattrRead(saveFile, 'com.apple.metadata:_kMDItemUserTags'))}`);
  console.log(`  backups while open: ${JSON.stringify(backupsWhileOpen)}`);
  check(afterText.includes('added by qa'), 'Cmd+S wrote the new text', JSON.stringify(afterText));
  if (isMac) {
    check(xattrRead(saveFile, 'com.example.qa') === 'qa-value', 'custom extended attribute kept');
    check((xattrRead(saveFile, 'com.apple.metadata:_kMDItemUserTags') ?? '').includes('Red'), 'Finder tag kept');
  }
  check(backupsWhileOpen.length > 0, 'a session backup exists while the file is open');
  await s.page.screenshot({ path: path.join(shots, 'q3-saved.png') });
  await closeFile(s.page);
  await sleep(1000);
  const backupsAfterClose = backupFiles();
  console.log(`  backups after close: ${JSON.stringify(backupsAfterClose)}`);
  check(backupsAfterClose.length === 0, 'session backup gone after close');

  // 7a. Main routes.
  for (const [route, label] of [
    ['#/', 'Home'],
    ['#/notes', 'Notes'],
    ['#/planning', 'Planning'],
    ['#/todos', 'To-dos'],
    ['#/settings#sidebar', 'Settings › Sidebar'],
  ]) {
    s.log.length = 0;
    await s.page.evaluate((h) => {
      location.hash = h;
    }, route);
    await sleep(2500);
    await s.page.screenshot({ path: path.join(shots, `q7-${label.replace(/[^a-z]/gi, '_')}.png`) });
    check(s.log.length === 0, `${label}: no console error / failed request`, s.log.join(' | '));
  }
  // Sidebar choice: hide one optional row.
  const sw = s.page.locator('#sidebar input[role="switch"]:not([disabled])').first();
  const swLabel = await sw.getAttribute('aria-label');
  const wasOn = await sw.isChecked();
  await sw.click();
  await sleep(500);
  const nowOn = await sw.isChecked();
  console.log(`  sidebar switch "${swLabel}" ${wasOn} -> ${nowOn}`);
  check(wasOn !== nowOn, 'sidebar switch changed');
  sidebarSet = { label: swLabel, on: nowOn };

  // 4. Sign-out with unsaved text, "Don't save".
  const soBefore = fs.readFileSync(signOutFile);
  await handOver(s.app, signOutFile);
  await waitForFilePage(s.page, 'signout.md');
  await typeAtEnd(s.page, 'signout.md', 'unsaved text\n');
  await sleep(500);
  await s.page.getByRole('button', { name: 'Account menu' }).click();
  await s.page.getByRole('button', { name: 'Sign out' }).click();
  const q = s.page.getByRole('dialog');
  await q.waitFor({ timeout: 10000 });
  await s.page.screenshot({ path: path.join(shots, 'q4-signout-question.png') });
  // Press Don't save and, in the same tick, Cmd+S: the hold must keep the file as it was.
  await q.getByRole('button', { name: /don.t save/i }).click();
  await s.page.keyboard.press('Meta+s').catch(() => undefined);
  await s.page.waitForFunction(() => /#\/login/.test(location.hash), null, { timeout: 15000 });
  await sleep(1000);
  check(Buffer.compare(soBefore, fs.readFileSync(signOutFile)) === 0, "sign-out › Don't save: file bytes unchanged");

  // 4b. Sign-out with unsaved text, "Save".
  await signIn(s.page);
  await handOver(s.app, signOutFile);
  await waitForFilePage(s.page, 'signout.md');
  await typeAtEnd(s.page, 'signout.md', 'saved at sign-out\n');
  await sleep(500);
  await s.page.getByRole('button', { name: 'Account menu' }).click();
  await s.page.getByRole('button', { name: 'Sign out' }).click();
  await s.page.getByRole('dialog').getByRole('button', { name: /^save$/i }).click();
  await s.page.waitForFunction(() => /#\/login/.test(location.hash), null, { timeout: 15000 });
  await sleep(500);
  check(fs.readFileSync(signOutFile, 'utf8').includes('saved at sign-out'), 'sign-out › Save: text written');

  // 7b. Quit with a dirty file asks first.
  await signIn(s.page);
  await handOver(s.app, quitFile);
  await waitForFilePage(s.page, 'quit.md');
  await typeAtEnd(s.page, 'quit.md', 'dirty at quit\n');
  await sleep(500);
  await s.app.evaluate(({ app: a }) => {
    a.quit();
  });
  const quitQ = s.page.getByRole('dialog');
  const asked = await quitQ.waitFor({ timeout: 10000 }).then(() => true, () => false);
  await s.page.screenshot({ path: path.join(shots, 'q7-quit-question.png') });
  check(asked, 'quit with a dirty file asks first', asked ? await quitQ.innerText() : '');
  const quitBytes = fs.readFileSync(quitFile);
  if (asked) {
    const closed = new Promise((r) => s.app.process().once('exit', (code) => r(code)));
    await quitQ.getByRole('button', { name: /don.t save/i }).click();
    // Main reaches will-quit about 0.4 s after the click; the OS process has been seen to take up to ~20 s more
    // to end (Chromium teardown, same on builds before this change), so the wait is generous and the time shown.
    const t0 = Date.now();
    const code = await Promise.race([closed, sleep(60000).then(() => 'timeout')]);
    check(code === 0, 'app quit after "Don\'t save"', `exit ${code} after ${Date.now() - t0} ms`);
    check(Buffer.compare(quitBytes, fs.readFileSync(quitFile)) === 0, "quit › Don't save: file bytes unchanged");
  }
} catch (err) {
  console.error('✗', err instanceof Error ? err.stack : err);
  await s.page.screenshot({ path: path.join(shots, 'error.png') }).catch(() => undefined);
  failed = true;
} finally {
  await s.app.close().catch(() => undefined);
}

// 7c. Sidebar choice after a restart.
try {
  s = await launch();
  await signIn(s.page);
  await s.page.evaluate(() => {
    location.hash = '#/settings#sidebar';
  });
  await sleep(2500);
  if (!sidebarSet) throw new Error('the sidebar row was not changed before the restart');
  const on = await s.page.getByRole('switch', { name: sidebarSet.label }).isChecked();
  const navRow = await s.page.locator('nav').getByText(sidebarSet.label.replace(/^Show | in the sidebar$/g, ''), { exact: true }).count();
  console.log(`  after restart: "${sidebarSet.label}" checked=${on}, sidebar rows with that name: ${navRow}`);
  check(on === sidebarSet.on, 'sidebar choice kept after a restart');
  check(sidebarSet.on || navRow === 0, 'hidden row is not in the sidebar after the restart');
  await s.page.screenshot({ path: path.join(shots, 'q7-sidebar-after-restart.png') });
  if (!USE_KEYCHAIN) console.log(`  safeStorage calls after restart (stubbed): ${JSON.stringify(await keychainCalls(s.app))}`);
} catch (err) {
  console.error('✗', err instanceof Error ? err.stack : err);
  failed = true;
} finally {
  await s.app.close().catch(() => undefined);
}

const keyCache = fs.readdirSync(userData).filter((f) => f.includes('keycache'));
console.log(`  key cache files in the data folder: ${JSON.stringify(keyCache)}`);
if (!USE_KEYCHAIN) check(keyCache.length === 0, 'no Keychain-wrapped key written');
console.log(`work dir: ${work}`);
process.exit(failed ? 1 : 0);
