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
  const tx = b.x + (offset ? offset.x : b.width / 2);
  const ty = b.y + (offset ? offset.y : b.height / 2);
  const viewport = page.viewportSize();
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
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => cardTitles(page, 'Do first', stamp)).toEqual([b, a]);
});

test('planning: resize the board, swap boxes by header drag, keep it after a reload, reset, stacked on narrow windows', async ({ page }) => {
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
  const width = async (l: Locator) => (await l.boundingBox())?.width ?? 0;
  const height = async (l: Locator) => (await l.boundingBox())?.height ?? 0;

  // Keyboard: the column bar moves 2% per Right arrow.
  const colBar = page.getByRole('separator', { name: 'Resize grid columns' });
  await colBar.focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
  await expect(colBar).toHaveAttribute('aria-valuenow', '60');
  expect(await width(doFirst)).toBeGreaterThan(await width(schedule));

  // Pointer: drag the top row bar 120px down.
  const rowBar = page.getByRole('separator', { name: 'Resize top row' });
  const before = await height(doFirst);
  const bar = await rowBar.boundingBox();
  if (!bar) throw new Error('row bar is not visible');
  await page.mouse.move(bar.x + bar.width / 2, bar.y + bar.height / 2);
  await page.mouse.down();
  await page.mouse.move(bar.x + bar.width / 2, bar.y + bar.height / 2 + 120, { steps: 10 });
  await page.mouse.up();
  await expect.poll(() => height(doFirst)).toBeGreaterThan(before + 100);
  // A resize bar is never a card drag source.
  await expect(page.locator('.planning-card--overlay')).toHaveCount(0);

  // Swap Do first with Unsorted by dragging Do first's header onto the Unsorted box.
  const unsorted = quadrant(page, 'Unsorted');
  const head = await doFirst.locator('.planning-quadrant__title').boundingBox();
  const side = await unsorted.boundingBox();
  if (!head || !side) throw new Error('boxes are not visible');
  await page.mouse.move(head.x + head.width / 2, head.y + head.height / 2);
  await page.mouse.down();
  await page.mouse.move(head.x + head.width / 2 + 10, head.y + head.height / 2 + 10, { steps: 3 });
  await page.mouse.move(side.x + side.width / 2, side.y + side.height / 2, { steps: 12 });
  await expect(page.locator('.planning-box-ghost')).toBeVisible();
  await expect(doFirst).toHaveClass(/planning-quadrant--lifted/);
  await expect(unsorted).toHaveClass(/planning-quadrant--swap-target/);
  await page.mouse.up();
  await expect(doFirst).toHaveClass(/planning-matrix__side/);
  await expect(page.locator('.planning-box-ghost')).toHaveCount(0);
  // A box drag is never a card drag.
  await expect(page.locator('.planning-card--overlay')).toHaveCount(0);

  // Cards still drag between boxes in their new places, by the card body too.
  await dragFrom(page, cardBody(page, a), doFirst, doFirst);
  await expect.poll(() => cardTitles(page, 'Do first', stamp)).toEqual([a]);

  // The layout is remembered.
  await page.reload();
  await expect(quadrant(page, 'Do first')).toHaveClass(/planning-matrix__side/);
  await expect(page.getByRole('separator', { name: 'Resize grid columns' })).toHaveAttribute('aria-valuenow', '60');

  // Narrow window: stacked boxes, no resize bars; the custom layout is kept for later.
  await page.setViewportSize({ width: 1000, height: 1000 });
  await expect(page.getByRole('separator', { name: 'Resize grid columns' })).toBeHidden();
  await page.setViewportSize({ width: 1600, height: 1000 });
  await expect(page.getByRole('separator', { name: 'Resize grid columns' })).toHaveAttribute('aria-valuenow', '60');

  // Reset puts everything back.
  await page.getByRole('button', { name: 'Board layout', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Reset layout' }).click();
  await expect(quadrant(page, 'Unsorted')).toHaveClass(/planning-matrix__side/);
  await expect(page.getByRole('separator', { name: 'Resize grid columns' })).toHaveAttribute('aria-valuenow', '50');
});
