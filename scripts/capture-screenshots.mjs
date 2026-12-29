#!/usr/bin/env node
/**
 * Takes every picture of the landing page and the README, from the real desktop app, in one go:
 *
 *   npm run screenshots
 *
 * It builds the web part, starts the app from this checkout in a throwaway data folder, makes an account, imports the
 * made-up workspace (scripts/generate-screenshot-demo.mjs) and photographs each page in the dark and the light theme.
 * Results: docs/screenshots/<name>-<theme>.webp and landing/share.png. Options:
 *
 *   --no-build        use the dist/ that is there
 *   --only a,b        only these pictures
 *   --out <folder>    write somewhere else (nothing in the repository changes)
 *
 * The clock of the window stands still at DEMO_NOW, so two runs show the same dates. Without a screen (a server) start it
 * with `xvfb-run -a`. On anything but a Mac the app is told it runs on macOS, because the page shows the Mac app; it runs
 * from a copy for that, never from electron/ itself. The three window buttons are drawn in, macOS draws them outside
 * the page.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright';
import sharp from 'sharp';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const outDir = option('--out') ? path.resolve(option('--out')) : null;
const only = option('--only')?.split(',');
const wanted = (name) => !only || only.includes(name);

const DEMO_NOW = '2027-01-19T09:40:00.000Z';
const SIZE = { width: 1280, height: 800 };
const SCALE = 2;
const isMac = process.platform === 'darwin';
const PIN = '4826';
const PASSWORD = 'picture-password-123';

const temp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'cad-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The app to start: this checkout, or away from a Mac a copy that believes it is on one. */
function appFolder() {
  if (isMac) return root;
  const dir = path.join(temp, 'app');
  fs.cpSync(path.join(root, 'electron'), path.join(dir, 'electron'), { recursive: true });
  fs.copyFileSync(path.join(root, 'package.json'), path.join(dir, 'package.json'));
  for (const name of ['dist', 'node_modules', 'build', 'public', 'src']) fs.symlinkSync(path.join(root, name), path.join(dir, name));
  // Only the app's own code: Electron itself must keep knowing the real system.
  for (const name of fs.readdirSync(path.join(dir, 'electron'), { recursive: true })) {
    if (!name.endsWith('.cjs')) continue;
    const file = path.join(dir, 'electron', name);
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/\bprocess\.platform\b/g, "'darwin'"));
  }
  // Agent access is offered only when its helper is there. Nothing starts it here.
  const helper = path.join(dir, 'electron/agentAccess/native/cadence-agent');
  fs.writeFileSync(helper, '#!/bin/sh\n', { mode: 0o755 });
  fs.writeFileSync(
    path.join(dir, 'hook.cjs'),
    `const { app, safeStorage } = require('electron');
app.dock ??= { setIcon() {}, setMenu() {}, setBadge() {}, show: async () => {}, hide() {}, isVisible: () => true };
app.setActivationPolicy ??= () => {};
app.show ??= () => {};
app.whenReady().then(() => safeStorage.setUsePlainTextEncryption(true));
`,
  );
  return dir;
}

async function launch() {
  const dir = appFolder();
  const flags = [`--force-device-scale-factor=${SCALE}`, '--lang=en-US'];
  if (!isMac) flags.push('--no-sandbox', '-r', path.join(dir, 'hook.cjs'));
  const home = path.join(temp, 'home');
  fs.mkdirSync(home);
  const app = await electron.launch({
    args: [...flags, dir],
    env: { ...process.env, HOME: home, TZ: 'UTC', LANG: 'en_US.UTF-8', CADENCE_USER_DATA_DIR: path.join(temp, 'data') },
    timeout: 20_000,
  });
  const log = [];
  for (const stream of [app.process().stdout, app.process().stderr]) stream.on('data', (d) => log.push(String(d)));
  const page = await app.firstWindow().catch((err) => {
    throw new Error(`${err.message}\n${log.join('').slice(-3000)}`);
  });
  await page.waitForLoadState('domcontentloaded');
  if (!isMac) {
    // The shortcuts on screen follow navigator.platform.
    const cdp = await page.context().newCDPSession(page);
    const userAgent = (await page.evaluate(() => navigator.userAgent)).replace(/\([^)]*\)/, '(Macintosh; Intel Mac OS X 10_15_7)');
    await cdp.send('Emulation.setUserAgentOverride', { userAgent, platform: 'MacIntel' });
  }
  await page.clock.setFixedTime(new Date(DEMO_NOW));
  await page.reload();
  return { app, page };
}

const goto = async (page, hash) => {
  await page.evaluate((h) => void (location.hash = h), hash);
  await sleep(500);
};

async function signUp(page) {
  await page.getByText(/sign in/i).first().waitFor({ timeout: 60_000 });
  await goto(page, '#/register');
  await page.getByPlaceholder('e.g. Jane Doe').fill('Nora Lind');
  await page.locator('input[type="email"]').fill('nora@example.com');
  for (const n of [0, 1]) await page.locator('input[type="password"]').nth(n).fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('button', { name: 'Account menu' }).first().waitFor({ timeout: 60_000 });
  const tour = page.locator('.welcome-tour__backdrop');
  await tour.waitFor({ timeout: 8000 }).catch(() => undefined);
  for (let i = 0; i < 14 && (await tour.isVisible()); i += 1) {
    const personal = tour.getByRole('button', { name: /^Personal\b/ });
    if (await personal.isVisible()) await personal.click();
    const box = tour.getByRole('checkbox', { name: /saved these codes/i });
    if (await box.isVisible()) await box.check();
    for (const name of [/get started/i, /^skip$/i, /^(next|i saved them)/i]) {
      const button = tour.getByRole('button', { name }).first();
      if ((await button.isVisible()) && (await button.isEnabled())) {
        await button.click();
        break;
      }
    }
    await sleep(300);
  }
}

const settingsCard = async (page, section, title) => {
  await goto(page, '#/settings');
  await page.getByRole('button', { name: section }).first().click();
  const head = page.getByRole('button', { name: title }).first();
  await head.waitFor();
  if ((await head.getAttribute('aria-expanded')) === 'false') await head.click();
  await sleep(300);
};

async function importDemo(app, page) {
  const file = path.join(temp, 'demo.json');
  execFileSync(process.execPath, [path.join(root, 'scripts/generate-screenshot-demo.mjs'), file], {
    env: { ...process.env, TZ: 'UTC', CADENCE_DEMO_NOW: DEMO_NOW },
  });
  await app.evaluate(({ dialog }, chosen) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [chosen] });
  }, file);
  await settingsCard(page, /^Data & backup/, /^Backup & recovery/);
  await page.getByRole('button', { name: /^Import backup/ }).first().click();
  const dialog = page.getByRole('dialog').last();
  await dialog.getByText(/Replace what/).first().click();
  await dialog.getByRole('button', { name: /^(Replace|Import)/ }).last().click();
  await sleep(3000);
}

/** What macOS shows and the page does not: its three window buttons, and scroll bars that hide. */
async function dressAsMac(page) {
  if (isMac) return;
  await page.addStyleTag({
    content: `*::-webkit-scrollbar { width: 0 !important; height: 0 !important; }
      .picture-lights { position: fixed; left: 16px; top: 21px; z-index: 99999; display: flex; gap: 8px; pointer-events: none; }
      .picture-lights i { width: 12px; height: 12px; margin: 1px 0; border-radius: 50%; box-shadow: inset 0 0 0 .5px rgba(0,0,0,.18); }`,
  });
  await page.evaluate(() => {
    const lights = document.createElement('div');
    lights.className = 'picture-lights';
    lights.innerHTML = ['#ff5f57', '#febc2e', '#28c840'].map((c) => `<i style="background:${c}"></i>`).join('');
    document.body.append(lights);
  });
}

async function setTheme(page, theme) {
  if ((await page.evaluate(() => document.documentElement.dataset.theme)) !== theme) {
    await page.getByRole('button', { name: /switch to (light|dark)/i }).first().dispatchEvent('click'); // also under a dialog
  }
  await page.waitForFunction((t) => document.documentElement.dataset.theme === t, theme);
}

const saved = [];
async function save(png, name) {
  const dir = outDir ?? path.join(root, 'docs/screenshots');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${name}.webp`);
  await sharp(png).webp({ quality: 84, effort: 6, smartSubsample: true }).toFile(file);
  saved.push(`${name}.webp ${Math.round(fs.statSync(file).size / 1024)} KB`);
}

/** Waits until nothing moves, then takes the page in both themes. */
async function shoot(page, name, clip) {
  if (!wanted(name)) return;
  await page.mouse.move(SIZE.width / 2, 4);
  await sleep(600);
  for (const theme of ['light', 'dark']) {
    await setTheme(page, theme);
    await page.mouse.move(SIZE.width / 2, 4);
    await page.evaluate(() => document.activeElement?.blur());
    await page.locator('.toast').first().waitFor({ state: 'hidden', timeout: 10_000 }).catch(() => undefined);
    await sleep(500);
    await save(await page.screenshot({ animations: 'disabled', caret: 'hide', ...(clip ? { clip: await clip() } : {}) }), `${name}-${theme}`);
  }
}

/** The rectangle around some elements, with room around it, inside the window. */
async function around(page, locators, pad = 0) {
  const boxes = await Promise.all(locators.map((l) => l.boundingBox()));
  const view = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
  const x = Math.max(0, Math.min(...boxes.map((b) => b.x)) - pad);
  const y = Math.max(0, Math.min(...boxes.map((b) => b.y)) - pad);
  const right = Math.min(view.w, Math.max(...boxes.map((b) => b.x + b.width)) + pad);
  const bottom = Math.min(view.h, Math.max(...boxes.map((b) => b.y + b.height)) + pad);
  return { x, y, width: right - x, height: bottom - y };
}

/** The picture a link preview shows (landing/share.png, 1200 x 630). */
async function shareImage(page, resize) {
  const uri = (file, type) => `data:${type};base64,${fs.readFileSync(file).toString('base64')}`;
  const shotDir = outDir ?? path.join(root, 'docs/screenshots');
  await resize(1200, 630);
  await page.goto('about:blank');
  await page.setContent(`<style>
      @font-face { font-family: J; font-weight: 200 800; src: url(${uri(path.join(root, 'src/assets/fonts/plus-jakarta-sans/PlusJakartaSans-latin.woff2'), 'font/woff2')}); }
      body { margin: 0; width: 1200px; height: 630px; overflow: hidden; position: relative; background: #f6f3ee; color: #171512; font-family: J; }
      header { position: absolute; left: 64px; top: 60px; display: flex; align-items: center; gap: 16px; font-size: 30px; font-weight: 700; }
      h1 { position: absolute; left: 64px; top: 150px; margin: 0; width: 440px; text-wrap: balance; font-size: 50px; line-height: 1.1; letter-spacing: -.028em; }
      p { position: absolute; left: 64px; bottom: 58px; margin: 0; font-size: 24px; color: #5f5a52; }
      .app { position: absolute; left: 540px; top: 72px; width: 1000px; border-radius: 12px; box-shadow: 0 0 0 1px rgba(60,40,10,.14), 0 24px 60px -20px rgba(60,40,10,.35); }
    </style>
    <header><img width="52" src="${uri(path.join(root, 'public/icon.svg'), 'image/svg+xml')}">Cadence</header>
    <h1>Notes, to-dos and a plan for the day, kept on your Mac.</h1>
    <p>Free and open source</p>
    <img class="app" src="${uri(path.join(shotDir, 'notes-light.webp'), 'image/webp')}">`);
  await page.evaluate(() => document.fonts.ready);
  await sleep(400);
  const file = path.join(outDir ?? path.join(root, 'landing'), 'share.png');
  await sharp(await page.screenshot()).resize(1200, 630).png({ palette: true, quality: 92 }).toFile(file);
  saved.push(`share.png ${Math.round(fs.statSync(file).size / 1024)} KB`);
}

async function takeAll(app, page) {
  const resize = (width, height) =>
    app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows().find((w) => w.getTitle() === 'Cadence').setContentSize(...s), [width, height]);

  // Notes: every list open, a file in the note.
  await resize(SIZE.width, SIZE.height);
  await goto(page, '#/notes');
  for (const name of ['Spring launch', 'Interviews', 'Studio', 'Home']) {
    await page.locator('.notes-page__group-head', { hasText: name }).first().click();
  }
  const pdf = path.join(temp, 'Floor plan.pdf');
  fs.writeFileSync(pdf, `%PDF-1.4\n${' '.repeat(214_000)}`);
  await page.locator('.ProseMirror p', { hasText: 'Sign-ups open on' }).click();
  await page.keyboard.press('End');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: /attach/i }).first().click()]);
  await chooser.setFiles(pdf);
  await page.getByText('Floor plan.pdf').first().waitFor();
  await sleep(1500);
  // Away and back, so the note is saved and the cursor is out of it.
  await goto(page, '#/todos');
  await goto(page, '#/notes');
  await page.getByText('Floor plan.pdf').first().waitFor();
  await shoot(page, 'notes');

  // The same note on the desktop.
  if (wanted('sticky')) {
    await page.getByRole('button', { name: 'Pin to desktop' }).click();
    let sticky;
    for (let i = 0; i < 40 && !sticky; i += 1) {
      await sleep(150);
      sticky = app.windows().find((w) => w !== page);
    }
    await app.evaluate(({ BrowserWindow }, hideBars) => {
      const w = BrowserWindow.getAllWindows().find((one) => one.getTitle() === 'Sticky note');
      w.setContentSize(280, 220);
      return hideBars ? w.webContents.insertCSS('*::-webkit-scrollbar { width: 0 !important; }') : null;
    }, !isMac);
    await sleep(600);
    await save(await sticky.screenshot({ animations: 'disabled' }), 'sticky');
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle() === 'Sticky note').close());
  }

  await resize(SIZE.width, 1040);
  await goto(page, '#/todos');
  await shoot(page, 'todos', () => around(page, [page.locator('.todos-section').first()]));

  await page.getByRole('button', { name: 'Toggle sidebar' }).click();
  await resize(1500, 1200);
  await goto(page, '#/planning');
  await shoot(page, 'planning', () => around(page, [page.locator('.planning-focus'), page.locator('.planning-dashboard')], 16));
  await resize(SIZE.width, 900);

  if (wanted('assistant')) {
    await settingsCard(page, /^Integrations/, /^Agent access/);
    await page.getByRole('button', { name: 'Connect an assistant' }).click();
    const dialog = page.getByRole('dialog').last();
    await dialog.getByRole('button', { name: /^Claude Code/ }).click();
    await dialog.getByLabel('Account password').fill(PASSWORD);
    await dialog.getByLabel('New PIN').fill(PIN);
    await dialog.getByLabel('Repeat PIN').fill(PIN);
    await dialog.getByRole('button', { name: 'Set PIN' }).click();
    await dialog.getByRole('checkbox', { name: 'Spring launch', exact: true }).first().check();
    await dialog.getByRole('checkbox', { name: 'Spring launch', exact: true }).last().check();
    for (const write of await dialog.getByRole('checkbox', { name: /in Spring launch$/ }).all()) await write.check();
    await shoot(page, 'assistant', () => around(page, [page.locator('.app-modal').last()]));
  }
  if (wanted('share')) await shareImage(page, resize);
}

if (!args.includes('--no-build')) execFileSync('npm', ['run', 'build:web'], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] });
let app;
try {
  let page;
  ({ app, page } = await launch());
  page.setDefaultTimeout(10_000);
  await app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0].setContentSize(s.width, s.height), SIZE);
  await signUp(page);
  await importDemo(app, page);
  await dressAsMac(page);
  try {
    await takeAll(app, page);
  } catch (err) {
    await page.screenshot({ path: path.join(os.tmpdir(), 'cadence-screenshots-failed.png') }).catch(() => undefined);
    throw err;
  }
  console.log(saved.join('\n'));
} finally {
  // The throwaway app may wait for its window to save: nothing here is worth waiting for.
  app?.process().kill('SIGKILL');
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
process.exit(0);
