/**
 * Files dropped on a terminal: their quoted absolute paths are TYPED at the
 * prompt (like Terminal.app), never run. Real File objects with real paths
 * (a hidden <input type=file> filled by Playwright, then a real drop event on
 * the xterm container). Isolated tmux socket and user-data dir.
 */
import { expect, test } from '@playwright/test';
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchApp, shownTerminal, waitForReady, waitForShell, type LaunchedApp } from '../helpers/app';
import { quitAndWait } from '../helpers/projects';
import { ensureProject, sessionItemById } from '../helpers/sessions';
import { TmuxHelper, uniqueSocketName } from '../helpers/tmux';
import { createShellApi, paneBySession } from '../helpers/workspace';

let tmux: TmuxHelper;
let current: LaunchedApp | undefined;

test.afterEach(async () => {
  await quitAndWait(current).catch(() => undefined);
  current = undefined;
  await tmux.killServer();
});

test('dropping files on a terminal types their quoted paths at the prompt and runs nothing', async () => {
  tmux = new TmuxHelper(uniqueSocketName('termhub_e2edrop'));
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'termhub-e2e-drop-')));
  const tricky = path.join(root, `it's $HOME; touch PWNED.txt`);
  const plain = path.join(root, 'plain.txt');
  writeFileSync(tricky, 'x');
  writeFileSync(plain, 'y');

  current = await launchApp(tmux.socket, { userDataDir: path.join(root, 'ud') });
  const { page } = current;
  await waitForReady(page);
  const project = await ensureProject(current);
  const s = await createShellApi(page, project.id, 'Drop', tmux);
  await waitForShell(tmux, s.tmuxSessionName);
  await sessionItemById(page, s.id).click();
  const pane = paneBySession(page, s.id);
  await expect(pane).toHaveAttribute('data-pane-state', 'attached');
  await expect(pane.getByTestId('terminal-attaching')).toHaveCount(0);

  // Real File objects (with paths) from a file input, then a real drop.
  await page.evaluate(() => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.id = 'e2e-drop-files';
    input.style.display = 'none';
    document.body.appendChild(input);
  });
  await page.setInputFiles('#e2e-drop-files', [plain, tricky]);
  const terminal = shownTerminal(page);
  await terminal.evaluate((el) => {
    const input = document.getElementById('e2e-drop-files') as HTMLInputElement;
    const dt = new DataTransfer();
    for (const file of Array.from(input.files ?? [])) dt.items.add(file);
    const fire = (type: string): void => {
      el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
    };
    fire('dragenter');
    fire('dragover');
  });
  await expect(terminal).toHaveAttribute('data-drop-active', 'true');
  await expect(page.getByTestId('terminal-drop-hint')).toBeVisible();
  await terminal.evaluate((el) => {
    const input = document.getElementById('e2e-drop-files') as HTMLInputElement;
    const dt = new DataTransfer();
    for (const file of Array.from(input.files ?? [])) dt.items.add(file);
    el.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
  });
  await expect(terminal).toHaveAttribute('data-drop-active', 'false');

  // The prompt line holds both paths, the tricky one single-quoted; nothing ran.
  const expected = `${plain} '${tricky.replace(/'/g, `'\\''`)}'`;
  await expect
    .poll(async () => (await tmux.run(['capture-pane', '-p', '-J', '-t', s.tmuxSessionName])).stdout, { timeout: 5_000 })
    .toContain(expected);
  await page.waitForTimeout(500);
  // Still a single prompt line: the paste was not submitted (no second prompt, no output).
  const screen = (await tmux.run(['capture-pane', '-p', '-J', '-t', s.tmuxSessionName])).stdout.trimEnd().split('\n');
  expect(screen.filter((line) => line.includes('% ')).length, screen.join('\n')).toBe(1);
  const { existsSync } = await import('node:fs');
  expect(existsSync(path.join(root, 'PWNED.txt'))).toBe(false);

  // Pressing Enter now would run `<plain> '<tricky>'`: the user decides. Clear the line instead.
  await tmux.run(['send-keys', '-t', s.tmuxSessionName, 'C-u']);
});
