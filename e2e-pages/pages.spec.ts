import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { completeOnboarding } from '../e2e/helpers';
import { startPagesServer, type PagesServer } from './pagesServer';

/**
 * Smoke test of the GitHub Pages deploy (`npm run build:pages` output) behind
 * a server that answers like GitHub Pages: deep links, reload, the site-root
 * 404 page, the service worker shell offline and the manifest shortcuts.
 * Set PAGES_DIST to test another build (e.g. an older commit's dist/).
 */

const DIST = resolve(process.env.PAGES_DIST ?? 'dist');
const SITE = '/cadence/';
const APP = `${SITE}app/`;
const PASSWORD = 'pages-smoke-password-8';

let server: PagesServer;

test.beforeAll(async () => {
  if (!existsSync(join(DIST, 'app', 'index.html'))) {
    throw new Error(`No Pages build in ${DIST}. Run \`npm run build:pages\` first.`);
  }
  server = await startPagesServer({ root: DIST, sitePath: SITE });
});

test.afterAll(async () => {
  await server?.close();
});

const url = (path: string) => `${server.origin}${path}`;
const appUrl = (route: string) => url(`${APP}${route.replace(/^\//, '')}`);

async function register(page: Page): Promise<string> {
  const email = `pages-${Date.now()}-${Math.floor(Math.random() * 1e6)}@cadence.test`;
  // Enter through the app root and in-app links, so the deep-link checks
  // below are the only thing each test measures (and older builds can run it).
  await page.goto(appUrl('/'));
  await page.getByRole('link', { name: 'Create one' }).click();
  await expect(page).toHaveURL(appUrl('/register'));
  await expect(page.getByRole('heading', { name: /create account/i })).toBeVisible({ timeout: 30_000 });
  await page.getByPlaceholder('e.g. Jane Doe').fill('Pages Smoke');
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').first().fill(PASSWORD);
  await page.locator('input[type="password"]').nth(1).fill(PASSWORD);
  await page.getByRole('button', { name: /create account/i }).click();
  await expect(page).not.toHaveURL(/\/register/, { timeout: 30_000 });
  // The tour opens from an effect after the first render; completeOnboarding
  // returns at once if it is not visible yet, so wait for it first.
  await page.locator('.welcome-tour__backdrop').waitFor({ timeout: 30_000 });
  await completeOnboarding(page);
  return email;
}

/** Wait until the service worker controls this page, so the next navigation goes through it. */
async function waitForServiceWorker(page: Page) {
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 15_000 });
}

async function expectTodos(page: Page) {
  await expect(page).toHaveURL(appUrl('/todos'));
  await expect(page.locator('.todos-route__head')).toBeVisible({ timeout: 30_000 });
}

async function expectAgenda(page: Page) {
  await expect(page).toHaveURL(appUrl('/agenda'));
  await expect(page.getByRole('heading', { name: 'Agenda', level: 1 })).toBeVisible({ timeout: 30_000 });
}

test('first visit to a deep link while signed out lands on login, then on the route after sign-in', async ({
  page,
}) => {
  const first = await page.goto(appUrl('/todos'));
  // The static host has no file there: the site-root 404.html answered.
  expect(first?.status()).toBe(404);
  await expect(page).toHaveURL(appUrl('/login'));
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible({ timeout: 30_000 });
  expect(await page.evaluate(() => sessionStorage.getItem('cadence.pages.deepLink.v1'))).toBeNull();

  const email = await register(page);
  // Sign out without UI: drop the browser session, keep the account.
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) {
      if (key.endsWith('-browser-session')) localStorage.removeItem(key);
    }
  });
  await page.goto(appUrl('/todos'));
  await expect(page).toHaveURL(appUrl('/login'));
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').first().fill(PASSWORD);
  await page.getByRole('button', { name: /^sign in$/i }).click();
  await expectTodos(page);
});

test('reload on a deep route stays on it, before and after the service worker takes over', async ({ page }) => {
  await register(page);
  await page.goto(appUrl('/agenda'));
  await expectAgenda(page);
  await page.reload();
  await expectAgenda(page);

  await waitForServiceWorker(page);
  await page.goto(appUrl('/todos?focus=none'));
  await expect(page).toHaveURL(appUrl('/todos?focus=none'));
  await page.reload();
  await expect(page).toHaveURL(appUrl('/todos?focus=none'));
  await expect(page.locator('.todos-route__head')).toBeVisible({ timeout: 30_000 });
});

test('an unknown in-app path shows the not-found screen inside the shell', async ({ page }) => {
  await register(page);
  for (const path of ['/sketch', '/json-yaml', '/document']) {
    await page.goto(appUrl(path));
    await expect(page).toHaveURL(appUrl(path));
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('.app-sidebar').first()).toBeAttached();
  }
  // Home must be the slashed app root: '/cadence/app' is outside the SW scope.
  await expect(page.getByRole('link', { name: 'Go to Home' })).toHaveAttribute('href', APP);
  await page.getByRole('link', { name: 'Go to Home' }).click();
  await expect(page).toHaveURL(appUrl('/'));

  await page.goto(appUrl('/utilities'));
  await expect(page).toHaveURL(appUrl('/utilities/tools'));
});

test('an unknown path outside the app shows the site 404 page', async ({ page }) => {
  const res = await page.goto(url(`${SITE}no-such-page?x=1`));
  expect(res?.status()).toBe(404);
  await expect(page).toHaveURL(url(`${SITE}no-such-page?x=1`));
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Cadence home page' })).toHaveAttribute('href', SITE);
  await expect(page.getByRole('link', { name: 'Open Cadence' })).toHaveAttribute('href', APP);
  expect(await page.evaluate(() => sessionStorage.getItem('cadence.pages.deepLink.v1'))).toBeNull();
});

test("the What's new page lists the versions and leads back", async ({ page }) => {
  await page.goto(url(SITE));
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'What’s new' }).click();
  await expect(page).toHaveURL(url(`${SITE}whats-new/`));
  await expect(page.getByRole('heading', { level: 1, name: 'What’s new' })).toBeVisible();
  await expect(page.locator('article.release').first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Cadence', exact: true })).toHaveAttribute('href', '../');
  expect(await page.content()).not.toContain('cadence:releases');
});

test('offline after visiting an unknown URL, the start URL and a deep route still open the app', async ({
  page,
}) => {
  await register(page);
  await waitForServiceWorker(page);
  // Route chunks are cached on first use only (no precache), so open the
  // pages once online, in-app; the offline check is about the shell.
  const nav = page.getByRole('complementary', { name: 'Main navigation' });
  await nav.getByRole('link', { name: 'Agenda', exact: true }).click();
  await expectAgenda(page);
  await nav.getByRole('link', { name: 'To-dos', exact: true }).click();
  await expectTodos(page);
  // Last online navigations: unknown URLs, which used to poison the cached shell.
  await page.goto(appUrl('/todos'));
  await page.goto(appUrl('/no-such-page'));

  server.setOffline(true);
  try {
    await page.goto(appUrl('/?source=pwa'));
    await expectTodos(page);
    await page.goto(appUrl('/agenda'));
    await expectAgenda(page);
    await page.goto(appUrl('/no-such-page'));
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible({ timeout: 30_000 });
    // Reload Home through its own link target.
    await page.goto(appUrl('/'));
    await page.reload();
    await expect(page).toHaveURL(appUrl('/'));
    await expect(page.locator('.app-sidebar').first()).toBeAttached({ timeout: 30_000 });
  } finally {
    server.setOffline(false);
  }
});

test('manifest shortcuts open their pages', async ({ page }) => {
  await register(page);
  const manifestUrl = appUrl('/manifest.webmanifest');
  const manifest = (await (await page.request.get(manifestUrl)).json()) as {
    shortcuts: { name: string; url: string }[];
  };
  const expected: Record<string, (p: Page) => Promise<void>> = { 'To-dos': expectTodos, Agenda: expectAgenda };
  expect(manifest.shortcuts.map((s) => s.name).sort()).toEqual(Object.keys(expected).sort());
  for (const shortcut of manifest.shortcuts) {
    await page.goto(new URL(shortcut.url, manifestUrl).href);
    await expected[shortcut.name](page);
  }
});

/* ------------------------------------------------------------------ */
/* T008: CSP, self-hosted fonts, route precache, reminder click target */
/* ------------------------------------------------------------------ */

type Watch = { violations: () => Promise<string[]>; foreign: string[]; cspConsole: string[] };

/** Records CSP violations (event + console) and every request that leaves the test origin. */
async function watchPolicy(page: Page): Promise<Watch> {
  await page.addInitScript(() => {
    const w = window as unknown as { __csp: string[] };
    w.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      w.__csp.push(`${e.effectiveDirective} ${e.blockedURI} ${e.sourceFile}:${e.lineNumber}`);
    });
  });
  const foreign: string[] = [];
  const cspConsole: string[] = [];
  page.context().on('request', (req) => {
    const u = req.url();
    if (u.startsWith('data:') || u.startsWith('blob:')) return;
    if (new URL(u).origin !== server.origin) foreign.push(u);
  });
  page.on('console', (msg) => {
    if (/content security policy/i.test(msg.text())) cspConsole.push(msg.text());
  });
  return {
    foreign,
    cspConsole,
    violations: () => page.evaluate(() => (window as unknown as { __csp?: string[] }).__csp ?? []),
  };
}

async function expectClean(page: Page, watch: Watch, where: string) {
  expect(await watch.violations(), `CSP violations on ${where}`).toEqual([]);
  expect(watch.cspConsole, `CSP console messages on ${where}`).toEqual([]);
  expect(watch.foreign, `requests to other origins on ${where}`).toEqual([]);
}

test('the web build ships a CSP and the app runs under it with no third-party requests', async ({ page }) => {
  const watch = await watchPolicy(page);
  const html = await (await page.request.get(appUrl('/'))).text();
  expect(html).toMatch(/<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'sha256-/);
  expect(html).not.toContain('fonts.googleapis.com');

  await register(page);
  await expectClean(page, watch, 'sign-up');
  // The UI font is the self-hosted one.
  expect(await page.evaluate(() => document.fonts.check('16px "Plus Jakarta Sans"'))).toBe(true);
  expect(
    await page.evaluate(() =>
      [...document.fonts].some((f) => f.family.replace(/"/g, '') === 'Plus Jakarta Sans' && f.status === 'loaded'),
    ),
  ).toBe(true);

  // A note with formatting and a Mermaid block.
  await page.goto(appUrl('/notes'));
  await page.getByRole('button', { name: 'New note or list' }).click();
  await page.getByRole('menuitem', { name: 'New note' }).click();
  const editor = page.locator('.ProseMirror[contenteditable="true"]').first();
  await editor.waitFor({ timeout: 30_000 });
  await editor.click();
  await page.keyboard.type('# CSP heading');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Some **bold** and *italic* text');
  await page.keyboard.press('Enter');
  await page.keyboard.type('```mermaid ');
  const mermaidBlock = page.locator('.rich-editor-codeblock--mermaid').first();
  await expect(mermaidBlock).toBeVisible({ timeout: 30_000 });
  await mermaidBlock.getByRole('button', { name: 'Source' }).click();
  await mermaidBlock.locator('code').click();
  await page.keyboard.type('graph TD; A-->B');
  await mermaidBlock.getByRole('button', { name: 'Preview' }).click();
  await expect(page.locator('.rich-editor-codeblock__mermaid-svg svg').first()).toBeVisible({ timeout: 30_000 });
  await expect(editor.locator('strong')).toHaveText('bold');
  await expectClean(page, watch, 'note editor with Mermaid');

  // Sketch: type text; it must render in the bundled hand-drawn font.
  await page.goto(appUrl('/utilities/tools/sketch'));
  const canvas = page.locator('.excalidraw canvas.interactive').first();
  await canvas.waitFor({ timeout: 30_000 });
  await page.locator('[data-testid="toolbar-text"]').check({ force: true });
  const box = await canvas.boundingBox();
  if (!box) throw new Error('Sketch canvas has no box');
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.keyboard.type('Hand drawn');
  await page.keyboard.press('Escape');
  await expect(page.locator('.excalidraw')).toBeVisible();
  await page.waitForFunction(
    () => [...document.fonts].some((f) => f.family.replace(/"/g, '') === 'Excalifont' && f.status === 'loaded'),
    null,
    { timeout: 30_000 },
  );
  expect(await page.evaluate(() => document.fonts.check('20px Excalifont', 'Hand drawn'))).toBe(true);
  expect(
    await page.evaluate(() =>
      [...document.fonts].filter((f) => f.family.replace(/"/g, '') === 'Excalifont' && f.status === 'error').length,
    ),
  ).toBe(0);
  await expectClean(page, watch, 'Sketch');

  // Analytics and Games.
  await page.goto(appUrl('/analytics'));
  await expect(page.locator('main h1, main h2').first()).toBeVisible({ timeout: 30_000 });
  await page.goto(appUrl('/games'));
  await expect(page.locator('main h1, main h2').first()).toBeVisible({ timeout: 30_000 });
  await expectClean(page, watch, 'Analytics and Games');

  // The sandboxed AI HTML preview frame (srcdoc) is allowed by the policy.
  await page.evaluate(() => {
    const f = document.createElement('iframe');
    f.setAttribute('sandbox', '');
    f.srcdoc = '<!doctype html><p>preview</p>';
    document.body.appendChild(f);
  });
  await page.waitForTimeout(300);
  await expectClean(page, watch, 'srcdoc preview frame');
});

test('after one online visit, a page never opened before still opens offline', async ({ page }) => {
  await register(page);
  await waitForServiceWorker(page);
  // The worker caches every route chunk listed in asset-manifest.json in the
  // background; it stores the manifest itself once all of them are cached.
  // expect.poll + evaluate: evaluate awaits the async check (waitForFunction would
  // take the returned promise itself as truthy).
  const manifestUrl = appUrl('/asset-manifest.json');
  await expect
    .poll(
      () =>
        page.evaluate(async (u) => {
          for (const key of await caches.keys()) if (await (await caches.open(key)).match(u)) return true;
          return false;
        }, manifestUrl),
      { timeout: 60_000, intervals: [500] },
    )
    .toBe(true);

  server.setOffline(true);
  try {
    await page.goto(appUrl('/analytics'));
    await expect(page).toHaveURL(new RegExp(`${APP}analytics`));
    await expect(page.locator('main h1, main h2').first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/failed to fetch dynamically imported module/i)).toHaveCount(0);
    await page.goto(appUrl('/games'));
    await expect(page.locator('main h1, main h2').first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/failed to fetch dynamically imported module/i)).toHaveCount(0);
  } finally {
    server.setOffline(false);
  }
});

test('a reminder notification click opens a URL inside the app scope', async ({ page }) => {
  await page.goto(appUrl('/'));
  await waitForServiceWorker(page);
  const sw = page.context().serviceWorkers().find((w) => w.url().endsWith(`${APP}sw.js`));
  if (!sw) throw new Error('service worker not found');
  const targets = await sw.evaluate(() => {
    const resolve = (self as unknown as { notificationTargetUrl: (p: unknown) => string }).notificationTargetUrl;
    return [
      resolve('/todos?focus=abc'),
      resolve('todos?focus=abc'),
      resolve(null),
      resolve('https://elsewhere.test/x'),
    ];
  });
  expect(targets).toEqual([appUrl('/todos?focus=abc'), appUrl('/todos?focus=abc'), appUrl('/'), appUrl('/')]);
});

/** Turns a copy of the Pages build into "the next deploy": every JS/CSS file gets a new name. */
function makeNextDeploy(siteRoot: string): { renamed: Map<string, string> } {
  const appDir = join(siteRoot, 'app');
  const assetsDir = join(appDir, 'assets');
  const renamed = new Map<string, string>();
  for (const name of readdirSync(assetsDir)) {
    const m = /^(.*)\.(js|css)$/.exec(name);
    if (m) renamed.set(name, `${m[1]}-next.${m[2]}`);
  }
  const rewrite = (text: string) => {
    let out = text;
    for (const [from, to] of renamed) out = out.split(from).join(to);
    return out;
  };
  for (const [from, to] of renamed) {
    const file = join(assetsDir, from);
    writeFileSync(file, rewrite(readFileSync(file, 'utf8')));
    renameSync(file, join(assetsDir, to));
  }
  for (const file of [join(appDir, 'index.html'), join(appDir, 'asset-manifest.json')]) {
    writeFileSync(file, rewrite(readFileSync(file, 'utf8')));
  }
  return { renamed };
}

test('a new deploy picked up by a worker restart in an old tab never leaves a blank page offline', async ({ page }) => {
  // Own server on a private copy of the build, so this test can swap it for "the next deploy".
  const siteRoot = mkdtempSync(join(tmpdir(), 'cadence-pages-'));
  cpSync(DIST, siteRoot, { recursive: true });
  const own = await startPagesServer({ root: siteRoot, sitePath: SITE });
  const ownApp = (route: string) => `${own.origin}${APP}${route.replace(/^\//, '')}`;
  const manifestCached = (expected: string) =>
    expect
      .poll(
        () =>
          page.evaluate(
            async ({ manifestUrl, text }) => {
              for (const key of await caches.keys()) {
                const hit = await (await caches.open(key)).match(manifestUrl);
                if (hit && (await hit.text()) === text) return true;
              }
              return false;
            },
            { manifestUrl: ownApp('/asset-manifest.json'), text: expected },
          ),
        { timeout: 60_000, intervals: [500] },
      )
      .toBe(true);
  try {
    // Build A, fully cached, tab stays open.
    const email = `pages-${Date.now()}@cadence.test`;
    await page.goto(ownApp('/'));
    await page.getByRole('link', { name: 'Create one' }).click();
    await page.getByPlaceholder('e.g. Jane Doe').fill('Pages Smoke');
    await page.locator('input[type="email"]').fill(email);
    await page.locator('input[type="password"]').first().fill(PASSWORD);
    await page.locator('input[type="password"]').nth(1).fill(PASSWORD);
    await page.getByRole('button', { name: /create account/i }).click();
    await page.locator('.welcome-tour__backdrop').waitFor({ timeout: 30_000 });
    await completeOnboarding(page);
    await waitForServiceWorker(page);
    await manifestCached(readFileSync(join(siteRoot, 'app', 'asset-manifest.json'), 'utf8'));

    // Deploy B goes live; the idle worker restarts on a non-navigation fetch from the old tab.
    const { renamed } = makeNextDeploy(siteRoot);
    const manifestB = readFileSync(join(siteRoot, 'app', 'asset-manifest.json'), 'utf8');
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('ServiceWorker.enable');
    await cdp.send('ServiceWorker.stopAllWorkers');
    await page.evaluate((u) => fetch(u).then(() => undefined), ownApp('/manifest.webmanifest'));
    await manifestCached(manifestB);
    // Build A's chunks are gone from the cache, so the shell must be B's now.
    const oldEntry = [...renamed.keys()].find((n) => /^index-.*\.js$/.test(n));
    expect(oldEntry).toBeTruthy();
    expect(
      await page.evaluate(async (u) => {
        for (const key of await caches.keys()) if (await (await caches.open(key)).match(u)) return true;
        return false;
      }, ownApp(`/assets/${oldEntry}`)),
    ).toBe(false);

    own.setOffline(true);
    await page.goto(ownApp('/'));
    await expect(page.locator('.app-sidebar').first()).toBeAttached({ timeout: 30_000 });
  } finally {
    own.setOffline(false);
    await own.close();
    rmSync(siteRoot, { recursive: true, force: true });
  }
});
