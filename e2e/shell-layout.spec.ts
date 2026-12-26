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

/** The sidebar animates its width: wait until the narrow window is on the icon rail and nothing in it moves any more. */
async function settleOnRail(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const aside = document.querySelector('aside.app-sidebar') as HTMLElement;
        const moving = aside.getAnimations({ subtree: true }).some((a) => a instanceof CSSTransition && a.playState !== 'finished');
        return moving ? 'moving' : aside.getBoundingClientRect().width <= 80 ? 'rail' : 'wide';
      }),
    )
    .toBe('rail');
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

test('a browser gets no hidden-title-bar layout: no reserved space, no drag strip, no drag region', async ({ page }) => {
  await registerSmokeUser(page);
  await openApp(page, '/');

  await expect(page.locator('header.topbar')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.hasAttribute('data-window-chrome'))).toBe(false);
  await expect(page.locator('.window-drag-strip')).toHaveCount(0);
  const bar = await page.evaluate(() => {
    const el = (s: string) => document.querySelector(s) as HTMLElement;
    return {
      leftPadding: getComputedStyle(el('.topbar__left')).paddingLeft,
      firstX: Math.round(el('.topbar__left button').getBoundingClientRect().x),
      region: getComputedStyle(el('.topbar')).getPropertyValue('-webkit-app-region'),
    };
  });
  expect(bar.leftPadding).toBe('0px');
  // 12px bar padding, nothing else, exactly as before the hidden title bar. The first control is now back.
  expect(bar.firstX).toBe(12);
  expect(['', 'none']).toContain(bar.region);
});

test('with the hidden macOS title bar, the text selection toolbar over the top bar stays clickable (no-drag)', async ({ page }) => {
  await page.setViewportSize({ width: 880, height: 560 });
  await registerSmokeUser(page);
  await openApp(page, '/notes');
  await page.getByRole('button', { name: /new note or list/i }).click();
  await page.getByRole('menuitem', { name: /^new note$/i }).click();
  const editor = page.locator('.ProseMirror').first();
  await expect(editor).toBeVisible({ timeout: 10_000 });
  await editor.click();
  await page.keyboard.type('Selected line');
  // What <WindowChrome /> sets in Electron on macOS; a browser never gets it on its own.
  await page.evaluate(() => document.documentElement.setAttribute('data-window-chrome', 'inset'));
  await editor.locator('p').first().click({ clickCount: 3 });
  const bubble = page.locator('.rich-bubble-menu');
  await expect(bubble).toBeVisible();
  const regions = await page.evaluate(() => {
    const region = (el: Element | null) => (el ? getComputedStyle(el).getPropertyValue('-webkit-app-region') : null);
    return {
      bar: region(document.querySelector('.topbar')),
      tippyRoot: region(document.querySelector('.rich-bubble-menu')?.closest('[data-tippy-root]') ?? null),
    };
  });
  // The bar is a drag region, so anything drawn over it must cut its own no-drag hole.
  expect(regions.bar).toBe('drag');
  expect(regions.tippyRoot).toBe('no-drag');
});

// ── The "Toggle sidebar" button lives in the sidebar on desktop ──────────────

type Box = { x: number; y: number; width: number; height: number };
const boxOf = (page: Page, selector: string) =>
  page.evaluate((sel) => {
    const r = (document.querySelector(sel) as HTMLElement).getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  }, selector);
const sidebarToggle = (page: Page) => page.getByRole('complementary', { name: 'Main navigation' }).getByRole('button', { name: 'Toggle sidebar' });
const centre = (b: Box) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 1100, height: 760 },
]) {
  test(`the expanded sidebar has the toggle at the right end of the brand row at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await registerSmokeUser(page);
    await page.setViewportSize(viewport);
    await openApp(page, '/');
    await expect(page.getByRole('button', { name: 'Toggle sidebar' })).toHaveCount(1);
    await expect(page.locator('header.topbar').getByRole('button', { name: 'Toggle sidebar' })).toHaveCount(0);
    const btn = sidebarToggle(page);
    await expect(btn).toHaveAttribute('aria-expanded', 'true');
    const brand = await boxOf(page, 'aside.app-sidebar .app-sidebar__brand');
    const toggle = await boxOf(page, 'aside.app-sidebar .app-sidebar__toggle');
    const text = await boxOf(page, 'aside.app-sidebar .app-sidebar__brand-text');
    expect(toggle.width).toBe(32);
    expect(toggle.height).toBe(32);
    // Right end of the row, 12px in (the row's own padding), and centred on the row.
    expect(toggle.x + toggle.width).toBe(brand.x + brand.width - 12);
    expect(centre(toggle).y).toBeCloseTo(centre(brand).y, 0);
    // The brand text is not squeezed under the button and is not cut off.
    expect(text.x + text.width).toBeLessThanOrEqual(toggle.x);
    const clipped = await page.evaluate(() => {
      const t = document.querySelector('.app-sidebar__brand-text') as HTMLElement;
      return t.scrollWidth - t.clientWidth;
    });
    expect(clipped).toBeLessThanOrEqual(0);
    // Collapsing it turns the sidebar into the rail, and focus stays on the button.
    await btn.focus();
    await btn.click();
    await settleOnRail(page);
    await expect(btn).toHaveAttribute('aria-expanded', 'false');
    await expect(btn).toBeFocused();
    await page.keyboard.press('Enter');
    await expect.poll(() => page.evaluate(() => (document.querySelector('aside.app-sidebar') as HTMLElement).getBoundingClientRect().width)).toBe(236);
    await expect(btn).toBeFocused();
    await expect(btn).toHaveAttribute('aria-expanded', 'true');
  });
}

for (const viewport of [
  { width: 1280, height: 800, collapseByClick: true },
  { width: 960, height: 700, collapseByClick: false },
  { width: 880, height: 560, collapseByClick: false },
]) {
  for (const theme of ['light', 'dark'] as const) {
    test(`the rail has the toggle above the logo, centred, at ${viewport.width}x${viewport.height}, ${theme}`, async ({ page }) => {
      await registerSmokeUser(page);
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openApp(page, '/');
      await setTheme(page, theme);
      if (viewport.collapseByClick) await sidebarToggle(page).click();
      await settleOnRail(page);
      await expect(page.getByRole('button', { name: 'Toggle sidebar' })).toHaveCount(1);
      await expect(sidebarToggle(page)).toHaveAttribute('aria-expanded', 'false');
      const aside = await boxOf(page, 'aside.app-sidebar');
      const toggle = await boxOf(page, 'aside.app-sidebar .app-sidebar__toggle');
      const logo = await boxOf(page, 'aside.app-sidebar .app-sidebar__logo');
      expect(toggle.width).toBeGreaterThanOrEqual(32);
      expect(toggle.height).toBeGreaterThanOrEqual(32);
      expect(toggle.y + toggle.height, 'toggle is above the logo').toBeLessThanOrEqual(logo.y);
      expect(centre(toggle).x, 'centred in the rail').toBeCloseTo(aside.x + aside.width / 2, 0);
      expect(centre(logo).x, 'logo stays centred too').toBeCloseTo(aside.x + aside.width / 2, 0);
      // Nothing is clipped: the toggle is inside the panel and is the element hit at its centre.
      expect(toggle.x).toBeGreaterThanOrEqual(aside.x);
      expect(toggle.x + toggle.width).toBeLessThanOrEqual(aside.x + aside.width);
      expect(toggle.y).toBeGreaterThanOrEqual(aside.y);
      const hit = await page.evaluate(({ x, y }) => (document.elementFromPoint(x, y) as HTMLElement | null)?.closest('button')?.getAttribute('aria-label') ?? null, centre(toggle));
      expect(hit).toBe('Toggle sidebar');
      // With the default list (no open team) the rail never scrolls, at any of these heights.
      const overflow = await page.evaluate(() => {
        const n = document.querySelector('aside.app-sidebar nav') as HTMLElement;
        return n.scrollHeight - n.clientHeight;
      });
      expect(overflow).toBeLessThanOrEqual(0);
    });
  }
}

test('the top bar keeps its centred strip on the window and the breadcrumb gets the freed space', async ({ page }) => {
  await registerSmokeUser(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await openApp(page, '/');
  const m = await page.evaluate(() => {
    const r = (s: string) => (document.querySelector(s) as HTMLElement).getBoundingClientRect();
    const center = r('.topbar__center');
    return { centerX: center.x + center.width / 2, firstX: r('.topbar__left button').x, crumbX: r('.topbar__crumb').x };
  });
  expect(Math.abs(m.centerX - 640)).toBeLessThanOrEqual(1);
  expect(m.firstX).toBe(12);
  // Back (36) + forward (36) + two 10px gaps, then the breadcrumb: no menu button in front of them.
  expect(m.crumbX).toBeLessThan(110);
});

test('with the hidden macOS title bar, the sidebar toggle is clickable and the top bar still reserves room for the traffic lights', async ({ page }) => {
  await registerSmokeUser(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await openApp(page, '/');
  await page.evaluate(() => document.documentElement.setAttribute('data-window-chrome', 'inset'));
  const m = await page.evaluate(() => {
    const first = (document.querySelector('.topbar__left button') as HTMLElement).getBoundingClientRect();
    const center = (document.querySelector('.topbar__center') as HTMLElement).getBoundingClientRect();
    const t = document.querySelector('aside.app-sidebar .app-sidebar__toggle') as HTMLElement;
    return {
      firstX: first.x,
      centerX: center.x + center.width / 2,
      toggleRegion: getComputedStyle(t).getPropertyValue('-webkit-app-region'),
      asideRegion: getComputedStyle(document.querySelector('aside.app-sidebar') as HTMLElement).getPropertyValue('-webkit-app-region'),
    };
  });
  expect(m.firstX).toBeGreaterThanOrEqual(68);
  expect(Math.abs(m.centerX - 640)).toBeLessThanOrEqual(1);
  // The sidebar is not a drag region, so the button needs no special rule to be clickable.
  expect(['', 'none']).toContain(m.toggleRegion);
  expect(['', 'none']).toContain(m.asideRegion);
  await sidebarToggle(page).click();
  await settleOnRail(page);
  await expect(sidebarToggle(page)).toHaveAttribute('aria-expanded', 'false');
});

test('on a phone the toggle stays in the top bar, once, and the drawer opens and closes', async ({ page }) => {
  await registerSmokeUser(page);
  await page.setViewportSize({ width: 390, height: 800 });
  await openApp(page, '/');
  const all = page.getByRole('button', { name: 'Toggle sidebar' });
  await expect(all).toHaveCount(1);
  const btn = page.locator('header.topbar').getByRole('button', { name: 'Toggle sidebar' });
  await expect(btn).toHaveCount(1);
  expect(await boxOf(page, '.topbar__menu-btn')).toMatchObject({ x: 12, width: 36, height: 36 });
  await expect(btn).toHaveAttribute('aria-expanded', 'false');
  await btn.click();
  await expect(page.locator('.app-shell')).toHaveClass(/app-shell--drawer-open/);
  await expect(btn).toHaveAttribute('aria-expanded', 'true');
  await page.getByRole('button', { name: 'Close navigation' }).click({ position: { x: 360, y: 400 } });
  await expect(page.locator('.app-shell')).not.toHaveClass(/app-shell--drawer-open/);
  await expect(btn).toHaveAttribute('aria-expanded', 'false');
});

// ── The rail never scrolls with the nine daily rows ─────────────────────────

/** Nav overflow, and whether Teams (the last row) and the footer are fully inside their boxes. */
async function railFit(page: Page) {
  return page.evaluate(() => {
    const q = (s: string) => document.querySelector(s) as HTMLElement;
    const nav = q('aside.app-sidebar nav');
    const navBox = nav.getBoundingClientRect();
    const aside = q('aside.app-sidebar').getBoundingClientRect();
    const teams = (nav.querySelector('a[title="Teams"]') as HTMLElement).getBoundingClientRect();
    const foot = q('aside.app-sidebar .app-sidebar__foot').getBoundingClientRect();
    const logo = q('aside.app-sidebar .app-sidebar__logo').getBoundingClientRect();
    const first = nav.querySelector('a')!.getBoundingClientRect();
    return {
      overflow: nav.scrollHeight - nav.clientHeight,
      teamsInside: teams.top >= navBox.top && teams.bottom <= navBox.bottom,
      footInside: foot.top >= navBox.bottom && foot.bottom <= aside.bottom && aside.bottom <= window.innerHeight,
      logoToFirstRow: first.top - logo.bottom,
    };
  });
}

test('the forced rail at 960px wide never scrolls, from the minimum window height up', async ({ page }) => {
  test.setTimeout(120_000);
  await registerSmokeUser(page);
  await page.setViewportSize({ width: 960, height: 800 });
  await openApp(page, '/');
  await settleOnRail(page);
  // 601-740 is where the roomy rail used to scroll (the toggle row added 32px to an already full column).
  for (const height of [560, 600, 601, 640, 680, 700, 720, 722, 740, 741, 760]) {
    await page.setViewportSize({ width: 960, height });
    await expect.poll(() => railFit(page), { message: `960x${height}` }).toMatchObject({ overflow: 0, teamsInside: true, footInside: true });
    // The logo does not sit on the active Home pill.
    expect((await railFit(page)).logoToFirstRow, `960x${height} logo gap`).toBeGreaterThanOrEqual(4);
  }
});

test('the rail the user collapsed at 1280px wide never scrolls either', async ({ page }) => {
  test.setTimeout(120_000);
  await registerSmokeUser(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await openApp(page, '/');
  await sidebarToggle(page).click();
  await settleOnRail(page);
  for (const height of [560, 640, 700, 740, 760]) {
    await page.setViewportSize({ width: 1280, height });
    await expect.poll(() => railFit(page), { message: `1280x${height}` }).toMatchObject({ overflow: 0, teamsInside: true, footInside: true });
  }
});

test('focus stays on "Toggle sidebar" when a resize moves it between the sidebar and the phone top bar', async ({ page }) => {
  await registerSmokeUser(page);
  await page.setViewportSize({ width: 960, height: 800 });
  await openApp(page, '/');
  const any = page.getByRole('button', { name: 'Toggle sidebar' });
  await sidebarToggle(page).focus();
  await page.setViewportSize({ width: 700, height: 800 });
  await expect(page.locator('header.topbar').getByRole('button', { name: 'Toggle sidebar' })).toBeFocused();
  await expect(any).toHaveCount(1);
  await expect(any).toHaveAttribute('aria-expanded', 'false');
  await page.setViewportSize({ width: 701, height: 800 });
  await expect(sidebarToggle(page)).toBeFocused();
  await expect(any).toHaveCount(1);
});
