import { test, expect, type Page } from '@playwright/test';
import { completeOnboarding, registerSmokeUser, route } from './helpers';

async function addTodo(page: Page, title: string) {
  await page.getByRole('button', { name: /add task to/i }).first().click();
  const addForm = page.getByRole('form', { name: 'New task' });
  await addForm.getByPlaceholder('Task title').fill(title);
  await addForm.getByRole('button', { name: /^add task$/i }).first().click();
  await expect(page.getByText(title)).toBeVisible();
}

const quadrant = (page: Page, name: string) => page.getByRole('region', { name: `${name} quadrant` });
const cardTitles = (page: Page, region: string, stamp: number) =>
  quadrant(page, region)
    .locator('[data-planning-card]')
    .evaluateAll((els, s) => els.map((el) => el.getAttribute('data-planning-card') ?? '').filter((t) => t.includes(String(s))), stamp);

test('planning: add all from to-dos, drag into a quadrant, reorder, keyboard move, rename and undo', async ({ page }) => {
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
  await page.getByRole('button', { name: `Drag "${a}" to reorder or move` }).dragTo(doFirst);
  await expect.poll(() => cardTitles(page, 'Do first', stamp)).toEqual([a]);

  // Keyboard: focus B, press 1 → Do first (end).
  await page.locator(`[data-planning-card="${b}"]`).focus();
  await page.keyboard.press('1');
  await expect.poll(() => cardTitles(page, 'Do first', stamp)).toEqual([a, b]);

  // Reorder inside Do first: B above A, and it stays after a reload.
  const cardA = page.locator(`[data-planning-card="${a}"]`);
  await page.getByRole('button', { name: `Drag "${b}" to reorder or move` }).dragTo(cardA, { targetPosition: { x: 40, y: 4 } });
  await expect.poll(() => cardTitles(page, 'Do first', stamp)).toEqual([b, a]);
  await page.reload();
  await expect.poll(() => cardTitles(page, 'Do first', stamp)).toEqual([b, a]);

  // Rename in place.
  const renamed = `Plan-C renamed ${stamp}`;
  await page.locator(`[data-planning-card="${c}"]`).getByRole('button', { name: c }).dblclick();
  await page.getByLabel('Task title').fill(renamed);
  await page.getByLabel('Task title').press('Enter');
  await expect(page.locator(`[data-planning-card="${renamed}"]`)).toBeVisible();

  // Edit dialog: set priority and save.
  await page.locator(`[data-planning-card="${renamed}"]`).getByRole('button', { name: renamed }).click();
  const edit = page.getByRole('dialog', { name: 'Edit task' });
  await edit.getByLabel('Priority').selectOption({ index: 1 });
  await edit.getByRole('button', { name: /^save$/i }).click();
  await expect(edit).toBeHidden();

  // Clear Do first, then Undo brings both back.
  await doFirst.getByRole('button', { name: /^clear/i }).click();
  await expect.poll(() => cardTitles(page, 'Do first', stamp)).toEqual([]);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => cardTitles(page, 'Do first', stamp)).toEqual([b, a]);
});
