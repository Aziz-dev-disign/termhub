import { defineConfig } from '@playwright/test';

/**
 * End-to-end tests drive the real built Electron app (apps/desktop/out) and a
 * real tmux server on a unique, test-only socket. Run via `npm run test:e2e`
 * (build + playwright) so the tests never exercise a stale bundle.
 */
export default defineConfig({
  testDir: 'tests/e2e',
  outputDir: 'test-results',
  // Phase 9: 3 spec files in parallel (each test owns its tmux socket,
  // userData and temp dirs; validated by 3 full green passes, ~5 min instead
  // of ~11). Tests inside one file stay sequential. Override with --workers=1.
  workers: 3,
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
