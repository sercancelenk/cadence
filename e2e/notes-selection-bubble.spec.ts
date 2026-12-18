import { test, expect, type Page } from '@playwright/test';
import { completeOnboarding, registerSmokeUser, route } from './helpers';

/**
 * The selection bubble (B / I / U / S / H / </> / Link / Task) is drawn outside the editor by
 * tippy. When it sat loose in <body>, every button rendered but no click reached React. These
 * scenarios press each button in a real browser and check what it did to the note.
 * The AI menu is not covered here: it only shows once an AI connection is set up.
 */

async function selectLastChars(page: Page, count: number) {
  for (let i = 0; i < count; i += 1) {
    await page.keyboard.press('Shift+ArrowLeft');
  }
}

function bubbleButton(page: Page, title: string) {
  return page.locator(`.rich-bubble-menu__btn[title="${title}"]`);
}

test('notes: every selection bubble button acts on the selected text', async ({ page }) => {
  await registerSmokeUser(page);
  await page.goto(route('/notes'));
  await completeOnboarding(page);

  const word = `bubble${Date.now()}`;
  await page.getByRole('button', { name: /new note or list/i }).click();
  await page.getByRole('menuitem', { name: /^new note$/i }).click();
  const editor = page.locator('.ProseMirror').first();
  await expect(editor).toBeVisible({ timeout: 10_000 });
  await editor.click();
  await page.keyboard.type(`Buy milk ${word}`);
  await selectLastChars(page, word.length);
  await expect(bubbleButton(page, 'Bold')).toBeVisible({ timeout: 10_000 });

  const marks: [string, string][] = [
    ['Bold', 'strong'],
    ['Italic', 'em'],
    ['Underline', 'u'],
    ['Strikethrough', 's'],
    ['Highlight', 'mark'],
    ['Inline code', 'code'],
  ];
  for (const [title, tag] of marks) {
    await bubbleButton(page, title).click();
    await expect(editor.locator(tag, { hasText: word }), `${title} on`).toHaveCount(1);
    await bubbleButton(page, title).click();
    await expect(editor.locator(tag, { hasText: word }), `${title} off`).toHaveCount(0);
  }

  await page.getByRole('button', { name: 'Create task from selection' }).click();
  await expect(page.getByText('Task created').first()).toBeVisible({ timeout: 10_000 });

  await bubbleButton(page, 'Link').click();
  const url = page.getByRole('textbox', { name: 'Link URL' });
  await expect(url).toBeVisible();
  await url.fill('example.com');
  await url.press('Enter');
  await expect(editor.locator('a[href="https://example.com"]', { hasText: word })).toHaveCount(1);

  await page.goto(route('/todos'));
  await expect(page.getByText(word).first()).toBeVisible({ timeout: 10_000 });
});

test('quick add: New note asks for no title, and its selection bubble works over the dialog', async ({
  page,
}) => {
  await registerSmokeUser(page);
  await page.goto(route('/todos'));
  await completeOnboarding(page);

  await page.getByRole('button', { name: 'Open quick add menu' }).click();
  await page.getByRole('menuitem', { name: /Add note/ }).click();
  const dialog = page.locator('.quick-add-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('input')).toHaveCount(0);
  await expect(dialog.getByText('Title', { exact: true })).toHaveCount(0);

  const add = dialog.getByRole('button', { name: 'Add note' });
  await expect(add).toBeDisabled();

  const word = `quick${Date.now()}`;
  const editor = dialog.locator('.ProseMirror');
  await expect(editor).toBeVisible({ timeout: 10_000 });
  await editor.click();
  await page.keyboard.type(`Groceries ${word}`);
  await selectLastChars(page, word.length);

  // A click that the dialog's backdrop would intercept fails here (Playwright checks the target).
  await bubbleButton(page, 'Bold').click();
  await expect(editor.locator('strong', { hasText: word })).toHaveCount(1);

  await expect(add).toBeEnabled();
  await add.click();
  await expect(page).toHaveURL(/\/notes/);
  await expect(page.locator('.notes-page__list-row', { hasText: 'Groceries' }).first()).toBeVisible({
    timeout: 10_000,
  });
});
