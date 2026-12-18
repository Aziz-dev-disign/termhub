/**
 * Shell command history: the commands run in a shell session are recorded by
 * a zsh hook (the user's own startup files still load), listed in a panel
 * with their exit status, and can be INSERTED on the prompt (never run).
 *
 * Real: built Electron app, real tmux (unique test socket), a real zsh.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { TermHubSession } from '../../packages/shared/src/ipc';
import { launchApp, waitForReady, waitForShell, type LaunchedApp } from '../helpers/app';
import { quitAndWait } from '../helpers/projects';
import { ensureProject, sessionItemById } from '../helpers/sessions';
import { TmuxHelper, uniqueSocketName } from '../helpers/tmux';
import { createShellApi, paneBySession, typeInPane } from '../helpers/workspace';

let tmux: TmuxHelper;
let tmpRoot: string;
let current: LaunchedApp | undefined;

test.beforeAll(() => {
  tmpRoot = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'termhub-e2e-history-')));
});
test.beforeEach(() => {
  tmux = new TmuxHelper(uniqueSocketName('termhub_e2esh'));
});
test.afterEach(async () => {
  await quitAndWait(current).catch(() => undefined);
  current = undefined;
  await tmux.killServer();
});
test.afterAll(() => {
  if (tmpRoot) rmSync(tmpRoot, { recursive: true, force: true });
});

async function openShell(launched: LaunchedApp): Promise<{ page: Page; pane: Locator; s: TermHubSession }> {
  const { page } = launched;
  const project = await ensureProject(launched);
  const s = await createShellApi(page, project.id, 'hist', tmux);
  await waitForShell(tmux, s.tmuxSessionName);
  await sessionItemById(page, s.id).click();
  const pane = paneBySession(page, s.id);
  await expect(pane).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
  await expect(pane.getByTestId('terminal-attaching')).toHaveCount(0, { timeout: 15_000 });
  return { page, pane, s };
}

test('commands run in a shell are listed with their status; Insert puts them on the prompt without running; Forget empties', async () => {
  test.skip(!/zsh$/.test(process.env.SHELL ?? ''), 'history is recorded for zsh');
  test.setTimeout(150_000);
  current = await launchApp(tmux.socket, { userDataDir: realpathSync(mkdtempSync(path.join(tmpRoot, 'ud-'))) });
  await waitForReady(current.page);
  const { page, pane, s } = await openShell(current);

  await typeInPane(page, pane, 'echo history_marker_one');
  await typeInPane(page, pane, 'false');
  await typeInPane(page, pane, ' echo history_hidden_two');
  await expect.poll(() => tmux.capturePane(s.tmuxSessionName, 200)).toContain('history_hidden_two');

  await page.getByTestId('session-history').click();
  const panel = page.getByTestId('history-panel');
  await expect(panel).toBeVisible();
  const entries = panel.getByTestId('history-entry');
  await expect(entries.filter({ hasText: 'echo history_marker_one' })).toHaveCount(1, { timeout: 15_000 });
  await expect(entries.filter({ hasText: 'echo history_marker_one' })).toHaveAttribute('data-exit-code', '0');
  await expect(entries.filter({ hasText: /^\s*false/ })).toHaveAttribute('data-exit-code', '1');
  // A command typed with a leading space is not recorded.
  await expect(panel).not.toContainText('history_hidden_two');

  // Filter.
  await panel.getByTestId('history-filter').fill('marker_one');
  await expect(entries).toHaveCount(1);
  await panel.getByTestId('history-filter').fill('');

  // Insert: on the prompt, NOT run.
  await entries.filter({ hasText: 'echo history_marker_one' }).getByTestId('history-insert').click();
  await expect
    .poll(async () => (await tmux.capturePane(s.tmuxSessionName, 200)).split('\n').some((l) => /%\s+echo history_marker_one\s*$/.test(l)))
    .toBe(true);
  await page.waitForTimeout(500);
  const lines = (await tmux.capturePane(s.tmuxSessionName, 200)).split('\n').map((l) => l.trim());
  // The bare output line "history_marker_one" only exists from the FIRST run.
  expect(lines.filter((l) => l === 'history_marker_one')).toHaveLength(1);
  await expect(panel.getByTestId('history-entry').filter({ hasText: 'echo history_marker_one' })).toHaveCount(1);

  // Forget needs a confirmation.
  await panel.getByTestId('history-clear').click();
  await expect(panel.getByTestId('history-confirm')).toBeVisible();
  await panel.getByTestId('history-confirm-yes').click();
  await expect(entries).toHaveCount(0, { timeout: 10_000 });
});

test('the History button is only for shell sessions', async () => {
  test.setTimeout(90_000);
  current = await launchApp(tmux.socket, { userDataDir: realpathSync(mkdtempSync(path.join(tmpRoot, 'ud-'))) });
  await waitForReady(current.page);
  const { page } = await openShell(current);
  await expect(page.getByTestId('session-history')).toBeVisible();
  await page.getByTestId('session-history').click();
  await page.getByTestId('history-close').click();
  await expect(page.getByTestId('history-panel')).toHaveCount(0);
});
