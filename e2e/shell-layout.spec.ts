import { test, expect, type Page } from '@playwright/test';
import { completeOnboarding, registerSmokeUser, route } from './helpers';

const SIDEBAR_ORDER = ['Home', 'Agenda', 'Planning', 'To-dos', 'Notes', 'Sketch', 'Document', 'JSON / YAML', 'Teams'];
const SHORTCUTS = ['Utilities', 'Analytics', 'Games', 'AI'];

const WIDTHS: readonly { width: number; height: number }[] = [
  { width: 1280, height: 800 },
  // The smallest window Electron allows (minWidth / minHeight in electron/main.cjs).
  { width: 880, height: 560 },
];

async function openApp(page: Page, path: string) {
  await page.goto(route(path));
  await completeOnboarding(page);
}

for (const viewport of WIDTHS) {
  test(`the top bar keeps every button on screen, with no horizontal overflow, at ${viewport.width}px`, async ({ page }) => {
    await registerSmokeUser(page);
    await page.setViewportSize(viewport);
    await openApp(page, '/utilities/tools/hash');

    const bar = page.locator('header.topbar');
    await expect(bar).toBeVisible();
    // No horizontal overflow: neither the bar nor the page scrolls sideways.
    const overflow = await page.evaluate(() => ({
      bar: (document.querySelector('header.topbar') as HTMLElement).scrollWidth - (document.querySelector('header.topbar') as HTMLElement).clientWidth,
      page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }));
    expect(overflow.bar).toBeLessThanOrEqual(0);
    expect(overflow.page).toBeLessThanOrEqual(0);

    const names = [...SHORTCUTS, 'Search across notes, teams, people, items and to-dos', 'Open quick add menu'];
    for (const name of names) {
      const box = await bar.getByRole(name === 'AI' || name.startsWith('Open') || name.startsWith('Search') ? 'button' : 'link', { name }).boundingBox();
      expect(box, name).not.toBeNull();
      expect(box!.x, `${name} starts inside the window`).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width, `${name} ends inside the window`).toBeLessThanOrEqual(viewport.width);
      expect(box!.width, `${name} keeps its size`).toBeGreaterThanOrEqual(34);
    }
  });
}

test('the sidebar is the nine daily links, in order, and the top bar opens the rest', async ({ page }) => {
  await registerSmokeUser(page);
  await openApp(page, '/');

  const sidebar = page.getByRole('complementary', { name: 'Main navigation' });
  const links = await sidebar.locator('nav a').allTextContents();
  // Count badges ride along in the link text, so compare the leading label.
  expect(links.slice(0, SIDEBAR_ORDER.length).map((t, i) => (t.startsWith(SIDEBAR_ORDER[i]!) ? SIDEBAR_ORDER[i] : t))).toEqual(SIDEBAR_ORDER);
  await expect(sidebar.getByRole('button', { name: /^(Workspace|AI|Insights|Utilities|People)$/ })).toHaveCount(0);

  const bar = page.locator('header.topbar');
  await bar.getByRole('link', { name: 'Utilities' }).click();
  await expect(page).toHaveURL(/#\/utilities\/tools$/);
  await bar.getByRole('link', { name: 'Analytics' }).click();
  await expect(page).toHaveURL(/#\/analytics$/);
  await expect(bar.getByRole('link', { name: 'Analytics' })).toHaveAttribute('aria-current', 'page');
  await bar.getByRole('link', { name: 'Games' }).click();
  await expect(page).toHaveURL(/#\/games$/);
  await expect(bar.getByRole('link', { name: 'Games' })).toHaveAttribute('aria-current', 'page');
});

test('the AI menu opens from the keyboard, offers Set up AI without a provider and closes on Escape', async ({ page }) => {
  await registerSmokeUser(page);
  await openApp(page, '/');
  const ai = page.locator('header.topbar').getByRole('button', { name: 'AI' });
  await ai.focus();
  await page.keyboard.press('Enter');
  const menu = page.getByRole('menu', { name: 'AI' });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem')).toHaveText(['Set up AI']);
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(ai).toBeFocused();
});

// ── Icon rail on a short window ──────────────────────────────────────────────

const RAIL_LABELS = SIDEBAR_ORDER;
const FOOT_LABELS = [/^(Account|Profile)/i, /^Switch to (light|dark) theme$/, /^Archive$/, /^Settings$/];

type RailBox = { name: string; x: number; y: number; width: number; height: number; topmost: boolean };

/** Boxes of the nine rail links and the footer controls, plus whether each one is the element hit at its centre. */
async function railBoxes(page: Page): Promise<RailBox[]> {
  return page.evaluate(() => {
    const aside = document.querySelector('aside.app-sidebar') as HTMLElement;
    const targets = [
      ...Array.from(aside.querySelectorAll<HTMLElement>('nav a')),
      ...Array.from(aside.querySelectorAll<HTMLElement>('.app-sidebar__foot button, .app-sidebar__foot a')),
    ];
    return targets.map((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return {
        name: el.getAttribute('aria-label') ?? el.getAttribute('title') ?? el.textContent ?? '',
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
        topmost: hit !== null && (hit === el || el.contains(hit)),
      };
    });
  });
}

async function setTheme(page: Page, theme: 'light' | 'dark') {
  const current = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
  if (current !== theme) await page.getByRole('button', { name: /^Switch to (light|dark) theme$/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
}

/** The sidebar animates its width: wait for the narrow window to settle on the icon rail. */
async function settleOnRail(page: Page) {
  await expect
    .poll(() => page.evaluate(() => (document.querySelector('aside.app-sidebar') as HTMLElement).getBoundingClientRect().width))
    .toBeLessThanOrEqual(80);
}

const RAIL_VIEWPORTS = [
  { width: 880, height: 528 },
  { width: 880, height: 560 },
] as const;

for (const viewport of RAIL_VIEWPORTS) {
  for (const theme of ['light', 'dark'] as const) {
    test(`the icon rail shows all nine links and every footer control on screen at ${viewport.width}x${viewport.height}, ${theme}`, async ({ page }) => {
      await registerSmokeUser(page);
      await page.setViewportSize(viewport);
      await openApp(page, '/');
      await setTheme(page, theme);
      await settleOnRail(page);

      const rail = page.getByRole('complementary', { name: 'Main navigation' });
      for (const label of RAIL_LABELS) await expect(rail.getByRole('link', { name: new RegExp(`^${label.replace('/', '\\/')}`) })).toBeVisible();
      for (const label of FOOT_LABELS) await expect(rail.locator('.app-sidebar__foot').getByRole(label.source.includes('Archive') || label.source.includes('Settings') ? 'link' : 'button', { name: label })).toBeVisible();

      const boxes = await railBoxes(page);
      // Nine links + account + theme + Archive + Settings.
      expect(boxes.length).toBeGreaterThanOrEqual(13);
      for (const b of boxes) {
        expect(b.x, `${b.name} left`).toBeGreaterThanOrEqual(0);
        expect(b.y, `${b.name} top`).toBeGreaterThanOrEqual(0);
        expect(b.x + b.width, `${b.name} right`).toBeLessThanOrEqual(viewport.width);
        expect(b.y + b.height, `${b.name} bottom`).toBeLessThanOrEqual(viewport.height);
        expect(b.topmost, `${b.name} is not covered`).toBe(true);
        expect(b.width, `${b.name} target width`).toBeGreaterThanOrEqual(32);
        expect(b.height, `${b.name} target height`).toBeGreaterThanOrEqual(32);
      }
      // The nav needs no scrolling at all with the default team list closed.
      const nav = await page.evaluate(() => {
        const n = document.querySelector('aside.app-sidebar nav') as HTMLElement;
        return n.scrollHeight - n.clientHeight;
      });
      expect(nav, 'the rail nav does not scroll').toBeLessThanOrEqual(0);
    });
  }
}

test('the icon rail with an open team keeps the nine links on screen and scrolls with a visible hint when its sub-rows overflow', async ({ page }) => {
  await registerSmokeUser(page);
  await page.setViewportSize({ width: 880, height: 560 });
  await openApp(page, '/');
  await page.getByRole('complementary', { name: 'Main navigation' }).getByRole('link', { name: /^Teams/ }).click();
  await page.getByRole('link', { name: /my first team/i }).first().click();
  const rail = page.getByRole('complementary', { name: 'Main navigation' });
  await expect(rail.getByRole('link', { name: 'Skip-level' })).toBeAttached();
  await settleOnRail(page);
  const nav = await page.evaluate(() => {
    const n = document.querySelector('aside.app-sidebar nav') as HTMLElement;
    const cs = getComputedStyle(n);
    return { overflow: n.scrollHeight - n.clientHeight, scrollbarWidth: cs.scrollbarWidth, image: cs.backgroundImage, attachment: cs.backgroundAttachment };
  });
  // The open team really does outgrow the nav at the minimum height, so the hint is asserted, not guarded.
  expect(nav.overflow, 'the open team overflows the rail nav').toBeGreaterThan(0);
  // The affordance shell.css adds: a thin scrollbar plus four edge gradients (two cover, two shadow).
  expect(nav.scrollbarWidth).toBe('thin');
  expect(nav.image.match(/linear-gradient/g) ?? []).toHaveLength(4);
  expect(nav.attachment).toBe('local, local, scroll, scroll');
  // The footer stays on screen whatever the nav does.
  for (const b of (await railBoxes(page)).filter((x) => /Account|Profile|theme|Archive|Settings/i.test(x.name))) {
    expect(b.y + b.height, `${b.name} bottom`).toBeLessThanOrEqual(560);
    expect(b.topmost, `${b.name} is not covered`).toBe(true);
  }
});

test('the sidebar at 1280x800 keeps its roomy rhythm', async ({ page }) => {
  await registerSmokeUser(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await openApp(page, '/');
  const m = await page.evaluate(() => {
    const link = document.querySelector('aside.app-sidebar nav a') as HTMLElement;
    const foot = document.querySelector('aside.app-sidebar .app-sidebar__foot-btn') as HTMLElement;
    const brand = document.querySelector('aside.app-sidebar .app-sidebar__brand') as HTMLElement;
    return { link: link.getBoundingClientRect().height, foot: foot.getBoundingClientRect().height, brand: brand.getBoundingClientRect().height, width: (document.querySelector('aside.app-sidebar') as HTMLElement).getBoundingClientRect().width };
  });
  expect(m).toEqual({ link: 40, foot: 28, brand: 48, width: 236 });
});

test('the expanded sidebar is unchanged by the short-height rules at 1280x560', async ({ page }) => {
  await registerSmokeUser(page);
  const measure = () =>
    page.evaluate(() => {
      const q = (sel: string) => document.querySelector(sel) as HTMLElement;
      const rect = (sel: string) => {
        const r = q(sel).getBoundingClientRect();
        return { w: r.width, h: r.height };
      };
      const links = getComputedStyle(q('aside.app-sidebar .app-sidebar__foot-links'));
      return {
        sidebarWidth: rect('aside.app-sidebar').w,
        link: rect('aside.app-sidebar nav a'),
        brand: rect('aside.app-sidebar .app-sidebar__brand'),
        foot: rect('aside.app-sidebar .app-sidebar__foot-btn'),
        footLinks: { display: links.display, direction: links.flexDirection, columns: links.gridTemplateColumns },
        sidebarPadding: getComputedStyle(q('aside.app-sidebar')).padding,
        brandMargin: getComputedStyle(q('aside.app-sidebar .app-sidebar__brand')).marginBottom,
        navScrollbar: getComputedStyle(q('aside.app-sidebar nav')).scrollbarWidth,
      };
    });
  await page.setViewportSize({ width: 1280, height: 800 });
  await openApp(page, '/');
  const tall = await measure();
  await page.setViewportSize({ width: 1280, height: 560 });
  await expect.poll(measure).toEqual(tall);
  expect(tall.sidebarWidth).toBe(236);
});
