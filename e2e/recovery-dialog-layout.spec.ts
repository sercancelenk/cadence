import { test, expect, type Page } from '@playwright/test';
import { route } from './helpers';

// The smallest window Electron allows (minWidth / minHeight in electron/main.cjs).
const MIN_WINDOW = { width: 880, height: 560 };

/** Registers an account and stops on the "Save your recovery codes" step of the welcome tour. */
async function reachRecoveryStep(page: Page) {
  await page.goto(route('/register'));
  await expect(page.getByRole('heading', { name: /create account/i })).toBeVisible({ timeout: 30_000 });
  await page.getByPlaceholder('e.g. Jane Doe').fill('Layout Tester');
  await page.locator('input[type="email"]').fill(`layout-${Date.now()}@cadence.test`);
  await page.locator('input[type="password"]').first().fill('layout-test-password-8');
  await page.locator('input[type="password"]').nth(1).fill('layout-test-password-8');
  await page.getByRole('button', { name: /create account/i }).click();
  const personal = page.getByRole('button', { name: /^Personal\b/ });
  const heading = page.getByRole('heading', { name: 'Save your recovery codes' });
  for (let i = 0; i < 6 && !(await heading.isVisible().catch(() => false)); i += 1) {
    if (await personal.isVisible().catch(() => false)) await personal.click();
    const next = page.getByRole('button', { name: /^next$/i });
    if (await next.isEnabled().catch(() => false)) await next.click();
    await page.waitForTimeout(250);
  }
  await expect(heading).toBeVisible({ timeout: 30_000 });
}

for (const scheme of ['light', 'dark'] as const) {
  test(`Recovery codes dialog keeps its actions reachable at 880x560 (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await reachRecoveryStep(page);
    await page.setViewportSize(MIN_WINDOW);

    const card = page.locator('.welcome-tour__card');
    const confirm = page.getByRole('button', { name: /I saved them/ });
    const inViewport = async (locator: ReturnType<Page['locator']>, what: string) => {
      const box = await locator.boundingBox();
      expect(box, `${what} has a box`).not.toBeNull();
      expect(box!.y, `${what} top inside the viewport`).toBeGreaterThanOrEqual(0);
      expect(box!.y + box!.height, `${what} bottom inside the viewport`).toBeLessThanOrEqual(MIN_WINDOW.height);
    };
    await inViewport(card, 'dialog card');
    await inViewport(confirm, 'primary action');
    await inViewport(page.getByRole('heading', { name: 'Save your recovery codes' }), 'heading');

    // The body scrolls, the action row does not: acknowledging keeps the button where it was.
    await page.getByRole('checkbox', { name: /saved these codes/i }).check();
    await expect(confirm).toBeEnabled();
    await inViewport(confirm, 'primary action after acknowledging');
  });
}
