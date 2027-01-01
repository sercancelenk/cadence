import { test, expect, type Page } from '@playwright/test';
import { completeOnboarding, registerSmokeUser, route } from './helpers';

/** The smallest window Electron allows, where the pages are longest. */
const SMALL = { width: 880, height: 560 };

const PAGES = [
  '/', '/todos', '/agenda', '/planning', '/notes', '/labels', '/archive', '/analytics', '/analytics/activity', '/profile', '/guide', '/settings',
  '/teams', '/games', '/utilities/document', '/utilities/structured', '/utilities/tools/hash', '/utilities/tools/erd', '/utilities/tools/sketch',
];

/** What a long page has: text for screen readers only, far below the window's edge, and a menu drawn into <body>. */
async function makeLong(page: Page) {
  await page.evaluate(() => {
    const long = document.createElement('div');
    long.id = 'long-page';
    long.style.cssText = 'height: 4000px; flex: none;';
    long.innerHTML = '<div style="height: 3900px"></div><span class="sr-only">far below</span>';
    document.querySelector('main.main--scroll')!.append(long);
    const menu = document.createElement('div');
    menu.id = 'low-menu';
    menu.style.cssText = 'position: absolute; top: 3000px; left: 0; width: 10px; height: 10px;';
    document.body.append(menu);
  });
}

const windowState = (page: Page) =>
  page.evaluate(() => {
    const root = document.documentElement;
    return { scrolled: Math.max(root.scrollTop, document.body.scrollTop), top: document.querySelector('header.topbar')!.getBoundingClientRect().top };
  });

test('the window itself never scrolls, on any page, also past the end of a long one', async ({ page }) => {
  test.setTimeout(120_000);
  await registerSmokeUser(page);
  await page.setViewportSize(SMALL);
  for (const path of PAGES) {
    await page.goto(route(path));
    await completeOnboarding(page);
    await expect(page.locator('main.main--scroll > *').first()).toBeVisible();
    const before = await windowState(page);
    await makeLong(page);
    await page.evaluate(() => document.querySelector('main.main--scroll')!.scrollTo(0, 1e6));
    await page.mouse.move(SMALL.width - 60, SMALL.height / 2);
    // Past the end: what is left of the movement goes to whatever else can scroll.
    await page.mouse.wheel(0, 1500);
    await page.mouse.wheel(0, 1500);
    await page.waitForTimeout(150);
    expect(await windowState(page), path).toEqual({ scrolled: 0, top: before.top });
    // The next address is the same document.
    await page.evaluate(() => document.querySelectorAll('#long-page, #low-menu').forEach((e) => e.remove()));
  }
});

test('sign-up still scrolls in a low window', async ({ page }) => {
  await page.setViewportSize({ width: 880, height: 320 });
  await page.goto(route('/register'));
  const last = page.getByRole('button', { name: /create account/i });
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport();
});
