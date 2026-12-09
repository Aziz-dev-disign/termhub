/**
 * Settings lot 3 — General (TERMHUB_SETTINGS_PREFERENCES.md §3,
 * docs/SETTINGS_PLAN.md).
 *
 * 1. The three switches persist across a relaunch; the development build
 *    shows launch at login as unavailable; the Workspace "Startup" row follows.
 * 2. Restore workspace off: the relaunch starts on an empty workspace with no
 *    selected project, the saved layout is kept, the tmux session is still
 *    alive and listed; back on: the tab is restored and re-attached.
 * 3. Quit confirmation (menu item "quit", native dialog stubbed in Main):
 *    Cancel keeps the app; Quit + "Don't ask again" quits, persists the
 *    preference, tmux keeps running; with the preference off the menu quits
 *    without a dialog.
 * 4. Closing the window or `app.quit()` from code never asks.
 * 5. Session deletion without confirmation for a stopped session; a live
 *    session still gets the dialog (stop it first); a project deletion still
 *    shows its dialog.
 * 6. Launch at login through the in-memory fake (TERMHUB_LOGIN_ITEM_FAKE):
 *    toggling, requires-approval (System Settings opening is stubbed), failure.
 *
 * Isolation: a unique tmux socket for the file, one temp userData per test.
 * The real `termhub` socket, the real userData and the real macOS login
 * items are never touched; `dialog.showMessageBox` and `shell.openExternal`
 * are stubbed in Main.
 */
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { GeneralPreferences, GeneralState } from '../../packages/shared/src/general';
import type { TermHubSession } from '../../packages/shared/src/ipc';
import { launchApp, waitForReady, type LaunchedApp } from '../helpers/app';
import {
  createProjectViaUi,
  projectItem,
  projectMenu,
  quitAndWait,
  readRows,
  unwrap,
  type Project,
} from '../helpers/projects';
import {
  apiStatus,
  callApi,
  ensureProject,
  refreshSessions,
  sessionItemById,
  sessionMenu,
  sessionsApi,
} from '../helpers/sessions';
import { TmuxHelper, uniqueSocketName } from '../helpers/tmux';
import { dbLayout, paneBySession, tabs, windowCount } from '../helpers/workspace';

const tmux = new TmuxHelper(uniqueSocketName('termhub_e2e_general'));
let tmpRoot: string;
let userDataDir: string;
let current: LaunchedApp | undefined;

const SIZE = { cols: 100, rows: 30 } as const;
const LIVE = /^(running|detached)$/;

test.beforeAll(async () => {
  tmpRoot = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'termhub-e2e-general-')));
  await tmux.killServer(); // unique socket: nothing to kill normally
});

test.beforeEach(async ({}, testInfo) => {
  userDataDir = realpathSync(mkdtempSync(path.join(tmpRoot, `ud-${testInfo.testId.slice(0, 8)}-`)));
  await tmux.killServer();
});

test.afterEach(async ({}, testInfo) => {
  if (current && testInfo.status !== testInfo.expectedStatus) {
    await testInfo.attach('app-logs.txt', { body: current.logs.join(''), contentType: 'text/plain' });
  }
  await quitAndWait(current).catch(() => undefined);
  current = undefined;
  await tmux.killServer();
});

test.afterAll(async () => {
  await tmux.killServer();
  if (tmpRoot) rmSync(tmpRoot, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Helpers local to this spec
// ---------------------------------------------------------------------------

async function launch(env: Record<string, string> = {}): Promise<LaunchedApp> {
  current = await launchApp(tmux.socket, { userDataDir, env });
  await waitForReady(current.page);
  return current;
}

async function quit(): Promise<void> {
  await quitAndWait(current);
  current = undefined;
}

function app(): LaunchedApp {
  if (!current) throw new Error('app not launched');
  return current;
}

async function generalState(page: Page): Promise<GeneralState> {
  return unwrap(await callApi<GeneralState>(page, 'general', 'getState'), 'general.getState');
}

async function setPreferences(page: Page, patch: Partial<GeneralPreferences>): Promise<GeneralState> {
  return unwrap(await callApi<GeneralState>(page, 'general', 'setPreferences', { patch }), 'general.setPreferences');
}

async function openGeneralSettings(page: Page): Promise<void> {
  await page.getByTestId('nav-settings').click();
  await page.getByTestId('settings-nav-general').click();
  await expect(page.getByTestId('settings-section')).toHaveAttribute('data-section', 'general');
  await expect(page.getByTestId('settings-general-startup')).toBeVisible();
}

async function newProject(name: string): Promise<Project> {
  const dir = path.join(tmpRoot, 'projects', `${name}-${Date.now().toString(36)}`);
  mkdirSync(dir, { recursive: true });
  const p = await createProjectViaUi(app().page, app().app, realpathSync(dir));
  await ensureProject(app(), p.id);
  return p;
}

async function apiShell(page: Page, projectId: string, name: string): Promise<TermHubSession> {
  const s = unwrap(
    await sessionsApi.create(page, { projectId, name, agentType: 'shell', startup: { mode: 'shell' }, ...SIZE }),
    `sessions.create(${name})`,
  );
  await refreshSessions(page);
  await expect(sessionItemById(page, s.id)).toBeVisible();
  expect(await tmux.hasSession(s.tmuxSessionName)).toBe(true);
  return s;
}

interface RecordedBox {
  message: string;
  buttons: string[];
  checkboxLabel: string | undefined;
  defaultId: number | undefined;
  cancelId: number | undefined;
}

type MainGlobals = { __generalBoxCalls?: RecordedBox[]; __generalOpenExternal?: string[] };

/** Replaces `dialog.showMessageBox` in Main: calls are recorded and answered with `answer`. */
async function stubQuitDialog(
  electronApp: ElectronApplication,
  answer: { response: number; checkboxChecked: boolean },
): Promise<void> {
  await electronApp.evaluate(({ dialog }, reply) => {
    const g = globalThis as unknown as MainGlobals;
    g.__generalBoxCalls = [];
    const stub = async (...args: unknown[]) => {
      const o = (args.length > 1 ? args[1] : args[0]) as {
        message?: string;
        buttons?: string[];
        checkboxLabel?: string;
        defaultId?: number;
        cancelId?: number;
      };
      g.__generalBoxCalls?.push({
        message: o.message ?? '',
        buttons: o.buttons ?? [],
        checkboxLabel: o.checkboxLabel,
        defaultId: o.defaultId,
        cancelId: o.cancelId,
      });
      return reply;
    };
    dialog.showMessageBox = stub as typeof dialog.showMessageBox;
  }, answer);
}

async function boxCalls(electronApp: ElectronApplication): Promise<RecordedBox[]> {
  return electronApp.evaluate(() => (globalThis as unknown as MainGlobals).__generalBoxCalls ?? []);
}

/** Clicks the native "Quit TermHub" item (id 'quit') asynchronously: the click may end the process. */
async function clickMenuQuit(electronApp: ElectronApplication): Promise<void> {
  const found = await electronApp.evaluate(({ Menu }) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById('quit');
    if (!item) return false;
    setTimeout(() => item.click(), 0);
    return true;
  });
  expect(found, 'native menu item "quit" should exist').toBe(true);
}

async function waitForExit(launched: LaunchedApp): Promise<void> {
  const proc = launched.app.process();
  await expect
    .poll(() => proc.exitCode !== null || proc.signalCode !== null, { message: 'main process should exit', timeout: 20_000 })
    .toBe(true);
}

function switchOf(page: Page, testId: string) {
  return page.getByTestId(testId);
}

// ---------------------------------------------------------------------------
// 1. Switches persist; development build; Workspace "Startup" row
// ---------------------------------------------------------------------------

test('General switches persist across a relaunch; launch at login is unavailable in a development build', async () => {
  test.setTimeout(120_000);
  let { page } = await launch();
  await openGeneralSettings(page);

  // Defaults.
  for (const id of ['general-restore-workspace', 'general-confirm-quit', 'general-confirm-session-deletion']) {
    await expect(switchOf(page, id)).toHaveAttribute('aria-checked', 'true');
  }
  await expect(page.getByTestId('general-confirm-project-deletion')).toHaveText('Always confirmed');
  // The other General panels are kept.
  await expect(page.getByTestId('updates-panel')).toBeVisible();
  await expect(page.getByTestId('settings-window-quit')).toBeVisible();

  // Development build: the real login item is never offered.
  await expect(page.getByTestId('general-login-item-status')).toHaveAttribute('data-state', 'unsupported-development');
  await expect(page.getByTestId('general-login-item-status')).toContainText('Available in the installed app');
  await expect(switchOf(page, 'general-launch-at-login')).toBeDisabled();
  await expect(switchOf(page, 'general-launch-at-login')).toHaveAttribute('aria-checked', 'false');
  expect((await generalState(page)).loginItem).toEqual({ supported: false, reason: 'development' });

  // Turn the three off through the UI.
  for (const id of ['general-restore-workspace', 'general-confirm-quit', 'general-confirm-session-deletion']) {
    await switchOf(page, id).click();
    await expect(switchOf(page, id)).toHaveAttribute('aria-checked', 'false');
  }
  expect((await generalState(page)).preferences).toEqual({
    restoreWorkspace: false,
    confirmBeforeQuit: false,
    confirmSessionDeletion: false,
  });

  await page.getByTestId('settings-nav-workspace').click();
  await expect(page.getByTestId('workspace-startup-behavior')).toContainText('empty workspace');

  await quit();
  ({ page } = await launch());
  expect((await generalState(page)).preferences).toEqual({
    restoreWorkspace: false,
    confirmBeforeQuit: false,
    confirmSessionDeletion: false,
  });
  await openGeneralSettings(page);
  for (const id of ['general-restore-workspace', 'general-confirm-quit', 'general-confirm-session-deletion']) {
    await expect(switchOf(page, id)).toHaveAttribute('aria-checked', 'false');
  }
  // Back on: persisted too.
  await switchOf(page, 'general-restore-workspace').click();
  await expect(switchOf(page, 'general-restore-workspace')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('settings-nav-workspace').click();
  await expect(page.getByTestId('workspace-startup-behavior')).toContainText('last workspace is restored');

  await quit();
  ({ page } = await launch());
  expect((await generalState(page)).preferences.restoreWorkspace).toBe(true);
});

// ---------------------------------------------------------------------------
// 2. Restore workspace on startup
// ---------------------------------------------------------------------------

test('restore workspace off: empty workspace at relaunch, saved layout kept, tmux session alive and listed; on: restored', async () => {
  test.setTimeout(180_000);
  let { page } = await launch();
  const project = await newProject('restore');
  const s = await apiShell(page, project.id, 'restore me');
  await sessionItemById(page, s.id).click();
  await expect(paneBySession(page, s.id)).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
  await expect(tabs(page)).toHaveCount(1);
  await setPreferences(page, { restoreWorkspace: false });
  await quit();
  const savedLayout = dbLayout(userDataDir);
  expect(savedLayout?.tabs.length).toBe(1);

  ({ page } = await launch());
  // Sessions are still reconciled with tmux and listed (all projects: none selected).
  await expect(sessionItemById(page, s.id)).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => apiStatus(page, s.id), { timeout: 15_000 }).toMatch(LIVE);
  expect(await tmux.hasSession(s.tmuxSessionName)).toBe(true);
  // Empty workspace: no tab, no selected project, nothing attached.
  await expect(tabs(page)).toHaveCount(0);
  await expect(projectItem(page, project.id)).toHaveAttribute('data-selected', 'false');
  expect(await tmux.clientCount(s.tmuxSessionName)).toBe(0);
  await quit();
  // Nothing saved was deleted by starting empty.
  expect(dbLayout(userDataDir)).toEqual(savedLayout);
  const saved = readRows<{ selected_project_id: string | null }>(userDataDir, 'SELECT selected_project_id FROM workspace_state');
  expect(saved[0]?.selected_project_id).toBe(project.id);

  ({ page } = await launch());
  expect(await tmux.clientCount(s.tmuxSessionName)).toBe(0);
  await openGeneralSettings(page);
  await switchOf(page, 'general-restore-workspace').click();
  await expect(switchOf(page, 'general-restore-workspace')).toHaveAttribute('aria-checked', 'true');
  await quit();

  ({ page } = await launch());
  await expect(tabs(page)).toHaveCount(1, { timeout: 15_000 });
  await expect(paneBySession(page, s.id)).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
  await expect(projectItem(page, project.id)).toHaveAttribute('data-selected', 'true');
});

// ---------------------------------------------------------------------------
// 3. Quit confirmation (menu item)
// ---------------------------------------------------------------------------

test('quit confirmation: Cancel keeps the app; Quit + "Don\'t ask again" quits and persists; then the menu quits without a dialog; tmux keeps running', async () => {
  test.setTimeout(180_000);
  let launched = await launch();
  let { page } = launched;
  const project = await newProject('quit');
  const s = await apiShell(page, project.id, 'survives quit');

  // Cancel: the app keeps running.
  await stubQuitDialog(launched.app, { response: 1, checkboxChecked: false });
  await clickMenuQuit(launched.app);
  await expect.poll(async () => (await boxCalls(launched.app)).length).toBe(1);
  const [box] = await boxCalls(launched.app);
  expect(box).toMatchObject({
    message: 'Quit TermHub?',
    buttons: ['Quit', 'Cancel'],
    checkboxLabel: "Don't ask again",
    defaultId: 1,
    cancelId: 1,
  });
  await page.waitForTimeout(500);
  expect(launched.app.process().exitCode).toBeNull();
  expect(await windowCount(launched.app)).toBe(1);
  expect((await generalState(page)).preferences.confirmBeforeQuit).toBe(true);

  // Quit + "Don't ask again".
  await stubQuitDialog(launched.app, { response: 0, checkboxChecked: true });
  await clickMenuQuit(launched.app);
  await waitForExit(launched);
  current = undefined;
  expect(await tmux.hasSession(s.tmuxSessionName), 'quitting never stops tmux sessions').toBe(true);

  launched = await launch();
  ({ page } = launched);
  expect((await generalState(page)).preferences.confirmBeforeQuit).toBe(false);
  await expect.poll(() => apiStatus(page, s.id), { timeout: 15_000 }).toMatch(LIVE);
  await openGeneralSettings(page);
  await expect(switchOf(page, 'general-confirm-quit')).toHaveAttribute('aria-checked', 'false');

  // Preference off: a dialog answering Cancel would keep the app; it quits, so none was shown.
  await stubQuitDialog(launched.app, { response: 1, checkboxChecked: false });
  await clickMenuQuit(launched.app);
  await waitForExit(launched);
  current = undefined;
  expect(await tmux.hasSession(s.tmuxSessionName)).toBe(true);
});

test('closing the window and app.quit() from code never ask, even with the confirmation on', async () => {
  test.setTimeout(120_000);
  const launched = await launch();
  expect((await generalState(launched.page)).preferences.confirmBeforeQuit).toBe(true);
  await stubQuitDialog(launched.app, { response: 1, checkboxChecked: false });

  await launched.app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.close();
  });
  await expect.poll(() => windowCount(launched.app)).toBe(0);
  await new Promise((resolve) => setTimeout(resolve, 500)); // the page is gone with its window
  expect(launched.app.process().exitCode, 'closing the window does not quit TermHub').toBeNull();
  expect(await boxCalls(launched.app)).toEqual([]);

  // A quit requested by code (Dock menu, shutdown, signal, tests) goes straight
  // to before-quit: with a Cancel-answering dialog it would not exit otherwise.
  await launched.app.evaluate(({ app: electronApp }) => {
    setTimeout(() => electronApp.quit(), 0);
  });
  await waitForExit(launched);
  current = undefined;
});

// ---------------------------------------------------------------------------
// 4. Session deletion without confirmation
// ---------------------------------------------------------------------------

test('confirm before deleting sessions off: a stopped session is deleted at once; a live one and a project still get their dialog', async () => {
  test.setTimeout(180_000);
  const { page } = await launch();
  const project = await newProject('delete');
  const stopped = await apiShell(page, project.id, 'stopped one');
  const live = await apiShell(page, project.id, 'live one');
  unwrap(await sessionsApi.stop(page, { id: stopped.id, confirm: true }), 'sessions.stop');
  await refreshSessions(page);
  await expect.poll(() => apiStatus(page, stopped.id), { timeout: 15_000 }).not.toMatch(LIVE);

  // Confirmation on (default): the dialog opens for the stopped session.
  await sessionMenu(page, stopped.id, 'session-action-delete');
  await expect(page.getByTestId('delete-session-dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('delete-session-dialog')).toBeHidden();

  await openGeneralSettings(page);
  await switchOf(page, 'general-confirm-session-deletion').click();
  await expect(switchOf(page, 'general-confirm-session-deletion')).toHaveAttribute('aria-checked', 'false');
  await page.getByTestId('nav-workspace').click();

  // Stopped: deleted without a dialog.
  await sessionMenu(page, stopped.id, 'session-action-delete');
  await expect(sessionItemById(page, stopped.id)).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByTestId('delete-session-dialog')).toHaveCount(0);
  await expect.poll(() => apiStatus(page, stopped.id)).toBe('absent');

  // Live: the dialog, which refuses (stop it first); nothing is killed.
  await sessionMenu(page, live.id, 'session-action-delete');
  const dialog = page.getByTestId('delete-session-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId('delete-session-error')).toHaveAttribute('data-error-code', 'SESSION_IS_LIVE');
  await expect(dialog.getByTestId('delete-session-confirm')).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  expect(await tmux.hasSession(live.tmuxSessionName)).toBe(true);
  await expect.poll(() => apiStatus(page, live.id)).toMatch(LIVE);

  // Project deletion: always confirmed.
  await projectMenu(page, project.id, 'project-menu-remove');
  await expect(page.getByTestId('delete-project-dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('delete-project-dialog')).toBeHidden();
  await expect(projectItem(page, project.id)).toBeVisible();
});

// ---------------------------------------------------------------------------
// 5. Launch at login (in-memory fake login item)
// ---------------------------------------------------------------------------

test('launch at login (fake login item): toggles and reflects the system state', async () => {
  test.setTimeout(90_000);
  const { page } = await launch({ TERMHUB_LOGIN_ITEM_FAKE: 'not-registered' });
  await openGeneralSettings(page);
  const toggle = switchOf(page, 'general-launch-at-login');
  const status = page.getByTestId('general-login-item-status');
  await expect(status).toHaveAttribute('data-state', 'disabled');
  await expect(toggle).toBeEnabled();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await expect(status).toHaveAttribute('data-state', 'enabled');
  expect((await generalState(page)).loginItem).toEqual({ supported: true, enabled: true, requiresApproval: false });

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(status).toHaveAttribute('data-state', 'disabled');
  await expect(page.getByTestId('general-open-login-items')).toHaveCount(0);
});

test('launch at login (fake login item): requires approval shows the System Settings button', async () => {
  test.setTimeout(90_000);
  const launched = await launch({ TERMHUB_LOGIN_ITEM_FAKE: 'requires-approval' });
  const { page } = launched;
  await launched.app.evaluate(({ shell }) => {
    const g = globalThis as unknown as MainGlobals;
    g.__generalOpenExternal = [];
    shell.openExternal = (async (url: string) => {
      g.__generalOpenExternal?.push(url);
    }) as typeof shell.openExternal;
  });
  await openGeneralSettings(page);
  await expect(page.getByTestId('general-login-item-status')).toHaveAttribute('data-state', 'requires-approval');
  await expect(page.getByTestId('general-login-item-status')).toContainText('Login Items');
  await page.getByTestId('general-open-login-items').click();
  await expect
    .poll(() => launched.app.evaluate(() => (globalThis as unknown as MainGlobals).__generalOpenExternal ?? []))
    .toEqual(['x-apple.systempreferences:com.apple.LoginItems-Settings.extension']);
  await expect(page.getByTestId('general-login-item-error')).toHaveCount(0);
});

test('launch at login (fake login item): a system failure is shown inline, the switch keeps the real state', async () => {
  test.setTimeout(90_000);
  const { page } = await launch({ TERMHUB_LOGIN_ITEM_FAKE: 'fail' });
  await openGeneralSettings(page);
  const toggle = switchOf(page, 'general-launch-at-login');
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await toggle.click();
  await expect(page.getByTestId('general-login-item-error')).toHaveAttribute('data-error-code', 'LOGIN_ITEM_FAILED');
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByTestId('general-login-item-status')).toHaveAttribute('data-state', 'disabled');
});
