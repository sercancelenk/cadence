import { expect, test } from '@playwright/test';
test('THROWAWAY: proves the gate goes red', async ({ page }) => { await page.goto('/'); await expect(page).toHaveTitle('nope', { timeout: 2000 }); });
