import { test, expect, type Locator, type Page } from '@playwright/test';
import { completeOnboarding, registerSmokeUser, route } from './helpers';

async function addTodo(page: Page, title: string) {
  await page.getByRole('button', { name: /add task to/i }).first().click();
  const addForm = page.getByRole('form', { name: 'New task' });
  await addForm.getByPlaceholder('Task title').fill(title);
  await addForm.getByRole('button', { name: /^add task$/i }).first().click();
  await expect(page.getByText(title)).toBeVisible();
}

const quadrant = (page: Page, name: string) => page.getByRole('region', { name: `${name} quadrant`, exact: true });
/** `data-planning-card` holds the task id (a uuid); the title is in `data-planning-title`. */
const card = (page: Page, title: string) =>
  page.locator(`[data-planning-title="${title}"]:not(.planning-card--overlay)`);
const cardTitles = (page: Page, region: string, stamp: number) =>
  quadrant(page, region)
    .locator('[data-planning-title]')
    .evaluateAll((els, s) => els.map((el) => el.getAttribute('data-planning-title') ?? '').filter((t) => t.includes(String(s))), stamp);
/** Exact: a substring match on the title would also hit the `Drag "…"` handle. */
const titleButton = (page: Page, title: string) => card(page, title).getByRole('button', { name: title, exact: true });
const handle = (page: Page, title: string) =>
  page.getByRole('button', { name: `Drag "${title}" to reorder or move`, exact: true });
/** The sortable list row around a card: dnd-kit moves it with an inline transform. */
const sortableItem = (page: Page, title: string) => page.locator('li.planning-quadrant__item', { has: card(page, title) });
/** A plain-text spot on the card (its list name), away from the grip and every control. */
const cardBody = (page: Page, title: string) => card(page, title).locator('.planning-card__list-name');

/**
 * Drags with real pointer moves from `from` (the grip or any other spot on the card):
 * dnd-kit's PointerSensor starts only after the pointer travels 5px with the button down,
 * which a single-jump `dragTo` does not reliably do.
 *
 * Each stage waits for what the board shows before going on, instead of firing the whole
 * gesture blind: the press point must be on screen and on top (hover's actionability check), the
 * drag must have started (dnd-kit renders the overlay copy of the card), and the live preview
 * must have reached `dropTarget` (and, for a reorder, `opts.shifted` must have slid out of the
 * way) before the button is released. Releasing earlier drops the
 * card wherever the last rendered preview was, and a failure now says which stage broke.
 */
async function dragFrom(
  page: Page,
  from: Locator,
  to: Locator,
  dropTarget: Locator,
  offset?: { x: number; y: number },
  opts: { shifted?: Locator } = {},
) {
  const overlay = page.locator('.planning-card--overlay');
  await from.scrollIntoViewIfNeeded();
  await from.hover();
  const a = await from.boundingBox();
  if (!a) throw new Error('drag source is not visible');
  const sx = a.x + a.width / 2;
  const sy = a.y + a.height / 2;
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move(sx + 8, sy + 8, { steps: 4 });
  await expect(overlay, 'the drag did not start').toBeVisible();

  const b = await to.boundingBox();
  if (!b) throw new Error('drop target is not visible');
  const viewport = page.viewportSize();
  let tx = b.x + (offset ? offset.x : b.width / 2);
  let ty = b.y + (offset ? offset.y : b.height / 2);
  if (!offset && viewport) {
    // Aim at the part of the target that is on screen: the page may have scrolled to bring the source into view.
    const top = Math.max(b.y, 0);
    const bottom = Math.min(b.y + b.height, viewport.height);
    const left = Math.max(b.x, 0);
    const right = Math.min(b.x + b.width, viewport.width);
    if (bottom - top > 8 && right - left > 8) {
      tx = (left + right) / 2;
      ty = (top + bottom) / 2;
    }
  }
  if (viewport && (tx < 0 || ty < 0 || tx > viewport.width || ty > viewport.height)) {
    throw new Error(`drop point ${Math.round(tx)},${Math.round(ty)} is outside the ${viewport.width}x${viewport.height} viewport`);
  }
  await page.mouse.move(tx, ty, { steps: 15 });
  await page.mouse.move(tx, ty + 1, { steps: 2 });
  await expect(dropTarget, 'the drag preview never reached the drop target').toHaveClass(/planning-quadrant--drop-target/);
  if (opts.shifted) {
    // Inside one quadrant the drop target is lit from the start, so it says nothing about the
    // insert position; the card being passed slides down once the preview is above it.
    await expect(opts.shifted, 'the insert position never moved past the target card').toHaveAttribute(
      'style',
      /translate3d\(0px, [1-9]/,
    );
  }
  await page.mouse.up();
  await expect(overlay, 'the drag did not end').toHaveCount(0);
}

test('planning: add all from to-dos, drag into a quadrant (by grip and by card body), reorder, keyboard move, rename and undo', async ({ page }) => {
  await registerSmokeUser(page);
  await page.goto(route('/todos'));
  await completeOnboarding(page);

  const stamp = Date.now();
  const a = `Plan-A ${stamp}`;
  const b = `Plan-B ${stamp}`;
  const c = `Plan-C ${stamp}`;
  for (const t of [a, b, c]) await addTodo(page, t);

  await page.goto(route('/planning'));
  await page.getByRole('button', { name: /add from to-dos/i }).click();
  const dialog = page.getByRole('dialog', { name: 'Add from to-dos' });
  await dialog.getByRole('searchbox').fill(String(stamp));
  await dialog.getByRole('checkbox', { name: /select all/i }).check();
  await dialog.getByRole('button', { name: /^add 3 tasks/i }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => cardTitles(page, 'Unsorted', stamp)).toHaveLength(3);

  // Drag A by its handle into Do first.
  const doFirst = quadrant(page, 'Do first');
  await dragFrom(page, handle(page, a), doFirst, doFirst);
  await expect.poll(() => cardTitles(page, 'Do first', stamp)).toEqual([a]);

  // Keyboard: focus B, press 1 → Do first (end).
  await card(page, b).focus();
  await page.keyboard.press('1');
  await expect.poll(() => cardTitles(page, 'Do first', stamp)).toEqual([a, b]);

  // Reorder inside Do first: B above A, and it stays after a reload.
  await dragFrom(page, handle(page, b), card(page, a), doFirst, { x: 40, y: 4 }, { shifted: sortableItem(page, a) });
  await expect.poll(() => cardTitles(page, 'Do first', stamp)).toEqual([b, a]);
  await page.reload();
  await expect.poll(() => cardTitles(page, 'Do first', stamp)).toEqual([b, a]);

  // The whole card is a drag source: drag C by its body (not the grip) into Schedule.
  const schedule = quadrant(page, 'Schedule');
  await dragFrom(page, cardBody(page, c), schedule, schedule);
  await expect.poll(() => cardTitles(page, 'Schedule', stamp)).toEqual([c]);
  await expect.poll(() => cardTitles(page, 'Unsorted', stamp)).toEqual([]);

  // Rename in place.
  const renamed = `Plan-C renamed ${stamp}`;
  await titleButton(page, c).dblclick();
  const renameBox = page.getByLabel('Task title', { exact: true });
  await renameBox.fill(renamed);
  await renameBox.press('Enter');
  await expect(card(page, renamed)).toBeVisible();

  // Edit dialog: set priority and save.
  await titleButton(page, renamed).click();
  const edit = page.getByRole('dialog', { name: 'Edit task', exact: true });
  await edit.getByLabel('Priority').selectOption({ index: 1 });
  await edit.getByRole('button', { name: /^save$/i }).click();
  await expect(edit).toBeHidden();

  // Clear Do first, then Undo brings both back.
  await doFirst.getByRole('button', { name: /^clear/i }).click();
  await expect.poll(() => cardTitles(page, 'Do first', stamp)).toEqual([]);
  // Earlier moves leave their own Undo toasts on screen, so take the one from this Clear.
  await page
    .locator('.toast', { hasText: 'Removed 2 tasks from Planning' })
    .getByRole('button', { name: 'Undo', exact: true })
    .click();
  await expect.poll(() => cardTitles(page, 'Do first', stamp)).toEqual([b, a]);
});

/** Presses at `from`, passes dnd-kit's 5px activation distance, then walks by `by` in steps. */
async function pointerDragBy(page: Page, from: { x: number; y: number }, by: { x: number; y: number }, beforeRelease?: () => Promise<void>) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 8, from.y + 8, { steps: 3 });
  await page.mouse.move(from.x + by.x, from.y + by.y, { steps: 16 });
  if (beforeRelease) await beforeRelease();
  await page.mouse.up();
}

test('planning: move and resize boxes on the dashboard grid, keyboard too, kept after a reload, presets, reset, stacked on narrow windows', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await registerSmokeUser(page);
  await page.goto(route('/todos'));
  await completeOnboarding(page);

  const stamp = Date.now();
  const a = `Layout-A ${stamp}`;
  await addTodo(page, a);
  await page.goto(route('/planning'));
  await page.getByRole('button', { name: /add from to-dos/i }).click();
  const dialog = page.getByRole('dialog', { name: 'Add from to-dos' });
  await dialog.getByRole('searchbox').fill(String(stamp));
  await dialog.getByRole('checkbox', { name: /select all/i }).check();
  await dialog.getByRole('button', { name: /^add 1 task/i }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => cardTitles(page, 'Unsorted', stamp)).toEqual([a]);

  const doFirst = quadrant(page, 'Do first');
  const schedule = quadrant(page, 'Schedule');
  const delegate = quadrant(page, 'Delegate');
  const eliminate = quadrant(page, 'Eliminate');
  const unsorted = quadrant(page, 'Unsorted');
  const box = async (l: Locator) => {
    const b = await l.boundingBox();
    if (!b) throw new Error('box is not visible');
    return b;
  };
  const grid = await box(page.locator('.planning-dashboard'));
  // 12 columns with 12px gaps; one row unit is 40px.
  const col = (grid.width + 12) / 12;
  const row = 40;

  // Classic default: 2x2 on the left, Unsorted as a tall column on the right.
  expect(Math.abs((await box(unsorted)).y - (await box(doFirst)).y)).toBeLessThan(2);
  expect((await box(delegate)).y).toBeGreaterThan((await box(doFirst)).y + 100);

  // Pointer move: Delegate by its header to the top right; Unsorted makes room below it.
  const head = await box(delegate.locator('.planning-quadrant__title'));
  await pointerDragBy(page, { x: head.x + 10, y: head.y + head.height / 2 }, { x: 8 * col, y: -9 * row }, async () => {
    await expect(page.locator('.planning-dashboard__placeholder')).toBeVisible();
    await expect(delegate).toHaveClass(/planning-quadrant--lifted/);
    // A box drag is never a card drag.
    await expect(page.locator('.planning-card--overlay')).toHaveCount(0);
  });
  await expect(page.locator('.planning-dashboard__placeholder')).toHaveCount(0);
  await expect.poll(async () => Math.abs((await box(delegate)).y - (await box(doFirst)).y)).toBeLessThan(2);
  expect((await box(delegate)).x).toBeGreaterThan((await box(schedule)).x + 100);
  expect((await box(unsorted)).y).toBeGreaterThan((await box(delegate)).y + 100);

  // Pointer resize: Do first's bottom edge 3 rows down.
  const doBefore = await box(doFirst);
  await pointerDragBy(page, { x: doBefore.x + doBefore.width / 2, y: doBefore.y + doBefore.height - 3 }, { x: 0, y: 3 * row });
  await expect.poll(async () => (await box(doFirst)).height).toBeGreaterThan(doBefore.height + 3 * row - 4);
  expect(Math.abs((await box(doFirst)).width - doBefore.width)).toBeLessThan(2);
  await expect(page.locator('.planning-card--overlay')).toHaveCount(0);

  // Keyboard: Eliminate's grip, Shift+Right twice makes it two columns wider, Enter drops.
  const elimBefore = await box(eliminate);
  const grip = page.getByRole('button', { name: 'Move or resize Eliminate box', exact: true });
  await grip.focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await box(eliminate)).width).toBeGreaterThan(elimBefore.width + 2 * col - 4);
  await expect(grip).toBeFocused();

  // Cards still drag between boxes in their new places, by the card body too.
  // A tall window keeps both the card (Unsorted is pushed below Delegate) and Do first on screen.
  await page.setViewportSize({ width: 1600, height: 1600 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await dragFrom(page, cardBody(page, a), doFirst, doFirst);
  await expect.poll(() => cardTitles(page, 'Do first', stamp)).toEqual([a]);

  // The layout is remembered.
  const delegateAt = await box(delegate);
  const doAt = await box(doFirst);
  await page.reload();
  await expect.poll(async () => Math.abs((await box(delegate)).x - delegateAt.x)).toBeLessThan(2);
  expect(Math.abs((await box(doFirst)).height - doAt.height)).toBeLessThan(2);

  // Narrow window: stacked full width, no handles; the saved layout comes back when wide.
  await page.setViewportSize({ width: 1000, height: 1000 });
  await expect(page.locator('.planning-resize')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Move or resize Do first box', exact: true })).toHaveCount(0);
  // Stacked boxes follow only the layout's reading order, not its columns or sizes: the Layout menu is
  // hidden until the window is wide again.
  await expect(page.getByRole('button', { name: 'Board layout', exact: true })).toHaveCount(0);
  await expect.poll(async () => (await box(doFirst)).width).toBeGreaterThan((await box(page.locator('.planning-dashboard'))).width - 4);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await expect.poll(async () => Math.abs((await box(delegate)).y - (await box(doFirst)).y)).toBeLessThan(2);

  // Presets: two per row.
  await page.getByRole('button', { name: 'Board layout', exact: true }).click();
  await page.getByRole('menuitemradio', { name: '2 per row' }).click();
  await expect.poll(async () => Math.abs((await box(doFirst)).width - (await box(schedule)).width)).toBeLessThan(2);
  expect((await box(doFirst)).width).toBeGreaterThan(6 * col - 20);

  // Reset puts the classic layout back.
  await page.getByRole('button', { name: 'Board layout', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Reset layout' }).click();
  await expect.poll(async () => Math.abs((await box(unsorted)).y - (await box(doFirst)).y)).toBeLessThan(2);
  expect((await box(unsorted)).x).toBeGreaterThan((await box(schedule)).x + 100);
});

test('planning: a box dragged past either side of the board stays inside it and never scrolls the page sideways', async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 900 });
  await registerSmokeUser(page);
  await page.goto(route('/todos'));
  await completeOnboarding(page);
  await page.goto(route('/planning'));

  const unsorted = quadrant(page, 'Unsorted');
  const measure = () =>
    page.evaluate(() => {
      const main = document.querySelector('main.main--scroll');
      const grid = document.querySelector('.planning-dashboard')?.getBoundingClientRect();
      const box = document.querySelector('[data-quadrant="unsorted"]')?.getBoundingClientRect();
      if (!main || !grid || !box) throw new Error('the planning board is not on the page');
      return {
        scrollLeft: main.scrollLeft,
        overflowX: main.scrollWidth - main.clientWidth,
        pastLeft: grid.left - box.left,
        pastRight: box.right - grid.right,
      };
    });
  const expectContained = async () => {
    const m = await measure();
    expect.soft(m.scrollLeft, 'the page scrolled sideways').toBe(0);
    expect.soft(m.overflowX, 'the page overflows sideways').toBeLessThanOrEqual(1);
    expect.soft(m.pastLeft, 'the box left the board on the left').toBeLessThanOrEqual(1);
    expect.soft(m.pastRight, 'the box left the board on the right').toBeLessThanOrEqual(1);
  };
  /** Keeps the pointer moving at the edge, long enough for auto-scroll to act if it is going to. */
  const hoverAt = async (x: number, y: number) => {
    await page.mouse.move(x, y, { steps: 20 });
    for (let i = 0; i < 10; i++) {
      await page.mouse.move(x + (i % 2), y);
      await page.waitForTimeout(100);
    }
  };

  const head = unsorted.locator('.planning-quadrant__head');
  await head.scrollIntoViewIfNeeded();
  const b = await head.boundingBox();
  if (!b) throw new Error('the Unsorted header is not visible');
  const sx = b.x + b.width / 2;
  const sy = b.y + 12;
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move(sx + 10, sy, { steps: 4 });
  await expect(unsorted).toHaveClass(/planning-quadrant--lifted/);

  await hoverAt(1490, sy);
  await expectContained();
  // Far left: over the sidebar, well past the board's left edge.
  await hoverAt(5, sy);
  await expectContained();
  // The box reached the left edge, so it is the clamp that holds it and not a stuck drag.
  expect(Math.abs((await measure()).pastLeft)).toBeLessThanOrEqual(1);

  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(unsorted).not.toHaveClass(/planning-quadrant--lifted/);
});

test('planning: the How to guide shows its content, scrolls inside on short windows and keeps Got it in view', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await registerSmokeUser(page);
  await page.goto(route('/todos'));
  await completeOnboarding(page);
  await page.goto(route('/planning'));

  await page.getByRole('button', { name: 'How to', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'How the Eisenhower matrix works' });
  const body = dialog.locator('.app-modal__body');
  const gotIt = dialog.getByRole('button', { name: 'Got it', exact: true });
  const height = async (l: Locator) => (await l.boundingBox())?.height ?? 0;
  const inViewport = async (l: Locator, viewportHeight: number) => {
    const b = await l.boundingBox();
    return b !== null && b.y >= 0 && b.y + b.height <= viewportHeight;
  };

  // The body used to collapse to a thin strip between the header and the footer.
  await expect.poll(() => height(body)).toBeGreaterThan(200);
  await expect(dialog.getByText(/Sort every task by two questions/)).toBeInViewport();
  await expect(dialog.getByRole('heading', { name: 'Do first', exact: true })).toBeInViewport();
  expect(await inViewport(gotIt, 800)).toBe(true);

  // Short window: the panel stays inside the viewport, the body scrolls and Got it stays reachable.
  await page.setViewportSize({ width: 1280, height: 600 });
  await expect.poll(() => height(body)).toBeGreaterThan(150);
  expect(await inViewport(gotIt, 600)).toBe(true);
  expect(await body.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  await body.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
  await expect(dialog.getByRole('heading', { name: 'Using this page', exact: true })).toBeInViewport();
  expect(await inViewport(gotIt, 600)).toBe(true);

  // Narrow window: the diagram stacks to one column and the first box is still shown.
  await page.setViewportSize({ width: 480, height: 800 });
  await body.evaluate((el) => el.scrollTo({ top: 0 }));
  await expect.poll(() => height(body)).toBeGreaterThan(200);
  await expect(dialog.getByRole('heading', { name: 'Do first', exact: true })).toBeInViewport();

  await gotIt.click();
  await expect(dialog).toHaveCount(0);
});
