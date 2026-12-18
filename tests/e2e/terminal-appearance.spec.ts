/**
 * Settings lot 2: terminal appearance (themes, typography, cursor; Session >
 * Project > Global) and terminal behavior.
 *
 * Real, non-simulated: the built Electron app, real SQLite, real tmux on a
 * unique test socket per test, real shells. The product rule checked
 * throughout: an appearance change only updates xterm options — the SAME
 * terminal element, the SAME tmux control client and the SAME shell process
 * survive it, with their content and scrollback.
 *
 * Isolation: own tmux socket + own user-data dir per test (temp dirs);
 * afterEach kills only that test server. The only stub is the native save
 * dialog of the theme export (the file is written into the test's temp dir).
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AppearanceState, TerminalTheme } from '../../packages/shared/src/appearance';
import type { TermHubSession } from '../../packages/shared/src/ipc';
import { launchApp, waitForReady, waitForShell, type LaunchedApp } from '../helpers/app';
import { quitAndWait, unwrap } from '../helpers/projects';
import { callApi, ensureProject, sessionItemById } from '../helpers/sessions';
import { TmuxHelper, uniqueSocketName } from '../helpers/tmux';
import { createShellApi, paneBySession, paneRowLines, tmuxClients, typeInPane } from '../helpers/workspace';

let tmux: TmuxHelper;
let tmpRoot: string;
let userDataDir: string;
let current: LaunchedApp | undefined;

test.beforeAll(() => {
  tmpRoot = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'termhub-e2e-appearance-')));
});

test.beforeEach(async ({}, testInfo) => {
  tmux = new TmuxHelper(uniqueSocketName('termhub_e2eap'));
  userDataDir = realpathSync(mkdtempSync(path.join(tmpRoot, `ud-${testInfo.testId.slice(0, 8)}-`)));
});

test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus && current) {
    await testInfo.attach('app-logs.txt', { body: current.logs.join(''), contentType: 'text/plain' });
  }
  await quitAndWait(current).catch(() => undefined);
  current = undefined;
  await tmux.killServer();
});

test.afterAll(() => {
  if (tmpRoot) rmSync(tmpRoot, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function launch(): Promise<LaunchedApp> {
  current = await launchApp(tmux.socket, { userDataDir });
  await waitForReady(current.page);
  return current;
}

async function appearanceState(page: Page): Promise<AppearanceState> {
  return unwrap(await callApi<AppearanceState>(page, 'appearance', 'getState'), 'appearance.getState');
}

async function openFromSidebar(page: Page, x: TermHubSession): Promise<Locator> {
  await sessionItemById(page, x.id).click();
  const pane = paneBySession(page, x.id);
  await expect(pane).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
  await expect(pane.getByTestId('terminal-attaching')).toHaveCount(0, { timeout: 15_000 });
  return pane;
}

async function openAppearance(page: Page): Promise<void> {
  if (!(await page.getByTestId('view-settings').isVisible())) await page.getByTestId('nav-settings').click();
  await page.getByTestId('settings-nav-appearance').click();
  await expect(page.getByTestId('terminal-appearance-panel')).toBeVisible();
}

async function openTerminalSection(page: Page): Promise<void> {
  if (!(await page.getByTestId('view-settings').isVisible())) await page.getByTestId('nav-settings').click();
  await page.getByTestId('settings-nav-terminal').click();
  await expect(page.getByTestId('terminal-behavior-panel')).toBeVisible();
}

async function closeSettings(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Close settings (Esc)' }).click();
  await expect(page.getByTestId('view-settings')).toHaveCount(0);
}

async function behaviorSettings(page: Page): Promise<void> {
  await openTerminalSection(page);
  await page.getByTestId('behavior-scrollback').selectOption('25000');
  await page.getByTestId('behavior-scroll-sensitivity').selectOption('3');
  await page.getByTestId('behavior-smooth-scrolling').click();
  await page.getByTestId('behavior-copy-on-selection').click();
  await page.getByTestId('behavior-option-as-meta').click();
  await expect(page.getByTestId('behavior-option-as-meta')).toHaveAttribute('aria-checked', 'false');
  await expect
    .poll(async () => (await appearanceState(page)).behavior)
    .toEqual({ scrollback: 25_000, scrollSensitivity: 3, smoothScrolling: true, copyOnSelection: false, optionAsMeta: false });
  // Nothing is shown both as fixed and configurable.
  await expect(page.getByTestId('settings-terminal-defaults')).not.toContainText('Scrollback');
  await expect(page.getByTestId('settings-terminal-defaults')).not.toContainText('Option key');
}

/** Real mouse double click on the start of a terminal row (xterm's screen layer receives the events). */
async function dblclickRow(page: Page, row: Locator): Promise<void> {
  const box = await row.boundingBox();
  if (!box) throw new Error('terminal row has no box');
  await page.mouse.dblclick(box.x + 12, box.y + box.height / 2);
}

const themeCard = (page: Page, id: string): Locator =>
  page.locator(`[data-testid="theme-card"][data-theme-id="${id}"]`);

async function selectTheme(page: Page, id: string): Promise<void> {
  await themeCard(page, id).getByTestId('theme-card-select').click();
  await expect(themeCard(page, id)).toHaveAttribute('data-selected', 'true');
}

async function themeAction(page: Page, id: string, action: 'duplicate' | 'edit' | 'export' | 'delete'): Promise<void> {
  // Right after a dialog closed, its focus restore can dismiss a menu opened
  // in the same instant: open again until the item is clicked.
  await expect(async () => {
    if ((await page.getByTestId(`theme-action-${action}`).count()) === 0) {
      await themeCard(page, id).getByTestId('theme-card-menu').click();
    }
    await page.getByTestId(`theme-action-${action}`).click({ timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
}

/** Rendered colors / font of a pane's terminal (hidden live tabs included). */
async function paneLook(pane: Locator): Promise<{ background: string; foreground: string; fontSize: string; fontFamily: string }> {
  const background = await pane
    .getByTestId('terminal-host')
    .evaluate((el) => getComputedStyle(el as unknown as Element).backgroundColor);
  const rows = pane.getByTestId('terminal-container').locator('.xterm-rows');
  const { foreground, fontSize, fontFamily } = await rows.evaluate((el) => {
    const s = getComputedStyle(el as unknown as Element);
    return { foreground: s.color, fontSize: s.fontSize, fontFamily: s.fontFamily };
  });
  return { background, foreground, fontSize, fontFamily };
}

/** Tags the terminal element: the tag survives only if xterm / TerminalView is NOT recreated. */
async function tagTerminal(pane: Locator, tag: string): Promise<void> {
  await pane.getByTestId('terminal-container').evaluate((el, t) => {
    (el as unknown as { dataset: Record<string, string> }).dataset.e2eTag = t;
  }, tag);
}

async function terminalTag(pane: Locator): Promise<string | null> {
  return pane.getByTestId('terminal-container').getAttribute('data-e2e-tag');
}

/** First row shown after scrolling the view to the top of its scrollback (Cmd+Up), then back (Cmd+Down). */
async function topOfScrollback(page: Page, pane: Locator): Promise<string> {
  await pane.getByTestId('terminal-container').click();
  await page.keyboard.press('Meta+ArrowUp');
  const firstRow = (): Promise<string> =>
    pane
      .getByTestId('terminal-container')
      .locator('.xterm-rows > div')
      .first()
      .evaluate((e) => ((e as unknown as { textContent: string | null }).textContent ?? '').trim());
  await page.waitForTimeout(300);
  const row = await firstRow();
  await page.keyboard.press('Meta+ArrowDown');
  await page.waitForTimeout(200);
  return row;
}

interface Identity {
  clientId: string;
  clientPids: number[];
  panePid: number;
}

async function identity(pane: Locator, session: TermHubSession): Promise<Identity> {
  const clients = (await tmuxClients(tmux)).filter((c) => c.session === session.tmuxSessionName);
  return {
    clientId: (await pane.getAttribute('data-client-id')) ?? '',
    clientPids: clients.map((c) => c.pid).sort(),
    panePid: await tmux.panePid(session.tmuxSessionName),
  };
}

async function clientWidth(session: TermHubSession): Promise<number> {
  const clients = (await tmuxClients(tmux)).filter((c) => c.session === session.tmuxSessionName);
  expect(clients).toHaveLength(1);
  return clients[0]?.width ?? 0;
}

const RGB = {
  termhubBg: 'rgb(23, 23, 25)',
  termhubFg: 'rgb(244, 244, 245)',
  draculaBg: 'rgb(40, 42, 54)',
  draculaFg: 'rgb(248, 248, 242)',
  nordBg: 'rgb(46, 52, 64)',
  oneDarkBg: 'rgb(40, 44, 52)',
};

function themeFile(id: string, name: string, background = '#1E1E2E'): TerminalTheme {
  return {
    id,
    name,
    type: 'dark',
    version: 1,
    colors: {
      background,
      foreground: '#CDD6F4',
      cursor: '#F5E0DC',
      cursorAccent: '#1E1E2E',
      selectionBackground: '#45475A',
      ansi: [
        '#45475A', '#F38BA8', '#A6E3A1', '#F9E2AF', '#89B4FA', '#F5C2E7', '#94E2D5', '#BAC2DE',
        '#585B70', '#F38BA8', '#A6E3A1', '#F9E2AF', '#89B4FA', '#F5C2E7', '#94E2D5', '#A6ADC8',
      ],
    },
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test('theme and font changes apply live to the SAME terminal, client and process; settings persist after relaunch', async () => {
  test.setTimeout(150_000);
  const launched = await launch();
  const { page } = launched;
  const project = await ensureProject(launched);
  const s = await createShellApi(page, project.id, 'look', tmux);
  await waitForShell(tmux, s.tmuxSessionName);
  const pane = await openFromSidebar(page, s);

  // Content + scrollback in the view.
  await typeInPane(page, pane, "printf 'TH_MARK_%s\\n' A; seq 1 400");
  await expect.poll(async () => (await paneRowLines(pane)).some((l) => l.trim() === '400'), { timeout: 15_000 }).toBe(true);
  const historyTop = await topOfScrollback(page, pane);
  // The view holds history above the screen (400 lines > rows).
  expect(historyTop).not.toBe('400');
  expect((await paneRowLines(pane)).some((l) => l.trim() === '400')).toBe(true);

  // Default look = the original TermHub look.
  expect(await paneLook(pane)).toMatchObject({ background: RGB.termhubBg, foreground: RGB.termhubFg, fontSize: '13px' });
  await tagTerminal(pane, 'original');
  const before = await identity(pane, s);
  const widthBefore = await clientWidth(s);

  // Theme: Dracula (Global).
  await openAppearance(page);
  await expect(themeCard(page, 'termhub')).toHaveAttribute('data-selected', 'true');
  await selectTheme(page, 'dracula');
  await expect(page.getByTestId('terminal-appearance-preview')).toHaveAttribute('data-theme-id', 'dracula');
  await expect.poll(async () => (await paneLook(pane)).background).toBe(RGB.draculaBg);
  expect((await paneLook(pane)).foreground).toBe(RGB.draculaFg);

  // Font size 18: refit (fewer columns) without restarting anything.
  await page.getByTestId('appearance-font-size').selectOption('18');
  await expect.poll(async () => (await paneLook(pane)).fontSize).toBe('18px');
  await closeSettings(page);
  await expect.poll(() => clientWidth(s), { timeout: 10_000 }).toBeLessThan(widthBefore);

  // Same xterm element, same client, same shell; content and scrollback kept.
  expect(await terminalTag(pane)).toBe('original');
  expect(await identity(pane, s)).toEqual(before);
  expect(await tmux.hasSession(s.tmuxSessionName)).toBe(true);
  // Same top of the scrollback: nothing was cleared or reset.
  expect(await topOfScrollback(page, pane)).toBe(historyTop);
  expect(await tmux.capturePane(s.tmuxSessionName, 1000)).toContain('TH_MARK_A');
  // The shell still works in the same terminal.
  await typeInPane(page, pane, "printf 'TH_MARK_%s\\n' B");
  await expect.poll(async () => (await paneRowLines(pane)).some((l) => l.includes('TH_MARK_B'))).toBe(true);

  // Copy on selection is on by default: a mouse selection is copied and announced.
  const { app } = launched;
  const savedClipboard = await app.evaluate(({ clipboard }) => clipboard.readText());
  const markRow = pane.getByTestId('terminal-container').locator('.xterm-rows > div', { hasText: /^\s*TH_MARK_B\s*$/ });
  const sentinel = 'termhub-e2e-clipboard-sentinel';
  try {
    await app.evaluate(({ clipboard }, t) => clipboard.writeText(t), sentinel);
    await dblclickRow(page, markRow);
    await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe('TH_MARK_B');
    await expect(pane.getByTestId('terminal-copied')).toHaveAttribute('data-length', '9');
    await expect(pane.getByTestId('terminal-copied')).toContainText('Copied 9 characters');
    await expect(pane.getByTestId('terminal-copied')).toHaveCount(0, { timeout: 5000 });

    // Behavior settings (global) — persisted; copy on selection is switched off.
    await app.evaluate(({ clipboard }, t) => clipboard.writeText(t), sentinel);
    await behaviorSettings(page);
    await closeSettings(page);

    // Off: the same mouse selection copies nothing and shows no notice.
    await dblclickRow(page, markRow);
    await page.waitForTimeout(300);
    expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe(sentinel);
    await expect(pane.getByTestId('terminal-copied')).toHaveCount(0);
  } finally {
    await app.evaluate(({ clipboard }, t) => clipboard.writeText(t), savedClipboard);
  }
  expect(await identity(pane, s)).toEqual(before);

  // Quit completely and relaunch: same tmux session, same shell, same look.
  await quitAndWait(current);
  current = undefined;
  expect(await tmux.hasSession(s.tmuxSessionName)).toBe(true);
  expect(await tmux.panePid(s.tmuxSessionName)).toBe(before.panePid);

  const relaunched = await launch();
  const page2 = relaunched.page;
  const state = await appearanceState(page2);
  expect(state.global).toMatchObject({ themeId: 'dracula', fontSize: 18 });
  expect(state.behavior.optionAsMeta).toBe(false);
  const pane2 = paneBySession(page2, s.id);
  await expect(pane2).toHaveAttribute('data-pane-state', 'attached', { timeout: 20_000 });
  await expect.poll(async () => (await paneLook(pane2)).background, { timeout: 10_000 }).toBe(RGB.draculaBg);
  expect((await paneLook(pane2)).fontSize).toBe('18px');
  expect(await tmux.panePid(s.tmuxSessionName)).toBe(before.panePid);

  await openAppearance(page2);
  await expect(themeCard(page2, 'dracula')).toHaveAttribute('data-selected', 'true');
  await expect(page2.getByTestId('appearance-font-size')).toHaveValue('18');
  await openTerminalSection(page2);
  await expect(page2.getByTestId('behavior-scrollback')).toHaveValue('25000');
  await expect(page2.getByTestId('behavior-copy-on-selection')).toHaveAttribute('aria-checked', 'false');
  await expect(page2.getByTestId('behavior-smooth-scrolling')).toHaveAttribute('aria-checked', 'true');
  await expect(page2.getByTestId('behavior-option-as-meta')).toHaveAttribute('aria-checked', 'false');
});

test('project and session overrides resolve per property; "Use inherited" and "Reset all overrides" restore inheritance', async () => {
  test.setTimeout(120_000);
  const launched = await launch();
  const { page } = launched;
  const project = await ensureProject(launched);
  const a = await createShellApi(page, project.id, 'alpha', tmux);
  const b = await createShellApi(page, project.id, 'beta', tmux);
  await waitForShell(tmux, a.tmuxSessionName);
  await waitForShell(tmux, b.tmuxSessionName);
  const paneA = await openFromSidebar(page, a);
  const paneB = await openFromSidebar(page, b);
  await tagTerminal(paneA, 'a');
  await tagTerminal(paneB, 'b');
  const idA = await identity(paneA, a);
  const idB = await identity(paneB, b);

  // Project scope: theme Nord.
  await openAppearance(page);
  await page.getByTestId('appearance-scope-select').selectOption(`project:${project.id}`);
  await expect(page.getByTestId('terminal-appearance-panel')).toHaveAttribute('data-scope', 'project');
  await expect(page.getByTestId('appearance-inherited-themeId')).toContainText('Inherited from Global: TermHub');
  await selectTheme(page, 'nord');
  await expect(page.getByTestId('appearance-reset-themeId')).toBeVisible();

  // Session scope (from the session menu): font size 16 for alpha only.
  await closeSettings(page);
  await sessionItemById(page, a.id).hover();
  await sessionItemById(page, a.id).getByTestId('session-menu-trigger').click();
  await page.getByTestId('session-action-appearance').click();
  await expect(page.getByTestId('settings-section')).toHaveAttribute('data-section', 'appearance');
  await expect(page.getByTestId('appearance-scope-select')).toHaveValue(`session:${a.id}`);
  await expect(page.getByTestId('appearance-inherited-themeId')).toContainText('Inherited from Project: Nord');
  await page.getByTestId('appearance-font-size').selectOption('16');
  await expect(page.getByTestId('appearance-control-fontSize')).toHaveAttribute('data-source', 'session');

  let state = await appearanceState(page);
  expect(state.global.themeId).toBe('termhub');
  expect(state.projectOverrides[project.id]).toEqual({ themeId: 'nord' });
  expect(state.sessionOverrides[a.id]).toEqual({ fontSize: 16 });

  // Per property: alpha = Nord (project) + 16 px (session); beta = Nord + 13 px (global).
  await expect.poll(async () => paneLook(paneA)).toMatchObject({ background: RGB.nordBg, fontSize: '16px' });
  await expect.poll(async () => paneLook(paneB)).toMatchObject({ background: RGB.nordBg, fontSize: '13px' });

  // A global change does not overwrite the overrides.
  await page.getByTestId('appearance-scope-select').selectOption('global');
  await selectTheme(page, 'dracula');
  await page.getByTestId('appearance-font-size').selectOption('14');
  await expect.poll(async () => paneLook(paneA)).toMatchObject({ background: RGB.nordBg, fontSize: '16px' });
  await expect.poll(async () => paneLook(paneB)).toMatchObject({ background: RGB.nordBg, fontSize: '14px' });

  // "Use inherited" on the session's font size: back to the global 14 px.
  await page.getByTestId('appearance-scope-select').selectOption(`session:${a.id}`);
  await page.getByTestId('appearance-reset-fontSize').click();
  await expect(page.getByTestId('appearance-inherited-fontSize')).toContainText('Inherited from Global: 14 px');
  await expect.poll(async () => paneLook(paneA)).toMatchObject({ background: RGB.nordBg, fontSize: '14px' });
  state = await appearanceState(page);
  expect(state.sessionOverrides[a.id]).toBeUndefined();

  // "Reset all overrides" of the project (confirmed): both sessions follow Global (Dracula).
  await page.getByTestId('appearance-scope-select').selectOption(`project:${project.id}`);
  await page.getByTestId('appearance-reset-all').click();
  await page.getByTestId('reset-overrides-cancel').click();
  expect((await appearanceState(page)).projectOverrides[project.id]).toEqual({ themeId: 'nord' });
  await page.getByTestId('appearance-reset-all').click();
  await page.getByTestId('reset-overrides-confirm').click();
  await expect(page.getByTestId('appearance-reset-all')).toBeDisabled();
  await expect.poll(async () => (await paneLook(paneA)).background).toBe(RGB.draculaBg);
  await expect.poll(async () => (await paneLook(paneB)).background).toBe(RGB.draculaBg);
  expect((await appearanceState(page)).projectOverrides[project.id]).toBeUndefined();

  // Nothing was recreated.
  expect(await terminalTag(paneA)).toBe('a');
  expect(await terminalTag(paneB)).toBe('b');
  expect(await identity(paneA, a)).toEqual(idA);
  expect(await identity(paneB, b)).toEqual(idB);
});

test('custom themes: duplicate, edit, save, delete with replacement, import (valid, colliding, invalid), export', async () => {
  test.setTimeout(120_000);
  const launched = await launch();
  const { page, app } = launched;
  const project = await ensureProject(launched);
  const s = await createShellApi(page, project.id, 'themes', tmux);
  await waitForShell(tmux, s.tmuxSessionName);
  const pane = await openFromSidebar(page, s);
  await tagTerminal(pane, 'themes');
  const id0 = await identity(pane, s);

  await openAppearance(page);
  // Built-ins: no Edit / Delete.
  await themeCard(page, 'dracula').getByTestId('theme-card-menu').click();
  await expect(page.getByTestId('theme-action-duplicate')).toBeVisible();
  await expect(page.getByTestId('theme-action-edit')).toHaveCount(0);
  await expect(page.getByTestId('theme-action-delete')).toHaveCount(0);
  // Escape closes the menu only, not Settings.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('theme-action-duplicate')).toHaveCount(0);
  await expect(page.getByTestId('view-settings')).toBeVisible();

  // Duplicate Dracula -> edit name + background -> Restore original -> edit again -> save.
  await themeAction(page, 'dracula', 'duplicate');
  const editor = page.getByTestId('theme-editor-dialog');
  await expect(editor).toBeVisible();
  await expect(page.getByTestId('theme-editor-name')).toHaveValue('Dracula Copy');
  await page.getByTestId('theme-editor-name').fill('My Night');
  await page.getByTestId('theme-editor-color-background-hex').fill('#101820');
  await expect(page.getByTestId('theme-editor-preview')).toHaveCSS('background-color', 'rgb(16, 24, 32)');
  await page.getByTestId('theme-editor-restore').click();
  await expect(page.getByTestId('theme-editor-name')).toHaveValue('Dracula Copy');
  await expect(page.getByTestId('theme-editor-color-background-hex')).toHaveValue('#282A36');
  await page.getByTestId('theme-editor-name').fill('My Night');
  await page.getByTestId('theme-editor-color-background-hex').fill('#101820');
  // An invalid HEX value blocks saving.
  await page.getByTestId('theme-editor-color-foreground-hex').fill('#12');
  await page.getByTestId('theme-editor-save').click();
  await expect(page.getByTestId('theme-editor-errors')).toContainText('Foreground');
  await page.getByTestId('theme-editor-color-foreground-hex').fill('#F8F8F2');
  await page.getByTestId('theme-editor-save').click();
  await expect(editor).toHaveCount(0);

  let state = await appearanceState(page);
  const custom = state.customThemes.find((t) => t.id === 'my-night');
  expect(custom).toMatchObject({ name: 'My Night', colors: { background: '#101820' } });
  // The built-in is unchanged.
  await expect(themeCard(page, 'dracula')).toBeVisible();

  // Use it, then edit it (explicit replace): the live terminal follows.
  await selectTheme(page, 'my-night');
  await expect.poll(async () => (await paneLook(pane)).background).toBe('rgb(16, 24, 32)');
  await themeAction(page, 'my-night', 'edit');
  await page.getByTestId('theme-editor-color-background-hex').fill('#203040');
  await page.getByTestId('theme-editor-save').click();
  await expect(page.getByTestId('theme-editor-dialog')).toHaveCount(0);
  await expect.poll(async () => (await paneLook(pane)).background).toBe('rgb(32, 48, 64)');
  state = await appearanceState(page);
  expect(state.customThemes.filter((t) => t.id === 'my-night')).toHaveLength(1);

  // Export (stubbed native save dialog -> a file in the test's temp dir).
  const exportPath = path.join(userDataDir, 'exported-theme.json');
  await app.evaluate(({ dialog }, p) => {
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: p })) as typeof dialog.showSaveDialog;
  }, exportPath);
  await themeAction(page, 'my-night', 'export');
  await expect(page.getByTestId('appearance-notice')).toContainText('exported-theme.json');
  const exported = JSON.parse(readFileSync(exportPath, 'utf8')) as TerminalTheme;
  expect(exported).toMatchObject({ id: 'my-night', name: 'My Night', version: 1, colors: { background: '#203040' } });

  // Delete the theme in use: the replacement is asked; cancel changes nothing.
  await themeAction(page, 'my-night', 'delete');
  await expect(page.getByTestId('delete-theme-dialog')).toContainText('global appearance');
  await page.getByTestId('delete-theme-cancel').click();
  expect((await appearanceState(page)).customThemes.map((t) => t.id)).toContain('my-night');
  await themeAction(page, 'my-night', 'delete');
  await page.getByTestId('delete-theme-replacement').selectOption('one-dark');
  await page.getByTestId('delete-theme-confirm').click();
  await expect(themeCard(page, 'my-night')).toHaveCount(0);
  state = await appearanceState(page);
  expect(state.customThemes.map((t) => t.id)).not.toContain('my-night');
  expect(state.global.themeId).toBe('one-dark');
  await expect.poll(async () => (await paneLook(pane)).background).toBe(RGB.oneDarkBg);

  // Import a valid file: preview, then import.
  const valid = path.join(userDataDir, 'catppuccin.json');
  writeFileSync(valid, JSON.stringify(themeFile('catppuccin', 'Catppuccin'), null, 2));
  await page.getByTestId('theme-import-input').setInputFiles(valid);
  const importDialog = page.getByTestId('import-theme-dialog');
  await expect(importDialog).toHaveAttribute('data-valid', 'true');
  await expect(page.getByTestId('import-theme-preview')).toHaveCSS('background-color', 'rgb(30, 30, 46)');
  // Cancel: nothing saved.
  await page.getByTestId('import-theme-cancel').click();
  expect((await appearanceState(page)).customThemes.map((t) => t.id)).not.toContain('catppuccin');
  await page.getByTestId('theme-import-input').setInputFiles(valid);
  await page.getByTestId('import-theme-confirm').click();
  await expect(themeCard(page, 'catppuccin')).toBeVisible();

  // Importing the same id again never overwrites: a new id is proposed.
  const colliding = path.join(userDataDir, 'catppuccin-2.json');
  writeFileSync(colliding, JSON.stringify(themeFile('catppuccin', 'Catppuccin Bis', '#000000')));
  await page.getByTestId('theme-import-input').setInputFiles(colliding);
  await expect(page.getByTestId('import-theme-renamed')).toBeVisible();
  await expect(page.getByTestId('import-theme-id')).toHaveText('catppuccin-2');
  await page.getByTestId('import-theme-confirm').click();
  await expect(themeCard(page, 'catppuccin-2')).toBeVisible();
  state = await appearanceState(page);
  expect(state.customThemes.find((t) => t.id === 'catppuccin')?.colors.background).toBe('#1E1E2E');

  // Invalid files are rejected and change nothing.
  const before = JSON.stringify(await appearanceState(page));
  const invalidFiles: Array<[string, string]> = [
    ['not-json.json', '{ nope'],
    ['bad-color.json', JSON.stringify({ ...themeFile('bad', 'Bad'), colors: { ...themeFile('bad', 'Bad').colors, background: 'red' } })],
    ['extra-key.json', JSON.stringify({ ...themeFile('evil', 'Evil'), command: 'touch /tmp/pwned' })],
    ['too-big.json', ' '.repeat(17 * 1024)],
  ];
  for (const [name, content] of invalidFiles) {
    const file = path.join(userDataDir, name);
    writeFileSync(file, content);
    await page.getByTestId('theme-import-input').setInputFiles(file);
    await expect(importDialog, name).toHaveAttribute('data-valid', 'false');
    await expect(page.getByTestId('import-theme-errors'), name).not.toBeEmpty();
    await expect(page.getByTestId('import-theme-confirm')).toHaveCount(0);
    await page.getByTestId('import-theme-cancel').click();
    await expect(importDialog).toHaveCount(0);
  }
  expect(JSON.stringify(await appearanceState(page))).toBe(before);

  // The terminal went through all of it untouched.
  expect(await terminalTag(pane)).toBe('themes');
  expect(await identity(pane, s)).toEqual(id0);
});
