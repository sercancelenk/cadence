import { test, expect } from '@playwright/test';
import { completeOnboarding, registerSmokeUser, route } from './helpers';

test('notes: archive a note, find it in Archive via the header menu, restore it back', async ({ page }) => {
  await registerSmokeUser(page);
  await page.goto(route('/notes'));
  await completeOnboarding(page);

  const title = `Archivable ${Date.now()}`;
  await page.getByRole('button', { name: /new note or list/i }).click();
  await page.getByRole('menuitem', { name: /^new note$/i }).click();
  const editor = page.locator('.ProseMirror').first();
  await expect(editor).toBeVisible({ timeout: 10_000 });
  await editor.click();
  await page.keyboard.type(title);
  const row = page.locator('.notes-page__list-row', { hasText: title });
  await expect(row).toBeVisible({ timeout: 10_000 });

  // No Active / Archived switch any more.
  await expect(page.getByRole('group', { name: 'Notes view' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Archive', exact: true }).click();
  await expect(row).toHaveCount(0);

  await page.locator('.notes-page__sidebar-header').hover();
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Archived notes' }).click();

  await expect(page).toHaveURL(/\/archive/);
  await expect(page.getByRole('heading', { name: 'Archive' })).toBeVisible();
  // `?category=notes` opens the Archive on its Notes category.
  const nav = page.getByRole('navigation', { name: 'Archive categories' });
  await expect(nav.getByRole('button', { name: /^Notes,/ })).toHaveAttribute('aria-current', 'true');
  const archived = page.getByRole('list', { name: 'Archived items' });
  await expect(archived.getByText(title)).toBeVisible();

  await page.getByRole('button', { name: `Restore ${title}` }).first().click();
  await expect(page.getByText('Nothing is archived.')).toBeVisible();

  await page.goto(route('/notes'));
  await expect(page.locator('.notes-page__list-row', { hasText: title })).toBeVisible({ timeout: 10_000 });
});
