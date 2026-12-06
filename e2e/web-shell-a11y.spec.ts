import { expect, test, type Page } from '@playwright/test';
import { completeOnboarding, registerSmokeUser, route } from './helpers';

const SHOTS = process.env.T007B_SHOTS;

async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

/** Every enabled button of the open dialog can be scrolled into view and is the element hit at its centre. */
async function assertDialogButtonsReachable(page: Page, dialog: ReturnType<Page['locator']>) {
  const buttons = dialog.locator('button:visible');
  const count = await buttons.count();
  expect(count).toBeGreaterThan(0);
  for (let i = 0; i < count; i += 1) {
    const button = buttons.nth(i);
    await button.scrollIntoViewIfNeeded();
    const hit = await button.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      const inView = y >= 0 && y <= window.innerHeight && x >= 0 && x <= window.innerWidth;
      const top = document.elementFromPoint(x, y);
      return { inView, hits: !!top && (top === el || el.contains(top)), label: el.textContent?.trim() };
    });
    expect(hit, `button ${hit.label}`).toMatchObject({ inView: true, hits: true });
  }
}

/** A workspace file the import accepts, with one to-do so the import has something to show. */
function backupFile() {
  const now = new Date().toISOString();
  const data = {
    teams: [],
    people: [],
    items: [],
    todoGroups: [{ id: 'g1', name: 'Imported', createdAt: now, updatedAt: now }],
    todoItems: [{ id: 't1', groupId: 'g1', title: 'Imported task', status: 'todo', createdAt: now, updatedAt: now }],
    notes: [],
  };
  return { name: 'cadence-backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) };
}

test('at 640x400 (200% zoom) every button of the import dialog can be reached', async ({ page }) => {
  await registerSmokeUser(page);
  await page.setViewportSize({ width: 640, height: 400 });
  await page.goto(route('/settings'));
  await completeOnboarding(page);
  await page.getByText('Data & backup', { exact: true }).first().click();
  await page.locator('input[type="file"][accept*="json"]').first().setInputFiles(backupFile(), { timeout: 15_000 });
  const dialog = page.getByRole('dialog', { name: /import backup/i });
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  await shot(page, 'import-dialog-640x400');
  await assertDialogButtonsReachable(page, dialog);
  await expect(dialog.getByRole('button', { name: /replace and import|add to this device/i })).toBeInViewport();
  await shot(page, 'import-dialog-640x400-scrolled');
});

test('at 640x400 the welcome tour card scrolls instead of being cut off', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 400 });
  await page.goto(route('/register'));
  await page.getByPlaceholder('e.g. Jane Doe').fill('Short Screen');
  await page.locator('input[type="email"]').fill(`short-${Date.now()}@cadence.test`);
  await page.locator('input[type="password"]').first().fill('short-screen-password-8');
  await page.locator('input[type="password"]').nth(1).fill('short-screen-password-8');
  await page.getByRole('button', { name: /create account/i }).click();
  const card = page.locator('.welcome-tour__card');
  await expect(card).toBeVisible({ timeout: 30_000 });
  await assertDialogButtonsReachable(page, card);
  await shot(page, 'welcome-tour-640x400');
});

test('phone 390x844: the More drawer lists every destination, Escape closes it, focus returns', async ({ page }) => {
  await registerSmokeUser(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(route('/todos'));
  await completeOnboarding(page);
  const more = page.getByRole('button', { name: 'More' });
  await more.focus();
  await more.press('Enter');
  await expect(page.locator('.app-shell')).toHaveClass(/app-shell--drawer-open/);
  const nav = page.locator('aside.app-sidebar nav');
  // The tooltip layer takes the title off the focused link, so read the visible label too.
  const names = await nav.getByRole('link').evaluateAll((els) => els.map((el) => el.getAttribute('title') || (el as HTMLElement).innerText.trim()));
  for (const place of ['Home', 'Agenda', 'Planning', 'To-dos', 'Notes', 'Sketch', 'Document', 'JSON / YAML', 'Teams', 'Utilities', 'Analytics']) {
    expect(names).toContain(place);
  }
  await expect(page.locator('aside.app-sidebar')).toContainText('Analytics');
  expect(await page.evaluate(() => !!document.activeElement?.closest('.app-sidebar'))).toBe(true);
  // The last row and the footer are reachable inside the drawer.
  await nav.getByRole('link', { name: 'Analytics' }).scrollIntoViewIfNeeded();
  await expect(nav.getByRole('link', { name: 'Analytics' })).toBeInViewport();
  await shot(page, 'phone-drawer-390');
  await page.keyboard.press('Escape');
  await expect(page.locator('.app-shell')).not.toHaveClass(/app-shell--drawer-open/);
  await expect(more).toBeFocused();
  // A drawer link works.
  await more.click();
  await nav.getByRole('link', { name: 'Analytics' }).click();
  await expect(page).toHaveURL(/#\/analytics/);
});

test('phone 390x844: Analytics has no sideways scroll', async ({ page }) => {
  await registerSmokeUser(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(route('/analytics'));
  await completeOnboarding(page);
  await expect(page.locator('main')).toBeVisible();
  await page.waitForTimeout(500);
  const overflow = await page.evaluate(() => {
    const main = document.querySelector('main') as HTMLElement;
    const wide = [...main.querySelectorAll<HTMLElement>('*')]
      .filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1)
      .filter((el) => !el.closest('[data-scroll-x], .analytics-table-wrap, .table-wrap'))
      .slice(0, 5)
      .map((el) => `${el.tagName}.${el.className}`);
    return { mainScroll: main.scrollWidth - main.clientWidth, docScroll: document.documentElement.scrollWidth - window.innerWidth, wide };
  });
  await shot(page, 'analytics-390');
  expect(overflow).toMatchObject({ mainScroll: 0, docScroll: 0 });
});
