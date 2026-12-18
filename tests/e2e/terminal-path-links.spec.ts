/**
 * Cmd+click on a file path printed in the terminal.
 *
 * Real: built Electron app, real tmux (unique test socket), a real shell that
 * prints the paths. Only the two native "open" calls of Main are stubbed (to
 * record what would have been opened); nothing is ever really opened.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { chmodSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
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
  tmpRoot = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'termhub-e2e-pathlinks-')));
});
test.beforeEach(() => {
  tmux = new TmuxHelper(uniqueSocketName('termhub_e2epl'));
});
test.afterEach(async () => {
  await quitAndWait(current).catch(() => undefined);
  current = undefined;
  await tmux.killServer();
});
test.afterAll(() => {
  if (tmpRoot) rmSync(tmpRoot, { recursive: true, force: true });
});

async function openPane(launched: LaunchedApp): Promise<{ page: Page; pane: Locator; s: TermHubSession }> {
  const { page } = launched;
  const project = await ensureProject(launched);
  const s = await createShellApi(page, project.id, 'links', tmux);
  await waitForShell(tmux, s.tmuxSessionName);
  await sessionItemById(page, s.id).click();
  const pane = paneBySession(page, s.id);
  await expect(pane).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
  await expect(pane.getByTestId('terminal-attaching')).toHaveCount(0, { timeout: 15_000 });
  return { page, pane, s };
}

/** Records the native calls instead of performing them. */
async function stubNative(launched: LaunchedApp): Promise<void> {
  await launched.app.evaluate(({ shell }) => {
    const calls: Array<[string, string]> = [];
    (globalThis as { __pathCalls?: typeof calls }).__pathCalls = calls;
    Object.defineProperty(shell, 'openPath', { configurable: true, value: async (p: string) => (calls.push(['open', p]), '') });
    Object.defineProperty(shell, 'showItemInFolder', { configurable: true, value: (p: string) => void calls.push(['reveal', p]) });
  });
}
const nativeCalls = (launched: LaunchedApp): Promise<Array<[string, string]>> =>
  launched.app.evaluate(() => (globalThis as { __pathCalls?: Array<[string, string]> }).__pathCalls ?? []);

/** Cmd+click on the first characters of the row containing `text`. */
async function cmdClickRow(page: Page, pane: Locator, text: string | RegExp, offset = 12): Promise<void> {
  const row = pane.getByTestId('terminal-container').locator('.xterm-rows > div', { hasText: text }).first();
  const box = await row.boundingBox();
  if (!box) throw new Error('row has no box');
  await page.mouse.move(box.x + offset, box.y + box.height / 2);
  await page.keyboard.down('Meta');
  await page.mouse.click(box.x + offset, box.y + box.height / 2);
  await page.keyboard.up('Meta');
}

test('Cmd+click opens a file, reveals anything that could run, reports missing files; a plain click does nothing', async () => {
  test.setTimeout(120_000);
  const sql = path.join(tmpRoot, 'verif_encaissement.sql');
  const script = path.join(tmpRoot, 'run_me.sh');
  writeFileSync(sql, 'select 1;\n');
  writeFileSync(script, 'echo hi\n');
  chmodSync(script, 0o755);
  const missing = path.join(tmpRoot, 'does_not_exist.txt');

  current = await launchApp(tmux.socket, { userDataDir: realpathSync(mkdtempSync(path.join(tmpRoot, 'ud-'))) });
  await waitForReady(current.page);
  await stubNative(current);
  const { page, pane } = await openPane(current);
  await typeInPane(page, pane, `clear; printf 'A %s\\nB %s\\nC %s\\n' '${sql}' '${script}' '${missing}'`);
  await expect(pane.getByTestId('terminal-container').locator('.xterm-rows > div', { hasText: /^C \// })).toHaveCount(1);

  // A plain click (no Cmd) never opens anything.
  const row = pane.getByTestId('terminal-container').locator('.xterm-rows > div', { hasText: /^A / }).first();
  const box = await row.boundingBox();
  await page.mouse.click(box!.x + 40, box!.y + box!.height / 2);
  await page.waitForTimeout(300);
  expect(await nativeCalls(current)).toEqual([]);

  await cmdClickRow(page, pane, /^A /, 40);
  await expect.poll(() => nativeCalls(current!)).toEqual([['open', sql]]);

  await cmdClickRow(page, pane, /^B /, 40);
  await expect.poll(() => nativeCalls(current!)).toEqual([['open', sql], ['reveal', script]]);
  await expect(pane.getByTestId('terminal-path-notice')).toContainText('could run code');

  await cmdClickRow(page, pane, /^C /, 40);
  await expect(pane.getByTestId('terminal-path-notice')).toContainText('File not found');
  expect((await nativeCalls(current)).length).toBe(2);
});

test('a path wrapped over several terminal rows is one link', async () => {
  test.setTimeout(120_000);
  const dir = path.join(tmpRoot, 'wrapped-' + 'd'.repeat(60), 'e'.repeat(60), 'f'.repeat(60));
  const file = path.join(dir, 'file.txt');
  current = await launchApp(tmux.socket, { userDataDir: realpathSync(mkdtempSync(path.join(tmpRoot, 'ud-'))) });
  await waitForReady(current.page);
  await stubNative(current);
  const { page, pane } = await openPane(current);
  await typeInPane(page, pane, `clear; mkdir -p '${dir}' && echo hi > '${file}' && printf 'X %s\\n' '${file}'`);
  // The command line itself also contains the path: wait for the printed output row.
  await expect(pane.getByTestId('terminal-container').locator('.xterm-rows > div', { hasText: /^X \// })).toHaveCount(1);
  // Click on the LAST row of the wrapped path.
  await cmdClickRow(page, pane, 'file.txt', 20);
  await expect.poll(() => nativeCalls(current!)).toEqual([['open', file]]);
});
