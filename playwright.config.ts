import { defineConfig } from '@playwright/test';

/**
 * End-to-end tests drive the real built Electron app (apps/desktop/out) and a
 * real tmux server on a unique, test-only socket. Run via `npm run test:e2e`
 * (build + playwright) so the tests never exercise a stale bundle.
 */
export default defineConfig({
  testDir: 'tests/e2e',
  outputDir: 'test-results',
  // tmux + Electron are real processes: run strictly sequentially.
  workers: 1,
  fullyParallel: false,
  // Never hide flakiness behind retries.
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  forbidOnly: !!process.env.CI,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
});
