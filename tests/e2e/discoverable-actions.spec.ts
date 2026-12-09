/**
 * Settings lot 5 follow-up — discoverable actions (docs/SETTINGS_PLAN.md).
 *
 * 1. Native menu bar: every app action has an item (stable id, NO accelerator
 *    except Close Pane / Close Window / Quit) that runs the shortcut's code
 *    path: Split Right / Down, New Tab, Next / Previous Tab, Move Focus,
 *    Command Palette, Settings, Help > Keyboard Shortcuts, Find, Clear. An
 *    item is a no-op while a dialog (the palette) is open, like its shortcut.
 * 2. Terminal right-click menu: Split Right / Down, New Tab, Close Pane
 *    (detach only); tab bar Split buttons, disabled at MAX_PANES_PER_TAB with
 *    the reason in their tooltip; command palette commands (Split down, New
 *    tab, Previous tab, Find in terminal).
 * 3. Project view "Open" follows Settings > Workspace & Sessions > Open
 *    sessions in; ⌥-click does the other one.
 *
 * Every test checks that the tmux sessions are never stopped by these actions
 * (closing a pane only detaches its client).
 *
 * Real: the built Electron app, SQLite, tmux on a unique test socket, login
 * shells. Isolation: unique tmux socket per test, one temp userData per test;
 * afterEach kills only that test server. The real `termhub` socket is never used.
 */
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { TermHubSession } from '../../packages/shared/src/ipc';
import type { WorkspacePreferences } from '../../packages/shared/src/workspace-preferences';
import { launchApp, waitForReady, waitForShell, type LaunchedApp } from '../helpers/app';
import { projectItem, quitAndWait, unwrap } from '../helpers/projects';
import { callApi, ensureProject, sessionItemById } from '../helpers/sessions';
import { TmuxHelper, uniqueSocketName } from '../helpers/tmux';
import {
  activePane,
  activeTab,
  createShellApi,
  expectClientCounts,
  focusPane,
  menuItemInfo,
  paneBySession,
  paneInfos,
  panes,
  pickInPicker,
  tabIds,
  tabs,
  tmuxClients,
} from '../helpers/workspace';

let tmux: TmuxHelper;
let tmpRoot: string;
let userDataDir: string;
let current: LaunchedApp | undefined;

test.beforeAll(() => {
  tmpRoot = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'termhub-e2e-discover-')));
});

test.beforeEach(async ({}, testInfo) => {
  tmux = new TmuxHelper(uniqueSocketName('termhub_e2e_disc'));
  userDataDir = realpathSync(mkdtempSync(path.join(tmpRoot, `ud-${testInfo.testId.slice(0, 8)}-`)));
});

test.afterEach(async ({}, testInfo) => {
  if (current && testInfo.status !== testInfo.expectedStatus) {
    await testInfo.attach('app-logs.txt', { body: current.logs.join(''), contentType: 'text/plain' });
    const clients = await tmuxClients(tmux).catch((e) => String(e));
    await testInfo.attach('tmux-clients.json', { body: JSON.stringify(clients, null, 2), contentType: 'application/json' });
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

const tmuxOf = (s: TermHubSession): string => s.tmuxSessionName;

async function setup(names: string[]): Promise<{ launched: LaunchedApp; page: Page; s: TermHubSession[] }> {
  current = await launchApp(tmux.socket, { userDataDir });
  await waitForReady(current.page);
  const project = await ensureProject(current);
  const s: TermHubSession[] = [];
  for (const name of names) s.push(await createShellApi(current.page, project.id, name, tmux));
  for (const x of s) await waitForShell(tmux, tmuxOf(x));
  await expect(tabs(current.page)).toHaveCount(0);
  return { launched: current, page: current.page, s };
}

/** Clicks a native menu item by id, as the user would from the menu bar. */
async function clickMenu(app: ElectronApplication, id: string): Promise<void> {
  const found = await app.evaluate(({ Menu }, itemId) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById(itemId);
    if (!item) return false;
    item.click();
    return true;
  }, id);
  expect(found, `native menu item "${id}" should exist`).toBe(true);
}

async function openFromSidebar(page: Page, x: TermHubSession): Promise<Locator> {
  await sessionItemById(page, x.id).getByRole('button').first().click();
  const pane = paneBySession(page, x.id);
  await expect(pane).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
  await expect(pane.getByTestId('terminal-attaching')).toHaveCount(0, { timeout: 15_000 });
  return pane;
}

async function rightClickTerminal(page: Page, x: TermHubSession): Promise<void> {
  await paneBySession(page, x.id).getByTestId('terminal-container').click({ button: 'right' });
  await expect(page.getByTestId('terminal-context-menu')).toBeVisible();
}

async function paletteRun(page: Page, query: string, id: string): Promise<void> {
  await page.keyboard.press('Meta+k');
  const palette = page.getByTestId('command-palette');
  await expect(palette).toBeVisible();
  await page.getByTestId('command-palette-input').fill(query);
  const item = page.locator(`[data-testid="command-palette-item"][data-kind="action"][data-id="${id}"]`);
  await expect(item).toBeVisible();
  await item.click();
  await expect(palette).toBeHidden();
}

async function expectAllSessionsAlive(s: TermHubSession[]): Promise<void> {
  expect((await tmux.listSessions()).sort()).toEqual(s.map(tmuxOf).sort());
}

const RENDERER_MENU_ITEMS = [
  'menu-settings',
  'menu-new-session',
  'menu-new-project',
  'menu-new-tab',
  'menu-find',
  'menu-clear-terminal',
  'menu-palette',
  'menu-split-right',
  'menu-split-down',
  'menu-next-tab',
  'menu-previous-tab',
  'menu-focus-pane-left',
  'menu-focus-pane-right',
  'menu-focus-pane-up',
  'menu-focus-pane-down',
  'menu-keyboard-shortcuts',
];

// ---------------------------------------------------------------------------
// 1. Native menu bar
// ---------------------------------------------------------------------------

test('native menu: split, tabs, focus, palette, settings and shortcuts run the shortcut code path; no-op under a dialog', async () => {
  test.setTimeout(120_000);
  const { launched, page, s } = await setup(['A', 'B']);
  const [a, b] = s as [TermHubSession, TermHubSession];
  const { app } = launched;

  // Renderer-owned items declare no accelerator; ⌘W / ⌘Q are unchanged.
  for (const id of RENDERER_MENU_ITEMS) {
    const info = await menuItemInfo(app, id);
    expect(info, id).not.toBeNull();
    expect(info?.accelerator ?? '', id).toBe('');
  }
  expect((await menuItemInfo(app, 'close-pane'))?.accelerator).toMatch(/^(CmdOrCtrl|CommandOrControl)\+W$/);
  expect((await menuItemInfo(app, 'quit'))?.accelerator).toMatch(/^(CmdOrCtrl|CommandOrControl)\+Q$/);

  await openFromSidebar(page, a);
  await expect(tabs(page)).toHaveCount(1);

  // View > Split Right: the active pane is split side by side; the new pane is empty (picker).
  await clickMenu(app, 'menu-split-right');
  await expect(panes(page)).toHaveCount(2);
  await expect(activePane(page)).toHaveAttribute('data-pane-state', 'empty');
  await pickInPicker(page, b.id);
  {
    const [left, right] = await paneInfos(page);
    expect(left?.sessionId).toBe(a.id);
    expect(right?.sessionId).toBe(b.id);
    expect(Math.abs((left?.height ?? 0) - (right?.height ?? 0))).toBeLessThan(2);
  }

  // View > Move Focus > Pane on the Left / Right.
  await clickMenu(app, 'menu-focus-pane-left');
  await expect(paneBySession(page, a.id)).toHaveAttribute('data-active', 'true');
  await clickMenu(app, 'menu-focus-pane-right');
  await expect(paneBySession(page, b.id)).toHaveAttribute('data-active', 'true');

  // View > Split Down: B is split top / bottom.
  await clickMenu(app, 'menu-split-down');
  await expect(panes(page)).toHaveCount(3);
  {
    const infos = await paneInfos(page);
    const bInfo = infos.find((p) => p.sessionId === b.id);
    const empty = infos.find((p) => p.state === 'empty');
    expect(empty?.active).toBe(true);
    expect(Math.abs((bInfo?.width ?? 0) - (empty?.width ?? 0))).toBeLessThan(2);
    expect(bInfo?.height ?? 0).toBeLessThan((infos.find((p) => p.sessionId === a.id)?.height ?? 0) * 0.75);
  }

  // File > New Tab, then View > Previous / Next Tab.
  await clickMenu(app, 'menu-new-tab');
  await expect(tabs(page)).toHaveCount(2);
  const [t1, t2] = await tabIds(page);
  await expect(activeTab(page)).toHaveAttribute('data-tab-id', t2!);
  await clickMenu(app, 'menu-previous-tab');
  await expect(activeTab(page)).toHaveAttribute('data-tab-id', t1!);
  await clickMenu(app, 'menu-next-tab');
  await expect(activeTab(page)).toHaveAttribute('data-tab-id', t2!);

  // View > Command Palette…; while it is open the other items are no-ops (like their shortcuts).
  await clickMenu(app, 'menu-palette');
  await expect(page.getByTestId('command-palette')).toBeVisible();
  await clickMenu(app, 'menu-new-tab');
  await clickMenu(app, 'menu-split-right');
  await page.waitForTimeout(300);
  await expect(tabs(page)).toHaveCount(2);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('command-palette')).toBeHidden();
  await expect(tabs(page)).toHaveCount(2);

  // Help > Keyboard Shortcuts: Settings on the Shortcuts section.
  await clickMenu(app, 'menu-keyboard-shortcuts');
  await expect(page.getByTestId('view-settings')).toBeVisible();
  await expect(page.getByTestId('settings-section')).toHaveAttribute('data-section', 'shortcuts');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('view-settings')).toHaveCount(0);

  // TermHub > Settings…
  await clickMenu(app, 'menu-settings');
  await expect(page.getByTestId('view-settings')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('view-settings')).toHaveCount(0);

  // Edit > Find… on the active pane of the first tab.
  await clickMenu(app, 'menu-previous-tab');
  await expect(activeTab(page)).toHaveAttribute('data-tab-id', t1!);
  await focusPane(paneBySession(page, a.id));
  await clickMenu(app, 'menu-find');
  await expect(paneBySession(page, a.id).getByTestId('terminal-search')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('terminal-search')).toBeHidden();

  // Nothing was stopped: both sessions alive, one client each.
  await expectAllSessionsAlive(s);
  await expectClientCounts(tmux, { [tmuxOf(a)]: 1, [tmuxOf(b)]: 1 });
  expect(launched.logs.join('')).not.toContain('[renderer:pageerror]');
});

// ---------------------------------------------------------------------------
// 2. Context menu, tab bar split buttons, palette commands
// ---------------------------------------------------------------------------

test('terminal context menu, tab bar split buttons (disabled at 4 panes) and palette commands', async () => {
  test.setTimeout(150_000);
  const { launched, page, s } = await setup(['A', 'B', 'C']);
  const [a, b, c] = s as [TermHubSession, TermHubSession, TermHubSession];

  await openFromSidebar(page, a);
  const splitRight = page.getByTestId('split-right-btn');
  const splitDown = page.getByTestId('split-down-btn');
  await expect(splitRight).toBeEnabled();
  await expect(splitRight).toHaveAttribute('title', 'Split right (⌘D)');
  await expect(splitDown).toHaveAttribute('title', 'Split down (⇧⌘D)');

  // Context menu: Split right on A.
  await rightClickTerminal(page, a);
  await expect(page.getByTestId('terminal-menu-split-right')).toContainText('⌘D');
  await page.getByTestId('terminal-menu-split-right').click();
  await expect(page.getByTestId('terminal-context-menu')).toBeHidden();
  await expect(panes(page)).toHaveCount(2);
  await pickInPicker(page, b.id);

  // Context menu: Split down on B.
  await rightClickTerminal(page, b);
  await page.getByTestId('terminal-menu-split-down').click();
  await expect(panes(page)).toHaveCount(3);
  await pickInPicker(page, c.id);

  // Tab bar: Split right → 4 panes, then both buttons are disabled with the reason.
  await splitRight.click();
  await expect(panes(page)).toHaveCount(4);
  await expect(splitRight).toBeDisabled();
  await expect(splitDown).toBeDisabled();
  await expect(splitRight).toHaveAttribute('title', /4 panes \(the maximum\)/);
  await expect(page.getByTestId('split-controls').locator('span').first()).toHaveAttribute('title', /4 panes/);
  // ⌘D-equivalent at the limit: still 4 panes (refused, nothing else happens).
  await rightClickTerminal(page, a);
  await page.getByTestId('terminal-menu-split-right').click();
  await expect(page.getByTestId('error-banner')).toHaveAttribute('data-error-code', 'PANE_LIMIT');
  await expect(panes(page)).toHaveCount(4);
  await page.getByTestId('error-banner').getByRole('button', { name: 'Dismiss error' }).click();

  // Context menu: Close pane on B (detach only: tmux alive, no client).
  await rightClickTerminal(page, b);
  await page.getByTestId('terminal-menu-close-pane').click();
  await expect(panes(page)).toHaveCount(3);
  await expect(paneBySession(page, b.id)).toHaveCount(0);
  await expect(splitRight).toBeEnabled();
  await expectClientCounts(tmux, { [tmuxOf(a)]: 1, [tmuxOf(c)]: 1 });
  expect(await tmux.hasSession(tmuxOf(b))).toBe(true);

  // Palette: Split down → 4 panes again.
  await paletteRun(page, 'split down', 'split-down');
  await expect(panes(page)).toHaveCount(4);
  await expect(activePane(page)).toHaveAttribute('data-pane-state', 'empty');

  // Actions that would do nothing are not listed: 4 panes (no split), the
  // active pane is empty (no find / clear), a single tab (no next / previous).
  await page.keyboard.press('Meta+k');
  await expect(page.getByTestId('command-palette')).toBeVisible();
  const listed = async (id: string) =>
    page.locator(`[data-testid="command-palette-item"][data-kind="action"][data-id="${id}"]`).count();
  for (const id of ['split-right', 'split-down', 'find', 'clear-terminal', 'next-tab', 'previous-tab']) {
    expect(await listed(id), id).toBe(0);
  }
  for (const id of ['new-tab', 'settings', 'keyboard-shortcuts']) expect(await listed(id), id).toBe(1);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('command-palette')).toBeHidden();

  // Context menu: New tab; palette: Previous tab / New tab.
  await rightClickTerminal(page, a);
  await page.getByTestId('terminal-menu-new-tab').click();
  await expect(tabs(page)).toHaveCount(2);
  const [t1, t2] = await tabIds(page);
  await expect(activeTab(page)).toHaveAttribute('data-tab-id', t2!);
  await paletteRun(page, 'previous tab', 'previous-tab');
  await expect(activeTab(page)).toHaveAttribute('data-tab-id', t1!);
  await paletteRun(page, 'new tab', 'new-tab');
  await expect(tabs(page)).toHaveCount(3);
  await paletteRun(page, 'previous tab', 'previous-tab');
  await expect(activeTab(page)).toHaveAttribute('data-tab-id', t2!);
  await paletteRun(page, 'previous tab', 'previous-tab');
  await expect(activeTab(page)).toHaveAttribute('data-tab-id', t1!);

  // Palette: Find in terminal on A.
  await focusPane(paneBySession(page, a.id));
  await paletteRun(page, 'find', 'find');
  await expect(paneBySession(page, a.id).getByTestId('terminal-search')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('terminal-search')).toBeHidden();

  // Nothing was stopped.
  await expectAllSessionsAlive(s);
  await expectClientCounts(tmux, { [tmuxOf(a)]: 1, [tmuxOf(c)]: 1 });
  expect(launched.logs.join('')).not.toContain('[renderer:pageerror]');
});

// ---------------------------------------------------------------------------
// 3. Project view "Open"
// ---------------------------------------------------------------------------

test('project view Open follows "Open sessions in"; ⌥-click does the other one', async () => {
  test.setTimeout(120_000);
  const { page, s } = await setup(['P1', 'P2', 'P3', 'P4', 'P5']);
  const [p1, p2, p3, p4, p5] = s as [TermHubSession, TermHubSession, TermHubSession, TermHubSession, TermHubSession];
  const project = s[0]!.projectId;

  const openButton = (x: TermHubSession): Locator =>
    page.locator(`[data-testid="project-sessions"] [data-testid="project-session-item"][data-session-id="${x.id}"]`).getByTestId(
      'project-session-open',
    );
  const showProject = async (): Promise<void> => {
    await projectItem(page, project).locator('button').nth(1).click();
    await expect(page.getByTestId('project-view')).toBeVisible();
    await expect(page.getByTestId('project-sessions')).toHaveAttribute('data-status', 'ready');
  };
  const openFromProject = async (x: TermHubSession, option = false): Promise<void> => {
    await showProject();
    await openButton(x).click(option ? { modifiers: ['Alt'] } : undefined);
    await expect(page.getByTestId('view-workspace')).toBeVisible();
    await expect(paneBySession(page, x.id)).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
    await expect(activePane(page)).toHaveAttribute('data-session-id', x.id);
  };
  const tabOf = (x: TermHubSession): Promise<string> =>
    paneBySession(page, x.id).evaluate(
      (el) =>
        (el as unknown as { closest(sel: string): { getAttribute(n: string): string | null } | null })
          .closest('[data-testid="tab-panel"]')
          ?.getAttribute('data-tab-id') ?? '',
    );

  // Default "New tab".
  expect(unwrap(await callApi<WorkspacePreferences>(page, 'workspacePreferences', 'get'), 'get').openSessionIn).toBe('new-tab');
  await openFromSidebar(page, p1);
  await showProject();
  await expect(openButton(p2)).toHaveAttribute('title', /in a new tab\n⌥-click: open in the current pane/);
  await openFromProject(p2);
  await expect(tabs(page)).toHaveCount(2);
  const t2 = await tabOf(p2);
  expect(await tabOf(p1)).not.toBe(t2);
  // ⌥-click: current pane (P3 replaces P2, which is detached, never stopped).
  await openFromProject(p3, true);
  await expect(tabs(page)).toHaveCount(2);
  expect(await tabOf(p3)).toBe(t2);
  await expect(paneBySession(page, p2.id)).toHaveCount(0);

  // "Current pane": plain click replaces, ⌥-click opens a new tab.
  unwrap(
    await callApi(page, 'workspacePreferences', 'set', { patch: { openSessionIn: 'current-pane' } }),
    'workspacePreferences.set',
  );
  await showProject();
  await expect(openButton(p4)).toHaveAttribute('title', /in the current pane\n⌥-click: open in a new tab/);
  await openFromProject(p4);
  await expect(tabs(page)).toHaveCount(2);
  expect(await tabOf(p4)).toBe(t2);
  await expect(paneBySession(page, p3.id)).toHaveCount(0);
  await openFromProject(p5, true);
  await expect(tabs(page)).toHaveCount(3);
  expect(await tabOf(p5)).not.toBe(t2);

  // Nothing was stopped; only the shown sessions have a client.
  await expectAllSessionsAlive(s);
  await expectClientCounts(tmux, { [tmuxOf(p1)]: 1, [tmuxOf(p4)]: 1, [tmuxOf(p5)]: 1 });
});
