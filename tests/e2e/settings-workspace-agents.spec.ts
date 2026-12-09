/**
 * Settings lot 5 — Workspace & Sessions, Agents & CLI
 * (TERMHUB_SETTINGS_PREFERENCES.md §6–§7, docs/SETTINGS_PLAN.md).
 *
 * 1. Open sessions in: default (click = new tab, ⌥-click = current pane),
 *    then "Current pane" from Settings (click = current pane, ⌥-click = new
 *    tab); tooltips and the palette hint follow the setting.
 * 2. Live tabs lowered to 2 with 3 tabs: the oldest tab's client is detached
 *    (tmux session alive, panel unmounted) at once; shown again it re-attaches
 *    behind the loader; raised back to 6: every tab is attached again.
 * 3. Default agent (FAKE Codex) preselected in the New session dialog;
 *    Codex disabled in Agents & CLI: not selectable ("Disabled in Settings" +
 *    link to Settings), the default falls back to the shell, `sessions.create`
 *    through the real API is refused with AGENT_DISABLED, the existing Codex
 *    session is untouched (listed, tmux alive, fake process alive).
 * 4. Every value persists across a relaunch.
 *
 * Real: the built Electron app, SQLite, tmux on a unique test socket, login
 * shells. FAKE: `claude` and `codex` are the e2e fake scripts
 * (tests/helpers/agents.ts) injected with TERMHUB_AGENT_EXTRA_PATH, so the
 * user's real Claude / Codex accounts are never used; CLAUDE_CONFIG_DIR is a
 * per-test temp dir.
 *
 * Isolation: unique tmux socket for the file, one temp userData per test;
 * afterEach kills only that test server. The real `termhub` socket is never used.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { TermHubSession } from '../../packages/shared/src/ipc';
import type { WorkspacePreferences } from '../../packages/shared/src/workspace-preferences';
import { agentTestEnv, makeFakeAgents, type FakeAgents } from '../helpers/agents';
import { launchApp, waitForReady, waitForShell, type LaunchedApp } from '../helpers/app';
import { createProjectViaUi, expectErrorCode, quitAndWait, unwrap, type Project } from '../helpers/projects';
import {
  apiStatus,
  callApi,
  ensureProject,
  openNewSessionDialog,
  refreshSessions,
  sessionItemById,
  sessionsApi,
} from '../helpers/sessions';
import { TmuxHelper, isPidAlive, uniqueSocketName } from '../helpers/tmux';
import {
  activePane,
  activeTab,
  createShellApi,
  expectClientCounts,
  paneBySession,
  tabPanel,
  tabPanels,
  tabs,
  tmuxClients,
} from '../helpers/workspace';

const tmux = new TmuxHelper(uniqueSocketName('termhub_e2e_lot5'));
let tmpRoot: string;
let userDataDir: string;
let claudeConfigDir: string;
let current: LaunchedApp | undefined;
let launchEnv: Record<string, string> = {};

const LIVE = /^(running|detached)$/;

test.beforeAll(async () => {
  tmpRoot = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'termhub-e2e-lot5-')));
  await tmux.killServer(); // unique socket: nothing to kill normally
});

test.beforeEach(async ({}, testInfo) => {
  userDataDir = realpathSync(mkdtempSync(path.join(tmpRoot, `ud-${testInfo.testId.slice(0, 8)}-`)));
  claudeConfigDir = realpathSync(mkdtempSync(path.join(tmpRoot, `claude-cfg-${testInfo.testId.slice(0, 8)}-`)));
  launchEnv = agentTestEnv(claudeConfigDir);
  await tmux.killServer();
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

test.afterAll(async () => {
  await tmux.killServer();
  if (tmpRoot) rmSync(tmpRoot, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Helpers local to this spec
// ---------------------------------------------------------------------------

async function launch(): Promise<LaunchedApp> {
  current = await launchApp(tmux.socket, { userDataDir, env: launchEnv });
  await waitForReady(current.page);
  return current;
}

async function relaunch(): Promise<LaunchedApp> {
  await quitAndWait(current);
  current = undefined;
  return launch();
}

function app(): LaunchedApp {
  if (!current) throw new Error('app not launched');
  return current;
}

async function prefsApi(page: Page): Promise<WorkspacePreferences> {
  return unwrap(await callApi<WorkspacePreferences>(page, 'workspacePreferences', 'get'), 'workspacePreferences.get');
}

async function openSettings(page: Page, section: 'workspace' | 'agents'): Promise<Locator> {
  await page.getByTestId('nav-settings').click();
  await page.getByTestId(`settings-nav-${section}`).click();
  await expect(page.getByTestId('settings-section')).toHaveAttribute('data-section', section);
  return page.getByTestId('settings-section');
}

async function closeSettings(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('view-settings')).toHaveCount(0);
}

/** Clicks the option `value` of a Settings segmented control and waits until saved (Main answered). */
async function chooseSegment(page: Page, testId: string, value: string): Promise<void> {
  const group = page.getByTestId(testId);
  await group.locator(`[role="radio"][data-value="${value}"]`).click();
  await expect(group).toHaveAttribute('data-value', value);
  await expect(group.locator('[role="radio"]').first()).toBeEnabled();
}

function agentRow(page: Page, agentType: string): Locator {
  return page.locator(`[data-testid="agent-row"][data-agent-type="${agentType}"]`);
}

async function newProject(name: string): Promise<Project> {
  const dir = path.join(tmpRoot, 'projects', `${name}-${Date.now().toString(36)}`);
  mkdirSync(dir, { recursive: true });
  const p = await createProjectViaUi(app().page, app().app, realpathSync(dir));
  await ensureProject(app(), p.id);
  return p;
}

/** Plain click / ⌥-click on a sidebar session, then wait until its pane is attached. */
async function clickSession(page: Page, s: TermHubSession, option = false): Promise<void> {
  await sessionItemById(page, s.id).getByRole('button').first().click(option ? { modifiers: ['Alt'] } : undefined);
  const pane = paneBySession(page, s.id);
  await expect(pane).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
  await expect(pane.getByTestId('terminal-attaching')).toHaveCount(0, { timeout: 15_000 });
}

async function tabIdOf(page: Page, s: TermHubSession): Promise<string> {
  const id = await paneBySession(page, s.id).evaluate(
    (el) =>
      (el as unknown as { closest(sel: string): { getAttribute(n: string): string | null } | null })
        .closest('[data-testid="tab-panel"]')
        ?.getAttribute('data-tab-id') ?? '',
  );
  expect(id, `tab of ${s.name}`).toBeTruthy();
  return id;
}

/** Records whether a loader ever appears in the document (MutationObserver), from now on. */
async function watchLoader(page: Page): Promise<void> {
  await page.evaluate(() => {
    const g = globalThis as unknown as {
      __loaderSeen?: boolean;
      document: { querySelector(s: string): unknown; body: unknown };
      MutationObserver: new (cb: () => void) => { observe(t: unknown, o: unknown): void };
    };
    g.__loaderSeen = g.document.querySelector('[data-testid="terminal-attaching"]') != null;
    new g.MutationObserver(() => {
      if (g.document.querySelector('[data-testid="terminal-attaching"]') != null) g.__loaderSeen = true;
    }).observe(g.document.body, { childList: true, subtree: true });
  });
}

const loaderSeen = (page: Page): Promise<boolean> =>
  page.evaluate(() => (globalThis as unknown as { __loaderSeen?: boolean }).__loaderSeen === true);

const tmuxOf = (s: TermHubSession): string => s.tmuxSessionName;

// ---------------------------------------------------------------------------
// 1. Open sessions in
// ---------------------------------------------------------------------------

test('open sessions in: default new tab (⌥-click current pane); "Current pane" inverts both; hints follow', async () => {
  test.setTimeout(150_000);
  const { page } = await launch();
  const project = await ensureProject(app());
  const s: TermHubSession[] = [];
  for (const name of ['A', 'B', 'C', 'D', 'E']) s.push(await createShellApi(page, project.id, name, tmux));
  for (const x of s) await waitForShell(tmux, tmuxOf(x));
  const [a, b, c, d, e] = s as [TermHubSession, TermHubSession, TermHubSession, TermHubSession, TermHubSession];

  // Defaults (today's behavior).
  expect((await prefsApi(page)).openSessionIn).toBe('new-tab');
  await expect(sessionItemById(page, a.id).getByRole('button').first()).toHaveAttribute(
    'title',
    /⌥-click: open in the current pane/,
  );
  await clickSession(page, a);
  await clickSession(page, b);
  await expect(tabs(page)).toHaveCount(2);
  const tb = await tabIdOf(page, b);
  expect(await tabIdOf(page, a)).not.toBe(tb);
  // ⌥-click: C replaces B in the active pane (B detached, never killed).
  await clickSession(page, c, true);
  await expect(tabs(page)).toHaveCount(2);
  expect(await tabIdOf(page, c)).toBe(tb);
  await expect(paneBySession(page, b.id)).toHaveCount(0);
  expect(await tmux.hasSession(tmuxOf(b))).toBe(true);

  // Settings > Workspace & Sessions > Open sessions in: Current pane.
  const section = await openSettings(page, 'workspace');
  await expect(section.getByTestId('settings-workspace-sessions')).toBeVisible();
  await expect(section.getByTestId('workspace-open-session-in')).toHaveAttribute('data-value', 'new-tab');
  await chooseSegment(page, 'workspace-open-session-in', 'current-pane');
  await expect(section.getByTestId('workspace-open-session-in-hint')).toContainText('⌥-click opens it in a new tab');
  // The trimmed read-only panel stays, without the rows that became settings.
  const defaults = section.getByTestId('settings-workspace-defaults');
  await expect(defaults).toContainText('Closing a pane or tab');
  await expect(defaults).toContainText('Startup');
  await expect(defaults).not.toContainText('Live tabs');
  expect((await prefsApi(page)).openSessionIn).toBe('current-pane');
  await closeSettings(page);

  await expect(sessionItemById(page, d.id).getByRole('button').first()).toHaveAttribute(
    'title',
    /⌥-click: open in a new tab/,
  );
  // Plain click: D replaces C in the active pane.
  await clickSession(page, d);
  await expect(tabs(page)).toHaveCount(2);
  expect(await tabIdOf(page, d)).toBe(tb);
  await expect(paneBySession(page, c.id)).toHaveCount(0);
  // ⌥-click: E opens in a NEW tab.
  await clickSession(page, e, true);
  await expect(tabs(page)).toHaveCount(3);
  const te = await tabIdOf(page, e);
  expect(te).not.toBe(tb);
  await expect(activeTab(page)).toHaveAttribute('data-tab-id', te);
  // A shown session is focused, never duplicated.
  await sessionItemById(page, a.id).getByRole('button').first().click();
  await expect(activePane(page)).toHaveAttribute('data-session-id', a.id);
  await expect(tabs(page)).toHaveCount(3);

  // Palette hint follows the setting.
  await page.keyboard.press('Meta+k');
  await expect(page.getByTestId('command-palette-option-hint')).toHaveText('open in a new tab');
  await page.keyboard.press('Escape');

  await expectClientCounts(tmux, { [tmuxOf(a)]: 1, [tmuxOf(d)]: 1, [tmuxOf(e)]: 1 });
  expect((await tmux.listSessions()).sort()).toEqual(s.map(tmuxOf).sort());
});

// ---------------------------------------------------------------------------
// 2. Live tabs
// ---------------------------------------------------------------------------

test('live tabs: lowered to 2 detaches the oldest tab at once (tmux alive), re-attaches with loader when shown; raised back to 6', async () => {
  test.setTimeout(150_000);
  const { page } = await launch();
  const project = await ensureProject(app());
  const s: TermHubSession[] = [];
  for (const name of ['L1', 'L2', 'L3']) s.push(await createShellApi(page, project.id, name, tmux));
  for (const x of s) await waitForShell(tmux, tmuxOf(x));
  const [a, b, c] = s as [TermHubSession, TermHubSession, TermHubSession];
  const pids = await Promise.all(s.map((x) => tmux.panePid(tmuxOf(x))));

  await clickSession(page, a);
  await clickSession(page, b);
  await clickSession(page, c);
  await expect(tabs(page)).toHaveCount(3);
  const ta = await tabIdOf(page, a);
  await expectClientCounts(tmux, { [tmuxOf(a)]: 1, [tmuxOf(b)]: 1, [tmuxOf(c)]: 1 }, 'default: 6 live tabs');
  await expect(tabPanels(page)).toHaveCount(3);

  const section = await openSettings(page, 'workspace');
  await expect(section.getByTestId('workspace-live-tabs')).toHaveAttribute('data-value', '6');
  await chooseSegment(page, 'workspace-live-tabs', '2');
  // Applied live: A (least recently shown) is detached; B and C stay attached.
  await expectClientCounts(tmux, { [tmuxOf(b)]: 1, [tmuxOf(c)]: 1 }, 'liveTabs=2: A detached');
  expect((await prefsApi(page)).liveTabs).toBe(2);
  await closeSettings(page);
  await expect(tabPanels(page)).toHaveCount(2);
  await expect(tabPanel(page, ta)).toHaveCount(0);
  for (const pid of pids) expect(isPidAlive(pid), 'detaching never stops a process').toBe(true);
  expect((await tmux.listSessions()).sort()).toEqual(s.map(tmuxOf).sort());
  expect(await apiStatus(page, a.id)).toMatch(LIVE);

  // Show A: loader, attached again; now B (least recent) is detached.
  await watchLoader(page);
  await page.keyboard.press('Meta+1');
  await expect(activeTab(page)).toHaveAttribute('data-tab-id', ta);
  const pa = paneBySession(page, a.id);
  await expect(pa).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
  await expect(pa.getByTestId('terminal-attaching')).toHaveCount(0, { timeout: 15_000 });
  expect(await loaderSeen(page), 'the re-attach shows the loader').toBe(true);
  await expectClientCounts(tmux, { [tmuxOf(a)]: 1, [tmuxOf(c)]: 1 }, 'liveTabs=2 after showing A: B detached');

  // Raised back to 6: every tab is live (attached) again.
  await openSettings(page, 'workspace');
  await chooseSegment(page, 'workspace-live-tabs', '6');
  await expectClientCounts(tmux, { [tmuxOf(a)]: 1, [tmuxOf(b)]: 1, [tmuxOf(c)]: 1 }, 'liveTabs=6: all attached');
  await closeSettings(page);
  await expect(tabPanels(page)).toHaveCount(3);
  for (const pid of pids) expect(isPidAlive(pid)).toBe(true);
});

// ---------------------------------------------------------------------------
// 3. Default agent and enabled agents (FAKE claude / codex)
// ---------------------------------------------------------------------------

test('FAKE agents: default agent preselected; disabled Codex not selectable, API refused with AGENT_DISABLED, existing Codex session untouched', async () => {
  test.setTimeout(150_000);
  const fakes: FakeAgents = makeFakeAgents(tmpRoot, ['claude', 'codex'], `fake-lot5-${Date.now()}`);
  launchEnv = agentTestEnv(claudeConfigDir, fakes.dir);
  const { page } = await launch();
  const project = await newProject('agents');

  // Defaults: the shell is preselected.
  let dialog = await openNewSessionDialog(page);
  await expect(page.getByTestId('new-session-agent-codex')).toHaveAttribute('data-agent-status', 'available');
  await expect(page.getByTestId('new-session-agent-shell')).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  // Default agent: Codex (Settings > Workspace & Sessions).
  const section = await openSettings(page, 'workspace');
  await chooseSegment(page, 'workspace-default-agent', 'codex');
  await expect(section.getByTestId('workspace-default-agent-fallback')).toHaveCount(0);
  await closeSettings(page);
  dialog = await openNewSessionDialog(page);
  await expect(page.getByTestId('new-session-agent-codex')).toBeChecked();
  await expect(page.getByTestId('new-session-launch-new')).toBeVisible();
  // Create it from the dialog (preselected Codex, launch "new").
  await page.getByTestId('new-session-name').fill('codex keeper');
  await page.getByTestId('new-session-submit').click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  let codex: TermHubSession | undefined;
  await expect
    .poll(async () => {
      codex = unwrap(await sessionsApi.list(page), 'sessions.list').sessions.find((x) => x.name === 'codex keeper');
      return codex?.agentType;
    })
    .toBe('codex');
  const kept = codex as TermHubSession;
  await expect.poll(() => fakes.calls('codex').length, { timeout: 20_000 }).toBe(1);
  const keptPid = await tmux.panePid(tmuxOf(kept));

  // Disable Codex in Agents & CLI (the shell has no usable switch).
  await openSettings(page, 'agents');
  await expect(agentRow(page, 'shell').getByTestId('agent-row-enabled')).toBeDisabled();
  await expect(agentRow(page, 'shell').getByTestId('agent-row-enabled')).toHaveAttribute('aria-checked', 'true');
  const codexSwitch = agentRow(page, 'codex').getByTestId('agent-row-enabled');
  await expect(codexSwitch).toHaveAttribute('aria-checked', 'true');
  await codexSwitch.click();
  await expect(codexSwitch).toHaveAttribute('aria-checked', 'false');
  await expect(agentRow(page, 'codex')).toHaveAttribute('data-enabled', 'false');
  // Detection is untouched.
  await expect(agentRow(page, 'codex')).toHaveAttribute('data-agent-status', 'available');
  await expect(agentRow(page, 'codex').getByTestId('agent-row-docs')).toBeVisible();
  expect((await prefsApi(page)).enabledAgents).toEqual({ 'claude-code': true, codex: false });

  // The default agent falls back to the shell, and Settings says so.
  await page.getByTestId('settings-nav-workspace').click();
  await expect(page.getByTestId('workspace-default-agent-fallback')).toContainText('Codex is disabled');
  await closeSettings(page);

  dialog = await openNewSessionDialog(page);
  const codexRadio = page.getByTestId('new-session-agent-codex');
  await expect(codexRadio).toBeDisabled();
  await expect(page.getByTestId('new-session-agent-codex-status')).toHaveText('Disabled in Settings');
  await expect(page.getByTestId('new-session-agent-shell')).toBeChecked();
  await expect(page.getByTestId('new-session-agent-claude-code')).toBeEnabled();
  // The link goes to Settings > Agents & CLI.
  await page.getByTestId('new-session-agent-codex-settings').click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('settings-section')).toHaveAttribute('data-section', 'agents');
  await closeSettings(page);

  // Defense in depth: Main refuses a new Codex session; nothing is created.
  const before = unwrap(await sessionsApi.list(page), 'sessions.list').sessions.length;
  const tmuxBefore = (await tmux.listSessions()).sort();
  expectErrorCode(
    await sessionsApi.create(page, {
      projectId: project.id,
      agentType: 'codex',
      startup: { mode: 'shell' },
      agentLaunch: { mode: 'new' },
      cols: 100,
      rows: 30,
    }),
    'AGENT_DISABLED',
    'sessions.create(codex) while disabled',
  );
  expect(unwrap(await sessionsApi.list(page), 'sessions.list').sessions.length).toBe(before);
  expect((await tmux.listSessions()).sort()).toEqual(tmuxBefore);
  expect(fakes.calls('codex').length, 'the refused create never launched Codex').toBe(1);
  // The shell and Claude stay creatable.
  unwrap(
    await sessionsApi.create(page, { projectId: project.id, agentType: 'shell', startup: { mode: 'shell' }, cols: 100, rows: 30 }),
    'sessions.create(shell)',
  );

  // The existing Codex session is untouched.
  await refreshSessions(page);
  await expect(sessionItemById(page, kept.id)).toBeVisible();
  expect(await apiStatus(page, kept.id)).toMatch(LIVE);
  expect(await tmux.hasSession(tmuxOf(kept))).toBe(true);
  expect(isPidAlive(keptPid)).toBe(true);
});

// ---------------------------------------------------------------------------
// 4. Persistence
// ---------------------------------------------------------------------------

test('every lot 5 preference persists across a relaunch', async () => {
  test.setTimeout(120_000);
  const fakes = makeFakeAgents(tmpRoot, ['claude', 'codex'], `fake-persist-${Date.now()}`);
  launchEnv = agentTestEnv(claudeConfigDir, fakes.dir);
  let { page } = await launch();

  await openSettings(page, 'workspace');
  await chooseSegment(page, 'workspace-open-session-in', 'current-pane');
  await chooseSegment(page, 'workspace-live-tabs', '3');
  await chooseSegment(page, 'workspace-default-agent', 'claude-code');
  await page.getByTestId('settings-nav-agents').click();
  const claudeSwitch = agentRow(page, 'claude-code').getByTestId('agent-row-enabled');
  await claudeSwitch.click();
  await expect(claudeSwitch).toHaveAttribute('aria-checked', 'false');
  const want: WorkspacePreferences = {
    openSessionIn: 'current-pane',
    liveTabs: 3,
    defaultAgent: 'claude-code',
    enabledAgents: { 'claude-code': false, codex: true },
  };
  expect(await prefsApi(page)).toEqual(want);

  ({ page } = await relaunch());
  expect(await prefsApi(page)).toEqual(want);
  await openSettings(page, 'workspace');
  await expect(page.getByTestId('workspace-open-session-in')).toHaveAttribute('data-value', 'current-pane');
  await expect(page.getByTestId('workspace-live-tabs')).toHaveAttribute('data-value', '3');
  await expect(page.getByTestId('workspace-default-agent')).toHaveAttribute('data-value', 'claude-code');
  await expect(page.getByTestId('workspace-default-agent-fallback')).toContainText('Claude Code is disabled');
  await page.getByTestId('settings-nav-agents').click();
  await expect(agentRow(page, 'claude-code').getByTestId('agent-row-enabled')).toHaveAttribute('aria-checked', 'false');
  await expect(agentRow(page, 'codex').getByTestId('agent-row-enabled')).toHaveAttribute('aria-checked', 'true');
  await closeSettings(page);

  // Claude Code is the default but disabled: the dialog preselects the shell.
  await ensureProject(app());
  await openNewSessionDialog(page);
  await expect(page.getByTestId('new-session-agent-shell')).toBeChecked();
  await expect(page.getByTestId('new-session-agent-claude-code')).toBeDisabled();
});
