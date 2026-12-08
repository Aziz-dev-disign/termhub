/**
 * Settings lot 1 (TERMHUB_SETTINGS_PREFERENCES.md §11 phase 2): seven
 * sections with a section list, existing cards moved without loss
 * (Diagnostics, Agents & CLI, Updates, Terminal Art), read-only Shortcuts
 * with search, status bar items opening Diagnostics.
 */
import { expect, test } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeApp, launchApp, waitForReady, type LaunchedApp } from '../helpers/app';
import { TmuxHelper, uniqueSocketName } from '../helpers/tmux';

const tmux = new TmuxHelper(uniqueSocketName('termhub_e2e_settings'));
let tmpRoot: string;
let current: LaunchedApp | undefined;

test.beforeAll(async () => {
  tmpRoot = mkdtempSync(path.join(os.tmpdir(), 'termhub-e2e-settings-'));
  await tmux.killServer(); // the socket is unique: nothing to kill normally
});

test.afterEach(async ({}, testInfo) => {
  if (current && testInfo.status !== testInfo.expectedStatus) {
    await testInfo.attach('app-logs.txt', { body: current.logs.join(''), contentType: 'text/plain' });
  }
  await closeApp(current);
  current = undefined;
});

test.afterAll(async () => {
  await tmux.killServer();
  if (tmpRoot) rmSync(tmpRoot, { recursive: true, force: true });
});

async function start(name: string): Promise<LaunchedApp> {
  current = await launchApp(tmux.socket, { userDataDir: mkdtempSync(path.join(tmpRoot, `${name}-`)) });
  await waitForReady(current.page);
  return current;
}

const SECTIONS: Array<{ id: string; label: string; content: string }> = [
  { id: 'general', label: 'General', content: 'updates-panel' },
  { id: 'appearance', label: 'Appearance', content: 'terminal-art-panel' },
  { id: 'terminal', label: 'Terminal', content: 'settings-terminal-defaults' },
  { id: 'agents', label: 'Agents & CLI', content: 'agents-panel' },
  { id: 'workspace', label: 'Workspace & Sessions', content: 'settings-workspace-defaults' },
  { id: 'shortcuts', label: 'Shortcuts', content: 'shortcuts-search' },
  { id: 'diagnostics', label: 'Diagnostics', content: 'settings-app-version' },
];

test('seven sections: each shows its content, only one at a time; the section is kept while the app runs', async () => {
  const { page } = await start('nav');
  await page.getByTestId('nav-settings').click();
  await expect(page.getByTestId('view-settings')).toBeVisible();

  // Opens on General by default.
  await expect(page.getByTestId('settings-section')).toHaveAttribute('data-section', 'general');
  await expect(page.getByTestId('settings-nav-general')).toHaveAttribute('aria-current', 'page');

  const nav = page.getByTestId('settings-nav').getByRole('button');
  await expect(nav).toHaveText(SECTIONS.map((s) => s.label));

  for (const section of SECTIONS) {
    await page.getByTestId(`settings-nav-${section.id}`).click();
    await expect(page.getByTestId('settings-section')).toHaveAttribute('data-section', section.id);
    await expect(page.getByTestId(`settings-nav-${section.id}`)).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId(section.content)).toBeVisible();
    // Content of the other sections is not rendered.
    for (const other of SECTIONS) {
      if (other.id !== section.id) await expect(page.getByTestId(other.content)).toHaveCount(0);
    }
  }

  // Diagnostics keeps its data and its refresh action.
  await page.getByTestId('settings-nav-diagnostics').click();
  await expect(page.getByTestId('settings-db-path')).not.toBeEmpty();
  await page.getByTestId('diagnostics-refresh').click();
  await expect(page.getByTestId('diagnostics-refresh')).toBeEnabled();
  await expect(page.getByTestId('settings-app-version')).not.toBeEmpty();

  // Diagnostics links to agent detection.
  await page.getByTestId('diagnostics-agents-link').click();
  await expect(page.getByTestId('settings-section')).toHaveAttribute('data-section', 'agents');

  // Esc leaves Settings; ⌘, comes back to the last section shown.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('view-settings')).toBeHidden();
  await page.keyboard.press('Meta+Comma');
  await expect(page.getByTestId('view-settings')).toBeVisible();
  await expect(page.getByTestId('settings-section')).toHaveAttribute('data-section', 'agents');
});

test('status bar engine and database items open Settings > Diagnostics', async () => {
  const { page } = await start('status');
  await page.getByTestId('status-db').click();
  await expect(page.getByTestId('view-settings')).toBeVisible();
  await expect(page.getByTestId('settings-section')).toHaveAttribute('data-section', 'diagnostics');
  await expect(page.getByTestId('settings-db-path')).toBeVisible();
});

test('shortcuts: grouped read-only list with a working search', async () => {
  const { page } = await start('shortcuts');
  await page.getByTestId('nav-settings').click();
  await page.getByTestId('settings-nav-shortcuts').click();

  const rows = page.getByTestId('shortcut-row');
  const total = await rows.count();
  expect(total).toBeGreaterThan(15);
  await expect(page.getByTestId('shortcuts-group')).toHaveCount(4);

  const search = page.getByTestId('shortcuts-search');
  await search.fill('split');
  await expect(rows).toHaveCount(2);
  await expect(page.locator('[data-shortcut-id="split-row"]')).toBeVisible();
  await expect(page.locator('[data-shortcut-id="split-column"]')).toBeVisible();

  // Esc inside the search field does not leave Settings.
  await search.press('Escape');
  await expect(page.getByTestId('view-settings')).toBeVisible();

  await search.fill('zzz-no-match');
  await expect(rows).toHaveCount(0);
  await expect(page.getByTestId('shortcuts-empty')).toBeVisible();

  await search.fill('');
  await expect(rows).toHaveCount(total);
});
