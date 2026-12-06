import { defineConfig, devices } from '@playwright/test';

/**
 * Pages smoke suite (`npm run test:pages`): runs against the GitHub Pages
 * bundle in dist/ (build it with `npm run build:pages`). Each spec starts its
 * own GitHub-Pages-like server, so there is no webServer here, and the
 * Electron-style suite in e2e/ (playwright.config.ts) is not involved.
 */
export default defineConfig({
  testDir: 'e2e-pages',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: 'list',
  timeout: 90_000,
  use: {
    trace: 'retain-on-failure',
    serviceWorkers: 'allow',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
