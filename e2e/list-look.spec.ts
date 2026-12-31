import { test, expect, type Locator, type Page } from '@playwright/test';
import { completeOnboarding, registerSmokeUser, route } from './helpers';

/** How Notes and To-dos rows line up, and that every control uses the app's font: measured in a real browser. */

const at = (days: number, hours = 9) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(hours, 30, 0, 0);
  return d.toISOString();
};
const LONG = 'Yükseltme testini eski sürümle çalıştır, sonuçları kaydet ve ekiple paylaşmadan önce iki kez kontrol et ki kimse veri kaybetmesin, sonra sürüm notlarını iki dilde yaz';

function sample() {
  const created = at(-30);
  const note = (id: string, title: string, groupId?: string) => ({
    id, title, body: `${title}: örnek içerik`, bodyFormat: 'markdown', createdAt: created, updatedAt: created, ...(groupId ? { groupId } : {}),
  });
  const list = (id: string, name: string, sortOrder: number, parentId?: string) => ({ id, name, sortOrder, createdAt: created, ...(parentId ? { parentId } : {}) });
  const task = (id: string, title: string, sortOrder: number, over: object) => ({
    id, groupId: 'tl1', title, status: 'todo', done: false, sortOrder, createdAt: created, updatedAt: created, ...over,
  });
  return {
    noteGroups: [list('ng1', 'İş', 0), list('ng2', 'Sürüm notları', 0, 'ng1'), list('ng3', 'Kişisel', 1)],
    notes: [note('n-sub', 'Aralık sürümü', 'ng2'), note('n-a', 'Ocak sürümü planı', 'ng1'), note('n-b', LONG, 'ng1'), note('n-root', 'Alışveriş')],
    todoGroups: [{ ...list('tl1', 'İş', 0), priority: 'high' }, list('tl2', 'Kişisel', 1)],
    todoItems: [
      task('t1', 'Beta geri bildirimlerini topla', 0, { priority: 'urgent', status: 'in_progress', dueAt: at(-1, 8) }),
      task('t2', 'Sürüm notlarını yaz', 1, { priority: 'high', dueAt: at(1) }),
      task('t3', LONG, 2, { priority: 'normal', dueAt: at(20) }),
      task('t4', 'Yedekleme ekranını gözden geçir', 3, {}),
    ],
  };
}

/** Signs up, then opens the app again on a workspace that already holds the sample. */
async function openWithSample(page: Page, theme: 'dark' | 'light', path: string) {
  await registerSmokeUser(page);
  // Any saved change will do: the workspace has to be in storage before it is filled.
  await page.goto(route('/todos'));
  await completeOnboarding(page);
  await page.waitForFunction(() => Object.keys(localStorage).some((k) => /-data-/.test(k) && localStorage.getItem(k)?.includes('"todoItems"')));
  await page.waitForTimeout(800);
  // Runs before the app's own code on the next load, once.
  await page.addInitScript(
    ({ data, mode }) => {
      if (sessionStorage.getItem('list-look-seeded')) return;
      sessionStorage.setItem('list-look-seeded', '1');
      const key = Object.keys(localStorage).find((k) => /-data-/.test(k) && localStorage.getItem(k)?.includes('"todoItems"'))!;
      localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)!), ...data }));
      const user = key.split('-data-')[1]!;
      localStorage.setItem(`${key.split('-data-')[0]}-notes-group-expand-${user}`, JSON.stringify(['ng1', 'ng2']));
      const look = Object.keys(localStorage).find((k) => k.endsWith('.appearance.v1')) ?? `${key.split('-data-')[0]}.appearance.v1`;
      const before = JSON.parse(localStorage.getItem(look) ?? '{}') as object;
      localStorage.setItem(look, JSON.stringify({ ...before, theme: mode }));
    },
    { data: sample(), mode: theme },
  );
  await page.goto(route(path));
  await page.reload();
  await completeOnboarding(page);
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
}

const box = async (l: Locator) => {
  const b = await l.boundingBox();
  if (!b) throw new Error('not on screen');
  return b;
};
const near = (a: number, b: number, what: string) => expect(Math.abs(a - b), `${what}: ${a} and ${b}`).toBeLessThanOrEqual(0.75);

for (const theme of ['dark', 'light'] as const) {
  test(`notes (${theme}): the fill of a note starts at the icon of the list that holds it, the grip before it`, async ({ page }) => {
    await openWithSample(page, theme, '/notes');
    const icon = (name: string) =>
      page.locator('.notes-page__group-head', { has: page.locator('.notes-page__group-name', { hasText: name }) }).locator('.notes-list-tile');
    const row = (id: string) => page.locator(`[data-note-id="${id}"]`);

    for (const [id, list] of [['n-a', 'İş'], ['n-b', 'İş'], ['n-sub', 'Sürüm notları']] as const) {
      await row(id).click();
      await expect(row(id)).toHaveClass(/list-item--active/);
      near((await box(row(id))).x, (await box(icon(list))).x, `selected ${id}`);
      const other = id === 'n-a' ? 'n-b' : 'n-a';
      await row(other).hover();
      near((await box(row(other))).x, (await box(icon('İş'))).x, `hovered ${other}`);
      const grip = await box(page.locator('li', { has: row(other) }).last().locator('.notes-page__drag-handle'));
      expect(grip.x + grip.width).toBeLessThanOrEqual((await box(row(other))).x + 0.75);
      expect(grip.x).toBeGreaterThanOrEqual((await box(page.locator('.notes-page__list'))).x);
    }
    // A list row is about as tall as a note row.
    const heights = [(await box(page.locator('.notes-page__group-head').first())).height, (await box(row('n-a'))).height];
    expect(Math.abs(heights[0]! - heights[1]!)).toBeLessThanOrEqual(8);
    await row('n-a').click();
    await row('n-b').hover();
  });

  test(`to-dos (${theme}): one line of circles and titles, dates at the right end, actions that move nothing`, async ({ page }) => {
    await openWithSample(page, theme, '/todos');
    const row = (id: string) => page.locator(`[data-todo-id="${id}"]`);
    const date = (id: string) => row(id).locator('.todos-row__date-trigger');
    const icon = await box(page.locator('.todos-section').first().locator('.notes-list-tile'));
    const name = page.locator('.todos-section__title').first();
    const nameLeft = (await box(name)).x + (await name.evaluate((el) => parseFloat(getComputedStyle(el).paddingLeft)));

    for (const view of ['Compact', 'Comfortable']) {
      const rights: number[] = [];
      for (const id of ['t1', 't2', 't3', 't4']) {
        near((await box(row(id))).x, icon.x, `fill of ${id}`);
        const ring = await box(row(id).locator('.todos-row__ring'));
        near(ring.x + ring.width / 2, icon.x + icon.width / 2, `circle of ${id} under the middle of the list icon`);
        near((await box(row(id).locator('.todos-row__title'))).x, nameLeft, `title of ${id} under the name of the list`);
        await page.mouse.move(0, 0);
        const [d, title, r] = [await box(date(id)), await box(row(id).locator('.todos-row__title')), await box(row(id))];
        rights.push(d.x + d.width);
        expect(r.x + r.width - (d.x + d.width), `${id} date at the right end`).toBeLessThanOrEqual(12);
        expect(d.x, `${id} date after the title`).toBeGreaterThanOrEqual(title.x + title.width);
        expect(Math.abs(d.y + d.height / 2 - (title.y + 11)), `${id} date level with the first line`).toBeLessThanOrEqual(4);

        await row(id).hover();
        const [hovered, tools] = [await box(date(id)), await box(row(id).locator('.todos-row__toolbar'))];
        expect(hovered).toEqual(d);
        expect((await box(row(id))).height, `${id} keeps its height`).toBe(r.height);
        // Between the title and the date, on the title's first line, over neither.
        expect(tools.x, `${id} actions after the title`).toBeGreaterThanOrEqual(title.x + title.width);
        expect(tools.x + tools.width, `${id} actions before the date`).toBeLessThanOrEqual(d.x);
        near(tools.y + tools.height / 2, title.y + 10, `${id} actions on the first line`);
      }
      expect(Math.max(...rights) - Math.min(...rights)).toBeLessThanOrEqual(0.75);
      await page.getByRole('button', { name: view, exact: true }).click();
    }

    await date('t2').click();
    const popover = await box(page.getByRole('dialog').first());
    expect(popover.x).toBeGreaterThanOrEqual(0);
    expect(popover.x + popover.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    await page.keyboard.press('Escape');
    await row('t2').hover();
  });
}

test('to-dos: on a narrow screen the date opens the line under the title', async ({ page }) => {
  await openWithSample(page, 'light', '/todos');
  for (const width of [520, 390]) {
    await page.setViewportSize({ width, height: 800 });
    // The menu slides away and the new layout settles.
    await page.waitForTimeout(600);
    for (const id of ['t1', 't2', 't3']) {
      const row = page.locator(`[data-todo-id="${id}"]`);
      const [d, title] = [await box(row.locator('.todos-row__date-trigger')), await box(row.locator('.todos-row__title'))];
      expect(d.y).toBeGreaterThanOrEqual(title.y + title.height - 1);
      // What is drawn starts where the title starts: the icon, or the tint of a date that has passed (t1).
      const start = id === 't1' ? d : await box(row.locator('.todos-row__date-trigger svg').first());
      near(start.x, title.x, `${id} at ${width}`);
      const ring = await box(row.locator('.todos-row__ring'));
      near(ring.width, ring.height, `${id} round ring at ${width}`);
    }
    await page.locator('[data-todo-id="t2"] .todos-row__date-trigger').click();
    const popover = await box(page.getByRole('dialog').first());
    expect(popover.x).toBeGreaterThanOrEqual(0);
    expect(popover.x + popover.width).toBeLessThanOrEqual(width);
    await page.keyboard.press('Escape');
    // ⋯ holds what the narrow row leaves out, and stands inside the window.
    await page.locator('[data-todo-id="t4"]').hover();
    await page.locator('[data-todo-id="t4"]').getByRole('button', { name: /^More actions/ }).click();
    const menu = await box(page.getByRole('menu'));
    expect(menu.x).toBeGreaterThanOrEqual(0);
    expect(menu.x + menu.width).toBeLessThanOrEqual(width);
    await expect(page.getByRole('group', { name: 'Date' })).toBeVisible();
    await page.keyboard.press('Escape');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  }
});

test('to-dos: the calendar of a row is whole in every window, its last row included', async ({ page }) => {
  await openWithSample(page, 'light', '/todos');
  for (const [width, height] of [[1280, 900], [900, 700], [880, 528], [600, 760], [390, 844], [390, 560]] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(600);
    for (const id of ['t1', 't3']) {
      const where = `${id} at ${width}x${height}`;
      await page.locator(`[data-todo-id="${id}"] .todos-row__date-trigger`).click();
      const popover = page.getByRole('dialog', { name: 'Schedule' });
      // The tallest it gets: with the repeat row.
      if (await popover.getByRole('button', { name: 'Set reminder' }).count()) await popover.getByRole('button', { name: 'Set reminder' }).click();
      await expect(popover.getByText('Repeat', { exact: true })).toBeVisible();
      const seen = await popover.evaluate((el) => {
        const [pop, done] = [el, el.querySelector('.sched-pop__footer .btn')!].map((n) => n.getBoundingClientRect());
        const at = document.elementFromPoint(done!.left + done!.width / 2, done!.bottom - 2);
        const pane = document.querySelector('.main')!.getBoundingClientRect();
        return {
          top: pop!.top - pane.top,
          below: window.innerHeight - pop!.bottom,
          left: pop!.left - pane.left,
          right: pane.right - pop!.right,
          doneInside: pop!.bottom - done!.bottom,
          doneOnTop: !!at?.closest('.sched-pop__footer .btn'),
          hidden: el.scrollHeight - el.clientHeight,
          sideways: el.scrollWidth - el.clientWidth,
        };
      });
      expect(seen.top, where).toBeGreaterThanOrEqual(0);
      expect(seen.below, where).toBeGreaterThanOrEqual(0);
      expect(Math.min(seen.left, seen.right), where).toBeGreaterThanOrEqual(0);
      expect(seen.doneInside, where).toBeGreaterThan(4);
      expect(seen.doneOnTop, where).toBe(true);
      expect(seen.sideways, where).toBeLessThanOrEqual(0);
      // Nothing to scroll where the window has the room.
      if (height >= 700) expect(seen.hidden, `${where} ${JSON.stringify(seen)}`).toBeLessThanOrEqual(1);
      await popover.getByRole('button', { name: 'Done' }).click();
      await expect(popover).toHaveCount(0);
    }
  }
});

test('every button and field uses the app font, and none cuts off its text', async ({ page }) => {
  await openWithSample(page, 'light', '/');
  const screens = [
    '/', '/agenda', '/planning', '/todos', '/notes', '/utilities/document', '/utilities/structured', '/utilities/tools/encode',
    '/utilities/tools/text', '/utilities/tools/time', '/utilities/tools/codegen', '/utilities/tools/erd', '/analytics',
    '/analytics/activity', '/profile', '/guide', '/archive', '/settings', '/teams', '/games',
  ];
  const problems: string[] = [];
  for (const viewport of [{ width: 1280, height: 800 }, { width: 880, height: 700 }]) {
    await page.setViewportSize(viewport);
    for (const path of screens) {
      await page.goto(route(path));
      await page.waitForTimeout(500);
      problems.push(
        ...(await page.evaluate((where) => {
          const out: string[] = [];
          for (const el of document.querySelectorAll<HTMLElement>('button, select, input, textarea')) {
            if (!el.offsetWidth || /^(checkbox|radio|file|range|color)$/.test((el as HTMLInputElement).type)) continue;
            const name = `${where} ${el.tagName.toLowerCase()}.${el.className} "${(el.textContent ?? '').trim().slice(0, 30)}"`;
            const style = getComputedStyle(el);
            if (!/^"?(Plus Jakarta Sans|ui-monospace)/.test(style.fontFamily)) out.push(`${name}: font ${style.fontFamily}`);
            const cut = el.tagName === 'BUTTON' && style.overflowX !== 'visible' && el.scrollWidth > el.clientWidth + 1;
            const ellipsis = [el, ...el.querySelectorAll('*')].some((x) => getComputedStyle(x).textOverflow === 'ellipsis');
            if (cut && !ellipsis) out.push(`${name}: ${el.scrollWidth} in ${el.clientWidth}`);
          }
          return out;
        }, `${viewport.width} ${path}`)),
      );
    }
  }
  expect([...new Set(problems)]).toEqual([]);
});
