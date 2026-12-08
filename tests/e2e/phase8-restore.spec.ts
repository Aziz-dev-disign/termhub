/**
 * Phase 8 acceptance tests: automatic restoration (IMPLEMENTATION_PLAN.md §11,
 * CAHIER_DES_CHARGES.md §13 / §4.4, CLAUDE.md §5 rules 1-10).
 *
 * Real, non-simulated: the built Electron app, real SQLite, real tmux on a
 * unique test socket, real login shells. Agents are FAKE executables
 * (tests/helpers/agents.ts) injected with TERMHUB_AGENT_EXTRA_PATH; they
 * record every real launch, so "no agent was started" is proven by their
 * call log. Startup commands append to marker files, so "the command did not
 * run again" is proven by the marker line count.
 *
 * "Simulated reboot" = quit TermHub, kill the ISOLATED tmux server
 * (`tmux -L <test socket> kill-server`) while TermHub is closed, relaunch.
 *
 * Isolation: one tmux socket for the file, one user-data dir (own termhub.db)
 * per test; afterEach kills only the test socket's server. The real `termhub`
 * socket and the user's userData are never touched. Database files are only
 * corrupted while the app is closed, inside the test's temp userData.
 */
import { expect, test, type Page } from '@playwright/test';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import type { SessionStatus, SystemInfo, TermHubSession } from '../../packages/shared/src/ipc';
import { DB_FILE_NAME, launchApp, waitForReady, waitForShell, type LaunchedApp } from '../helpers/app';
import { agentTestEnv, agentsApi, makeFakeAgents, UUID_RE, type FakeAgents } from '../helpers/agents';
import {
  createProjectViaUi,
  dbFileOf,
  expectErrorCode,
  fillAndSubmitProjectDialog,
  listProjects,
  openNewProjectDialog,
  projectMenu,
  projectsApi,
  quitAndWait,
  stubPicker,
  unwrap,
  type Project,
} from '../helpers/projects';
import {
  apiStatus,
  callApi,
  dbAgentSessions,
  dbEvents,
  dbSessions,
  ensureProject,
  getSession,
  listing,
  refreshSessions,
  sessionItemById,
  sessionItemByTmux,
  sessionsApi,
  unlinkedItem,
} from '../helpers/sessions';
import {
  corruptDb,
  countRows,
  expectPlainShell,
  expectRecoveryPanel,
  lineCount,
  markerCommand,
  paneFormat,
  planItem,
  rawSessionRow,
  recoveryBadge,
  recoveryIds,
  recoveryItem,
  recoveryPanel,
  resultItem,
  settle,
  sha256,
} from '../helpers/restore';
import { TmuxHelper, isPidAlive, uniqueSocketName } from '../helpers/tmux';
import { paneBySession, paneRows, typeInPane } from '../helpers/workspace';

const tmux = new TmuxHelper(uniqueSocketName('termhub_e2e8'));
let tmpRoot: string;
let userDataDir: string;
let claudeConfigDir: string;
let current: LaunchedApp | undefined;
let currentExtraPath: string | undefined;
const spawnedPids: number[] = [];

const SIZE = { cols: 100, rows: 30 } as const;

test.beforeAll(async () => {
  tmpRoot = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'termhub-e2e8-')));
  await tmux.killServer();
});

test.beforeEach(async ({}, testInfo) => {
  userDataDir = realpathSync(mkdtempSync(path.join(tmpRoot, `ud-${testInfo.testId.slice(0, 8)}-`)));
  claudeConfigDir = realpathSync(mkdtempSync(path.join(tmpRoot, `claude-cfg-${testInfo.testId.slice(0, 8)}-`)));
  currentExtraPath = undefined;
  await tmux.killServer();
});

test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) {
    if (current) {
      await testInfo.attach('app-logs.txt', { body: current.logs.join(''), contentType: 'text/plain' });
      const l = await sessionsApi.list(current.page).catch((e) => String(e));
      await testInfo.attach('sessions.json', { body: JSON.stringify(l, null, 2), contentType: 'application/json' });
    }
    const sessions = await tmux.listSessions();
    const panes = await Promise.all(
      sessions.map(async (s) => `--- ${s}\n${await tmux.capturePane(s).catch((e) => String(e))}`),
    );
    await testInfo.attach('tmux-state.txt', {
      body: `socket=${tmux.socket}\nsessions=${sessions.join(',')}\n${panes.join('\n')}`,
      contentType: 'text/plain',
    });
  }
  await quitAndWait(current).catch(() => undefined);
  current = undefined;
  for (const pid of spawnedPids.splice(0)) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // already gone
    }
  }
  await tmux.killServer();
});

test.afterAll(async () => {
  await tmux.killServer();
  if (tmpRoot) rmSync(tmpRoot, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Helpers local to this spec
// ---------------------------------------------------------------------------

async function launch(extraPath?: string): Promise<LaunchedApp> {
  currentExtraPath = extraPath;
  current = await launchApp(tmux.socket, { userDataDir, env: agentTestEnv(claudeConfigDir, extraPath) });
  await waitForReady(current.page);
  return current;
}

async function relaunch(extraPath: string | null | undefined = currentExtraPath): Promise<LaunchedApp> {
  await quit();
  return launch(extraPath ?? undefined);
}

async function quit(): Promise<void> {
  await quitAndWait(current);
  current = undefined;
}

function app(): LaunchedApp {
  if (!current) throw new Error('app not launched');
  return current;
}

/** Simulated Mac reboot: TermHub is closed, the ISOLATED tmux server dies with every process. */
async function simulateReboot(): Promise<void> {
  expect(current, 'TermHub must be closed before the simulated reboot').toBeUndefined();
  await tmux.killServer();
  expect(await tmux.listSessions()).toEqual([]);
  // A real reboot takes time. tmux reports its start time in whole seconds:
  // a server restarted within the same second as a session's last activity
  // would not be judged "restarted after" it (see report).
  await settle(1200);
}

function makeProjectDir(rel: string): string {
  const dir = path.join(tmpRoot, 'projects', `${rel}-${Date.now().toString(36)}`);
  mkdirSync(dir, { recursive: true });
  return realpathSync(dir);
}

async function newProject(rel: string, dir = makeProjectDir(rel)): Promise<Project> {
  const p = await createProjectViaUi(app().page, app().app, dir);
  await ensureProject(app(), p.id);
  return p;
}

function markerFile(label: string): string {
  return path.join(tmpRoot, `marker-${label}-${Date.now().toString(36)}.txt`);
}

/** Shell session through the real IPC; the sidebar is refreshed. */
async function apiShell(
  page: Page,
  projectId: string,
  name: string,
  opts: { command?: string; cwd?: string } = {},
): Promise<TermHubSession> {
  const s = unwrap(
    await sessionsApi.create(page, {
      projectId,
      name,
      agentType: 'shell',
      startup: opts.command !== undefined ? { mode: 'command', command: opts.command } : { mode: 'shell' },
      ...(opts.cwd !== undefined ? { workingDirectory: opts.cwd } : {}),
      ...SIZE,
    }),
    `sessions.create(${name})`,
  );
  await refreshSessions(page);
  await expect(sessionItemById(page, s.id)).toBeVisible();
  expect(await tmux.hasSession(s.tmuxSessionName)).toBe(true);
  return s;
}

/** Agent session (launch mode "new") through the real IPC; waits until the fake recorded its launch. */
async function apiAgent(
  page: Page,
  projectId: string,
  agentType: 'claude-code' | 'codex',
  name: string,
  fakes: FakeAgents,
  agentLaunch: { mode: 'new' } | { mode: 'resume'; externalSessionId: string } = { mode: 'new' },
): Promise<TermHubSession> {
  const fake = agentType === 'codex' ? 'codex' : 'claude';
  const before = fakes.calls(fake).length;
  const s = unwrap(
    await sessionsApi.create(page, {
      projectId,
      name,
      agentType,
      startup: { mode: 'shell' },
      agentLaunch,
      ...SIZE,
    }),
    `sessions.create(${name})`,
  );
  await refreshSessions(page);
  await expect(sessionItemById(page, s.id)).toBeVisible();
  await expect
    .poll(() => fakes.calls(fake).length, { message: `${fake} should have been launched once for ${name}` })
    .toBe(before + 1);
  return s;
}

async function expectStatus(page: Page, id: string, status: SessionStatus | RegExp): Promise<void> {
  if (typeof status === 'string') await expect.poll(() => apiStatus(page, id), { timeout: 15_000 }).toBe(status);
  else await expect.poll(() => apiStatus(page, id), { timeout: 15_000 }).toMatch(status);
}

const LIVE = /^(running|detached)$/;

async function systemInfo(page: Page): Promise<SystemInfo> {
  return unwrap(await callApi<SystemInfo>(page, 'system', 'getInfo'), 'system.getInfo');
}

/** Open the confirmation of the grouped restart from the open panel. */
async function openRestartAll(page: Page) {
  await recoveryPanel(page).getByTestId('recovery-restart-all-btn').click();
  const dialog = page.getByTestId('recovery-restart-all-dialog');
  await expect(dialog).toBeVisible();
  return dialog;
}

// ---------------------------------------------------------------------------
// 1. Simulated reboot: panel, nothing restarted, dismiss/reopen, per-session actions
// ---------------------------------------------------------------------------

test('simulated reboot: recovery panel lists exactly the interrupted sessions, nothing restarted; dismiss/reopen; restart, resume, delete one by one', async () => {
  test.setTimeout(180_000);
  const fakes = makeFakeAgents(tmpRoot, ['claude'], `fake-reboot-${Date.now()}`);
  let { page } = await launch(fakes.dir);
  const project = await newProject('reboot');
  const marker = markerFile('reboot');
  const command = markerCommand(marker, 'REBOOT');
  const plain = await apiShell(page, project.id, 'plain shell');
  const cmd = await apiShell(page, project.id, 'with command', { command });
  const agent = await apiAgent(page, project.id, 'claude-code', 'claude agent', fakes);
  const u1 = agent.externalSessionId ?? '';
  expect(u1).toMatch(UUID_RE);
  await expect.poll(() => lineCount(marker), { message: 'startup command ran once at creation' }).toBe(1);
  // Show the command session in the workspace so the restored layout has a pane for it.
  await sessionItemById(page, cmd.id).click();
  await expect(paneBySession(page, cmd.id)).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
  // No interrupted session yet: no panel, no badge.
  await expect(recoveryPanel(page)).toHaveCount(0);
  await expect(recoveryBadge(page)).toHaveCount(0);

  await quit();
  expect((await tmux.listSessions()).sort(), 'quitting TermHub keeps the tmux sessions').toEqual(
    [plain.tmuxSessionName, cmd.tmuxSessionName, agent.tmuxSessionName].sort(),
  );
  await simulateReboot();

  ({ page } = await launch(fakes.dir));
  const all = [plain.id, cmd.id, agent.id];
  await expectRecoveryPanel(page, all);
  await expect(recoveryPanel(page)).toContainText('3 interrupted sessions');
  await expect(recoveryPanel(page)).toContainText('Their processes and in-memory state are gone; nothing has been restarted.');
  for (const id of all) expect(await apiStatus(page, id)).toBe('recovery_required');
  // Item content: name, project, startup summary, working directory.
  await expect(recoveryItem(page, cmd.id)).toContainText('with command');
  await expect(recoveryItem(page, cmd.id)).toContainText(project.name);
  await expect(recoveryItem(page, cmd.id)).toContainText(command);
  await expect(recoveryItem(page, cmd.id)).toContainText(project.path);
  await expect(recoveryItem(page, plain.id)).toContainText('Login shell');
  await expect(recoveryItem(page, agent.id)).toContainText('Claude');
  // Resume is offered only for the agent session with a recorded id.
  await expect(recoveryItem(page, agent.id).getByTestId('recovery-resume-btn')).toBeVisible();
  await expect(recoveryItem(page, plain.id).getByTestId('recovery-resume-btn')).toHaveCount(0);
  await expect(recoveryItem(page, cmd.id).getByTestId('recovery-resume-btn')).toHaveCount(0);

  // NOTHING was restarted: no tmux server/session, the command and the agent did not run.
  await settle(2500);
  expect(await tmux.listSessions(), 'nothing restarted after the reboot').toEqual([]);
  expect(lineCount(marker), 'startup command not re-run').toBe(1);
  expect(fakes.calls('claude'), 'agent not restarted').toHaveLength(1);

  // Dismiss -> hidden, badge stays; badge -> reopened.
  await recoveryPanel(page).getByTestId('recovery-dismiss-btn').click();
  await expect(recoveryPanel(page)).toHaveCount(0);
  await expect(recoveryBadge(page)).toHaveAttribute('data-count', '3');
  // Honest ended state in the restored pane (not attached, not restarted).
  // Phase 8: the restored workspace is the view shown at launch (no click needed).
  await expect(page.getByTestId('view-workspace')).toBeVisible();
  const pane = paneBySession(page, cmd.id);
  await expect(pane).toBeVisible();
  await expect(pane.getByTestId('session-ended-panel')).toHaveAttribute('data-status', 'recovery_required');
  await expect(pane.getByTestId('session-ended-message')).toContainText('This session was lost');
  expect(await tmux.listSessions()).toEqual([]);
  await recoveryBadge(page).click();
  await expectRecoveryPanel(page, all);

  // Restart the command session from the panel: dialog, command NOT run by default.
  await recoveryItem(page, cmd.id).getByTestId('recovery-restart-btn').click();
  const dialog = page.getByTestId('restart-session-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId('restart-session-run-command')).not.toBeChecked();
  expect(await tmux.listSessions(), 'opening the dialog starts nothing').toEqual([]);
  await dialog.getByTestId('restart-session-confirm').click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  await expectStatus(page, cmd.id, LIVE);
  const cmdNew = await getSession(page, cmd.id);
  expect(cmdNew.tmuxSessionName).not.toBe(cmd.tmuxSessionName);
  await waitForShell(tmux, cmdNew.tmuxSessionName);
  await expectPlainShell(tmux, cmdNew.tmuxSessionName, project.path);
  expect(lineCount(marker), 'restart without the command').toBe(1);
  await expectRecoveryPanel(page, [plain.id, agent.id]);

  // Resume conversation: restart dialog with "resume" preselected, explicit confirmation.
  await recoveryItem(page, agent.id).getByTestId('recovery-resume-btn').click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId('restart-agent-resume')).toBeChecked();
  await settle(500);
  expect(fakes.calls('claude'), 'preselection alone starts nothing').toHaveLength(1);
  await dialog.getByTestId('restart-session-confirm').click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  await expect.poll(() => fakes.calls('claude').length).toBe(2);
  expect(fakes.calls('claude')[1]).toEqual({ argv: ['--resume', u1], cwd: project.path });
  await expectStatus(page, agent.id, LIVE);
  await expectRecoveryPanel(page, [plain.id]);

  // Delete metadata (confirmed) -> nothing left: the panel closes, the badge disappears.
  await recoveryItem(page, plain.id).getByTestId('recovery-delete-btn').click();
  await expect(page.getByTestId('delete-session-dialog')).toBeVisible();
  await page.getByTestId('delete-session-confirm').click();
  await expect(page.getByTestId('delete-session-dialog')).toBeHidden();
  await expect(recoveryPanel(page)).toHaveCount(0);
  await expect(recoveryBadge(page)).toHaveCount(0);
  expect((await listing(page)).sessions.map((s) => s.id).sort()).toEqual([cmd.id, agent.id].sort());
  expect((await tmux.listSessions()).length).toBe(2);

  // Next launch (server alive): no panel, both sessions live again.
  ({ page } = await relaunch());
  await expectStatus(page, cmd.id, LIVE);
  await expectStatus(page, agent.id, LIVE);
  await settle(1000);
  await expect(recoveryPanel(page)).toHaveCount(0);
  await expect(recoveryBadge(page)).toHaveCount(0);
  await quit();
  expect(dbSessions(userDataDir).map((r) => r.id).sort()).toEqual([cmd.id, agent.id].sort());
  expect(lineCount(marker)).toBe(1);
  expect(fakes.calls('claude')).toHaveLength(2);
});

// ---------------------------------------------------------------------------
// 2. Grouped restart as plain shells; missing working dir and moved project skipped
// ---------------------------------------------------------------------------

test('grouped "Restart all as plain shells": login shells only (no command, no agent); missing working dir and moved project skipped; one failure does not stop the others', async () => {
  test.setTimeout(240_000);
  const fakes = makeFakeAgents(tmpRoot, ['claude', 'codex'], `fake-group-${Date.now()}`);
  let { page } = await launch(fakes.dir);
  const projA = await newProject('group-a');
  const subDir = path.join(projA.path, 'sub');
  mkdirSync(subDir);
  const marker = markerFile('group');
  const a1 = await apiShell(page, projA.id, 'A1 plain');
  const a2 = await apiShell(page, projA.id, 'A2 command', { command: markerCommand(marker, 'GROUP') });
  const a3 = await apiAgent(page, projA.id, 'codex', 'A3 codex', fakes);
  const a4 = await apiAgent(page, projA.id, 'claude-code', 'A4 claude', fakes);
  const a5 = await apiShell(page, projA.id, 'A5 in sub', { cwd: subDir });
  expect(a5.workingDirectory).toBe(subDir);
  await expect.poll(() => lineCount(marker)).toBe(1);
  const projBDir = makeProjectDir('group-b');
  const projB = await newProject('group-b', projBDir);
  const b1 = await apiShell(page, projB.id, 'B1 moved project');

  await quit();
  await simulateReboot();
  rmSync(subDir, { recursive: true });
  const movedDir = `${projBDir}-moved`;
  renameSync(projBDir, movedDir);

  ({ page } = await launch(fakes.dir));
  const all = [a1, a2, a3, a4, a5, b1].map((s) => s.id);
  await expectRecoveryPanel(page, all);
  await expect
    .poll(async () => (await listProjects(page)).find((p) => p.id === projB.id)?.availability)
    .not.toBe('available');

  const dialog = await openRestartAll(page);
  await expect(dialog).toContainText('not');
  await expect(dialog.getByTestId('recovery-plan-item')).toHaveCount(6);
  await expect(planItem(page, b1.id)).toHaveAttribute('data-action', 'skip');
  for (const s of [a1, a2, a3, a4, a5]) await expect(planItem(page, s.id)).toHaveAttribute('data-action', 'restart');
  expect(await tmux.listSessions(), 'the confirmation dialog starts nothing').toEqual([]);
  await dialog.getByTestId('recovery-restart-all-confirm').click();

  const result = page.getByTestId('recovery-result');
  await expect(result).toBeVisible({ timeout: 60_000 });
  await expect(result).toHaveAttribute('data-restarted', '4');
  await expect(result).toHaveAttribute('data-skipped', '2');
  await expect(result).toHaveAttribute('data-failed', '0');
  for (const s of [a1, a2, a3, a4]) await expect(resultItem(page, s.id)).toHaveAttribute('data-outcome', 'restarted');
  await expect(resultItem(page, a5.id)).toHaveAttribute('data-outcome', 'skipped');
  await expect(resultItem(page, b1.id)).toHaveAttribute('data-outcome', 'skipped');
  await expect(resultItem(page, a5.id)).toContainText('Working directory missing');

  // Exactly 4 new tmux sessions, each a plain login shell in its working directory.
  const after = (await listing(page)).sessions;
  const byId = new Map(after.map((s) => [s.id, s]));
  const names: string[] = [];
  for (const s of [a1, a2, a3, a4]) {
    const now = byId.get(s.id);
    expect(now?.status, s.name).toMatch(LIVE);
    expect(now?.tmuxSessionName).not.toBe(s.tmuxSessionName);
    names.push(now?.tmuxSessionName ?? '');
  }
  expect((await tmux.listSessions()).sort()).toEqual([...names].sort());
  for (const n of names) {
    await waitForShell(tmux, n);
    await expectPlainShell(tmux, n, projA.path);
  }
  await settle(2000);
  expect(lineCount(marker), 'startup command NOT run by the grouped restart').toBe(1);
  expect(fakes.calls('codex'), 'codex NOT started').toHaveLength(1);
  expect(fakes.calls('claude'), 'claude NOT started').toHaveLength(1);
  expect(byId.get(a5.id)?.status).toBe('recovery_required');
  expect(byId.get(b1.id)?.status).toBe('recovery_required');
  // The recorded conversation id is kept (still resumable later, explicitly).
  expect(byId.get(a4.id)?.externalSessionId).toBe(a4.externalSessionId);

  await dialog.getByRole('button', { name: 'Close' }).first().click();
  await expect(dialog).toBeHidden();
  await expectRecoveryPanel(page, [a5.id, b1.id]);

  // Moved project: "Locate…" points the project to its new folder and rebases
  // the working directory of its sessions (Phase 8); B1 can then be restarted
  // explicitly, as a plain shell in the NEW folder.
  await stubPicker(app().app, movedDir);
  await projectMenu(page, projB.id, 'project-menu-locate');
  await expect
    .poll(async () => (await listProjects(page)).find((p) => p.id === projB.id))
    .toMatchObject({ path: movedDir, availability: 'available' });
  await expect
    .poll(async () => (await listing(page)).sessions.find((s) => s.id === b1.id)?.workingDirectory)
    .toBe(movedDir);
  expect(await apiStatus(page, b1.id), 'Locate does not restart anything').toBe('recovery_required');
  const restartedB1 = await sessionsApi.restart(page, { id: b1.id, runStartupCommand: false, ...SIZE });
  expect(restartedB1.ok, 'restart B1 after Locate').toBe(true);
  const b1Now = (await listing(page)).sessions.find((s) => s.id === b1.id);
  expect(b1Now?.status).toMatch(LIVE);
  await waitForShell(tmux, b1Now?.tmuxSessionName ?? '');
  await expectPlainShell(tmux, b1Now?.tmuxSessionName ?? '', movedDir);

  await quit();
  expect(lineCount(marker)).toBe(1);
  expect(fakes.calls('codex')).toHaveLength(1);
  expect(fakes.calls('claude')).toHaveLength(1);
  // Metadata of the skipped sessions is kept.
  expect(dbSessions(userDataDir).map((r) => r.id).sort()).toEqual([...all].sort());
});

// ---------------------------------------------------------------------------
// 3. Mixed case: server survived for some sessions; unlinked/foreign never touched
// ---------------------------------------------------------------------------

test('mixed case: only the lost sessions are listed; exited and live ones are not; unlinked and foreign tmux sessions are never deleted', async () => {
  test.setTimeout(240_000);
  let { page } = await launch();
  const project = await newProject('mixed');
  const lost1 = await apiShell(page, project.id, 'lost 1');
  const lost2 = await apiShell(page, project.id, 'lost 2');
  await quit();
  await simulateReboot();
  // The server comes back (after the sessions' last activity) with an unlinked
  // managed session and a foreign one, both unknown to TermHub.
  await settle(1200);
  const suffix = Date.now().toString(36);
  const unl = `termhub_e2eunl_${suffix}`;
  const foreign = `foreign_e2e8_${suffix}`;
  for (const name of [unl, foreign]) {
    const r = await tmux.run(['new-session', '-d', '-s', name, '-x', '100', '-y', '30']);
    expect(r.code, r.stderr).toBe(0);
  }
  const unlPid = await tmux.panePid(unl);
  const foreignPid = await tmux.panePid(foreign);

  ({ page } = await launch());
  await expectRecoveryPanel(page, [lost1.id, lost2.id]);
  await expect(unlinkedItem(page, unl)).toBeVisible();
  await expect(unlinkedItem(page, foreign)).toHaveCount(0);
  // A session that survives and one that exits while the server keeps running.
  const alive = await apiShell(page, project.id, 'alive');
  const exited = await apiShell(page, project.id, 'exited');
  await recoveryPanel(page).getByTestId('recovery-dismiss-btn').click();
  await quit();
  await tmux.run(['kill-session', '-t', `=${exited.tmuxSessionName}`]);
  const alivePid = await tmux.panePid(alive.tmuxSessionName);

  ({ page } = await launch());
  // Auto-opened again at this launch, with ONLY the sessions lost with the old server.
  await expectRecoveryPanel(page, [lost1.id, lost2.id]);
  await expectStatus(page, alive.id, LIVE);
  await expectStatus(page, exited.id, 'process_exited');
  expect(await recoveryIds(page)).not.toContain(exited.id);
  await expect(unlinkedItem(page, unl)).toBeVisible();

  const dialog = await openRestartAll(page);
  await expect(dialog.getByTestId('recovery-plan-item')).toHaveCount(2);
  await dialog.getByTestId('recovery-restart-all-confirm').click();
  const result = page.getByTestId('recovery-result');
  await expect(result).toBeVisible({ timeout: 30_000 });
  await expect(result).toHaveAttribute('data-restarted', '2');
  await expect(result).toHaveAttribute('data-failed', '0');
  await dialog.getByRole('button', { name: 'Close' }).first().click();
  // Nothing left: the panel closes by itself and the badge disappears.
  await expect(recoveryPanel(page)).toHaveCount(0);
  await expect(recoveryBadge(page)).toHaveCount(0);

  // Live, unlinked and foreign sessions untouched (same processes).
  expect(await tmux.panePid(alive.tmuxSessionName)).toBe(alivePid);
  expect(await tmux.panePid(unl)).toBe(unlPid);
  expect(await tmux.panePid(foreign)).toBe(foreignPid);
  expect(isPidAlive(unlPid) && isPidAlive(foreignPid) && isPidAlive(alivePid)).toBe(true);
  await expect(unlinkedItem(page, unl)).toBeVisible();
  expect(await apiStatus(page, exited.id), 'exited session not restarted by the grouped action').toBe('process_exited');

  await quit();
  const names = await tmux.listSessions();
  expect(names).toContain(unl);
  expect(names).toContain(foreign);
  expect(names).toContain(alive.tmuxSessionName);
  expect(names).toHaveLength(5);
});

// ---------------------------------------------------------------------------
// 4. Agent uninstalled
// ---------------------------------------------------------------------------

test('agent uninstalled after the reboot: no resume offered, restart with the agent refused (AGENT_UNAVAILABLE, nothing created), shell only works', async () => {
  test.setTimeout(180_000);
  // Codex: the real Claude CLI may be installed on this Mac (it would still be
  // detected once the fake is removed); the Codex fallbacks are disabled by
  // agentTestEnv and no real codex is on the PATH, so removing the fake
  // really uninstalls it for TermHub.
  const fakes = makeFakeAgents(tmpRoot, ['codex'], `fake-gone-${Date.now()}`);
  let { page } = await launch(fakes.dir);
  const project = await newProject('agent-gone');
  const recordedId = '7f9a1c2e-1111-4222-8333-444455556666';
  const c = await apiAgent(page, project.id, 'codex', 'codex gone', fakes, { mode: 'resume', externalSessionId: recordedId });
  expect(c.externalSessionId).toBe(recordedId);
  await quit();
  await simulateReboot();
  rmSync(fakes.executable('codex'));

  ({ page } = await launch(fakes.dir));
  await expectRecoveryPanel(page, [c.id]);
  const codexInfo = unwrap(await agentsApi.list(page, { refresh: true }), 'agents.list').find(
    (a) => a.agentType === 'codex',
  );
  expect(codexInfo?.status).toBe('missing');
  await expect(recoveryItem(page, c.id).getByTestId('recovery-resume-btn')).toHaveCount(0);
  expect((await getSession(page, c.id)).externalSessionId, 'recorded id kept').toBe(recordedId);

  for (const agentAction of ['resume', 'new', 'continue-last', 'picker'] as const) {
    expectErrorCode(
      await sessionsApi.restart(page, { id: c.id, runStartupCommand: false, agentAction, ...SIZE }),
      'AGENT_UNAVAILABLE',
      `restart ${agentAction} with the agent uninstalled`,
    );
  }
  expect(await tmux.listSessions(), 'refused restarts create nothing').toEqual([]);
  expect(await apiStatus(page, c.id)).toBe('recovery_required');

  await recoveryItem(page, c.id).getByTestId('recovery-restart-btn').click();
  const dialog = page.getByTestId('restart-session-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId('restart-agent-unavailable')).toBeVisible();
  await expect(dialog.getByTestId('restart-agent-resume')).toBeDisabled();
  await expect(dialog.getByTestId('restart-agent-none')).toBeChecked();
  await dialog.getByTestId('restart-session-confirm').click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  await expectStatus(page, c.id, LIVE);
  const now = await getSession(page, c.id);
  await waitForShell(tmux, now.tmuxSessionName);
  await expectPlainShell(tmux, now.tmuxSessionName, project.path);
  expect(fakes.calls('codex'), 'only the original launch').toHaveLength(1);
  await quit();
  expect(dbAgentSessions(userDataDir).find((r) => r.session_id === c.id)?.external_session_id).toBe(recordedId);
});

// ---------------------------------------------------------------------------
// 5. Invalid stored external id
// ---------------------------------------------------------------------------

test('invalid recorded conversation id: listing works, id reported as null, resume refused (nothing created), rows not rewritten', async () => {
  test.setTimeout(180_000);
  const fakes = makeFakeAgents(tmpRoot, ['claude'], `fake-badid-${Date.now()}`);
  let { page } = await launch(fakes.dir);
  const project = await newProject('bad-id');
  const c1 = await apiAgent(page, project.id, 'claude-code', 'bad id traversal', fakes);
  const c2 = await apiAgent(page, project.id, 'claude-code', 'bad id long', fakes);
  await quit();
  await simulateReboot();
  const longId = 'a'.repeat(300);
  corruptDb(userDataDir, (db) => {
    const upd = db.prepare('UPDATE agent_sessions SET external_session_id = ? WHERE session_id = ?');
    expect(upd.run('../x', c1.id).changes).toBe(1);
    expect(upd.run(longId, c2.id).changes).toBe(1);
    expect(db.prepare("UPDATE agent_sessions SET metadata = '{bad json' WHERE session_id = ?").run(c2.id).changes).toBe(1);
  });
  const rowsBefore = dbAgentSessions(userDataDir);

  ({ page } = await launch(fakes.dir));
  await expectRecoveryPanel(page, [c1.id, c2.id]);
  const l = await listing(page);
  expect(l.sessions.find((s) => s.id === c1.id)?.externalSessionId).toBeNull();
  expect(l.sessions.find((s) => s.id === c2.id)?.externalSessionId).toBeNull();
  expect(JSON.stringify(l)).not.toContain('../x');
  expect(JSON.stringify(l)).not.toContain(longId);
  await expect(page.getByTestId('recovery-resume-btn')).toHaveCount(0);

  for (const s of [c1, c2]) {
    expectErrorCode(
      await sessionsApi.restart(page, { id: s.id, runStartupCommand: false, agentAction: 'resume', ...SIZE }),
      'AGENT_RESUME_UNSUPPORTED',
      `resume with an invalid recorded id (${s.name})`,
    );
  }
  expect(await tmux.listSessions(), 'refused resumes create nothing').toEqual([]);
  expect(fakes.calls('claude'), 'no CLI received an invalid id').toHaveLength(2);

  // The restart dialog offers no resume; shell only works.
  await recoveryItem(page, c1.id).getByTestId('recovery-restart-btn').click();
  const dialog = page.getByTestId('restart-session-dialog');
  await expect(dialog.getByTestId('restart-agent-resume')).toBeDisabled();
  await expect(dialog.getByTestId('restart-agent-none')).toBeChecked();
  await dialog.getByTestId('restart-session-confirm').click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  await expectStatus(page, c1.id, LIVE);
  expect(fakes.calls('claude')).toHaveLength(2);
  await quit();
  expect(dbAgentSessions(userDataDir), 'agent_sessions rows not rewritten').toEqual(rowsBefore);
  for (const call of fakes.calls('claude')) {
    expect(call.argv.join(' ')).not.toContain('../x');
    expect(call.argv.join(' ')).not.toContain(longId);
  }
});

// ---------------------------------------------------------------------------
// 6. Partially corrupted database
// ---------------------------------------------------------------------------

test('partially corrupted database: app works, bad rows hidden and counted (not deleted), unreadable startup restarts as a plain shell', async () => {
  test.setTimeout(180_000);
  let { page } = await launch();
  const project = await newProject('partial');
  const marker = markerFile('partial');
  const p1 = await apiShell(page, project.id, 'P1 bad startup json', { command: markerCommand(marker, 'PARTIAL') });
  const p2 = await apiShell(page, project.id, 'P2 healthy');
  const p3 = await apiShell(page, project.id, 'P3 empty name');
  const p4 = await apiShell(page, project.id, 'P4 bad type');
  await expect.poll(() => lineCount(marker)).toBe(1);
  await quit();
  const p2Pid = await tmux.panePid(p2.tmuxSessionName);

  corruptDb(userDataDir, (db) => {
    expect(db.prepare("UPDATE sessions SET startup_config = '{not json' WHERE id = ?").run(p1.id).changes).toBe(1);
    expect(db.prepare("UPDATE sessions SET name = '' WHERE id = ?").run(p3.id).changes).toBe(1);
    expect(db.prepare("UPDATE sessions SET created_at = 'not-a-time' WHERE id = ?").run(p4.id).changes).toBe(1);
  });
  const raw3 = rawSessionRow(userDataDir, p3.id);
  const raw4 = rawSessionRow(userDataDir, p4.id);
  expect(raw3?.name).toBe('');
  expect(raw4?.t_created).toBe('text');
  const eventsBefore = countRows(userDataDir, 'session_events');

  ({ page } = await launch());
  const warning = page.getByTestId('unreadable-records-warning');
  await expect(warning).toBeVisible({ timeout: 15_000 });
  await expect(warning).toHaveAttribute('data-count', '2');
  await expect(warning).toContainText('not deleted');
  const l = await listing(page);
  expect(l.unreadableRecords).toBe(2);
  expect(l.sessions.map((s) => s.id).sort()).toEqual([p1.id, p2.id].sort());
  await expect(sessionItemById(page, p3.id)).toHaveCount(0);
  await expect(sessionItemById(page, p4.id)).toHaveCount(0);
  // The hidden row's live tmux session shows up as unlinked; adopting it is refused
  // with an explicit conflict (an unreadable record still holds the name).
  await expect(unlinkedItem(page, p3.tmuxSessionName)).toBeVisible();
  expectErrorCode(
    await sessionsApi.adopt(page, { sessionName: p3.tmuxSessionName, projectId: project.id, name: 'adopt p3' }),
    'RECORD_UNREADABLE_CONFLICT',
    'adopt the tmux session of an unreadable row',
  );
  const p1Now = l.sessions.find((s) => s.id === p1.id);
  expect(p1Now?.startupUnreadable).toBe(true);
  expect(p1Now?.startup).toEqual({ mode: 'shell' });
  expect(l.sessions.find((s) => s.id === p2.id)?.startupUnreadable).toBe(false);

  // The healthy session keeps working (same process, usable terminal).
  await sessionItemById(page, p2.id).click();
  const pane2 = paneBySession(page, p2.id);
  await expect(pane2).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
  expect(await tmux.panePid(p2.tmuxSessionName)).toBe(p2Pid);
  await typeInPane(page, pane2, 'echo PARTIAL_OK_$((40+2))');
  await expect(paneRows(pane2)).toContainText('PARTIAL_OK_42');

  // P1: stop, then restart even WITH runStartupCommand -> plain shell, command not run.
  unwrap(await sessionsApi.stop(page, { id: p1.id, confirm: true }), 'stop P1');
  await expectStatus(page, p1.id, 'process_exited');
  await sessionItemById(page, p1.id).click();
  const pane1 = paneBySession(page, p1.id);
  await expect(pane1.getByTestId('session-ended-panel')).toBeVisible();
  await expect(pane1.getByTestId('startup-unreadable-notice')).toBeVisible();
  await pane1.getByTestId('session-restart-btn').click();
  const dialog = page.getByTestId('restart-session-dialog');
  await expect(dialog.getByTestId('startup-unreadable-notice')).toBeVisible();
  await expect(dialog.getByTestId('restart-session-run-command')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  const restarted = unwrap(
    await sessionsApi.restart(page, { id: p1.id, runStartupCommand: true, ...SIZE }),
    'restart P1 with runStartupCommand',
  );
  await waitForShell(tmux, restarted.tmuxSessionName);
  await expectPlainShell(tmux, restarted.tmuxSessionName, project.path);
  await settle(1500);
  expect(lineCount(marker), 'unreadable startup config: no command typed').toBe(1);

  await quit();
  // Bad rows still there, byte for byte; P1's broken JSON not rewritten.
  expect(rawSessionRow(userDataDir, p3.id)).toEqual(raw3);
  expect(rawSessionRow(userDataDir, p4.id)).toEqual(raw4);
  expect(rawSessionRow(userDataDir, p1.id)?.startup_config).toBe('{not json');
  expect(countRows(userDataDir, 'sessions')).toBe(4);
  expect(countRows(userDataDir, 'session_events')).toBeGreaterThanOrEqual(eventsBefore);
  // Their tmux sessions were never killed.
  expect(await tmux.hasSession(p3.tmuxSessionName)).toBe(true);
  expect(await tmux.hasSession(p4.tmuxSessionName)).toBe(true);
});

// ---------------------------------------------------------------------------
// 6a. Unreadable records holding a key: clear conflict, explicit confirmed removal
// ---------------------------------------------------------------------------

test('unreadable records: adopt / add project give a clear conflict; review lists them; confirmed removal frees the tmux session and the folder (tmux untouched)', async () => {
  test.setTimeout(180_000);
  let { page } = await launch();
  const project = await newProject('rr-main');
  const s = await apiShell(page, project.id, 'R1 will be unreadable');
  await waitForShell(tmux, s.tmuxSessionName);
  const pid = await tmux.panePid(s.tmuxSessionName);
  const otherDir = makeProjectDir('rr-other');
  const other = await newProject('rr-other', otherDir);
  await quit();
  corruptDb(userDataDir, (db) => {
    expect(db.prepare("UPDATE sessions SET name = '' WHERE id = ?").run(s.id).changes).toBe(1);
    expect(db.prepare("UPDATE projects SET name = '' WHERE id = ?").run(other.id).changes).toBe(1);
  });

  ({ page } = await launch());
  const warning = page.getByTestId('unreadable-records-warning');
  await expect(warning).toHaveAttribute('data-count', '2', { timeout: 15_000 });
  expect((await listProjects(page)).map((p) => p.id)).toEqual([project.id]);

  // Clear conflicts instead of misleading errors.
  expectErrorCode(
    await sessionsApi.adopt(page, { sessionName: s.tmuxSessionName, projectId: project.id, name: 'adopt R1' }),
    'RECORD_UNREADABLE_CONFLICT',
    'adopt held by an unreadable session row',
  );
  await openNewProjectDialog(page, app().app, otherDir);
  await fillAndSubmitProjectDialog(page, {});
  await expect(page.getByTestId('project-dialog-error')).toContainText('unreadable record');
  // The conflict offers the review, which opens on top of the project dialog.
  await page.getByTestId('unreadable-conflict-review-btn').click();
  const dialog = page.getByTestId('unreadable-records-dialog');
  await expect(dialog).toBeVisible();
  const items = dialog.getByTestId('unreadable-record-item');
  await expect(items).toHaveCount(2);
  const sessionItem = dialog.locator(`[data-testid="unreadable-record-item"][data-table="sessions"][data-record-id="${s.id}"]`);
  const projectItemRow = dialog.locator(`[data-testid="unreadable-record-item"][data-table="projects"][data-record-id="${other.id}"]`);
  await expect(sessionItem).toContainText(s.tmuxSessionName);
  await expect(projectItemRow).toContainText(otherDir);

  // Cancel the confirmation: nothing deleted.
  await sessionItem.getByTestId('unreadable-record-delete-btn').click();
  const confirm = page.getByTestId('unreadable-record-delete-dialog');
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toBeHidden();
  expect(countRows(userDataDir, 'sessions')).toBe(1);

  // Confirm: the session metadata goes, its tmux session keeps running (same PID).
  await sessionItem.getByTestId('unreadable-record-delete-btn').click();
  await page.getByTestId('unreadable-record-delete-confirm').click();
  await expect(sessionItem).toHaveCount(0);
  expect(await tmux.hasSession(s.tmuxSessionName)).toBe(true);
  expect(await tmux.panePid(s.tmuxSessionName)).toBe(pid);
  await projectItemRow.getByTestId('unreadable-record-delete-btn').click();
  await page.getByTestId('unreadable-record-delete-confirm').click();
  await expect(projectItemRow).toHaveCount(0);
  expect(existsDir(otherDir), 'the folder is never touched').toBe(true);
  await expect(page.getByTestId('unreadable-records-warning')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  // Freed: the folder can be added and the tmux session adopted (same process).
  const re = unwrap(await projectsApi.create(page, { path: otherDir }), 'add the freed folder');
  expect(re.path).toBe(otherDir);
  const adopted = unwrap(
    await sessionsApi.adopt(page, { sessionName: s.tmuxSessionName, projectId: project.id, name: 'adopted R1' }),
    'adopt after removal',
  );
  expect(adopted.tmuxSessionName).toBe(s.tmuxSessionName);
  expect(await tmux.panePid(s.tmuxSessionName)).toBe(pid);
  await quit();
});

function existsDir(dir: string): boolean {
  try {
    return statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// 6b. Invalid enum value (CHECK constraint bypassed) in one session row
// ---------------------------------------------------------------------------

test('partially corrupted database: one row with an invalid status enum is hidden and counted, the database stays usable', async () => {
  test.setTimeout(120_000);
  let { page } = await launch();
  const project = await newProject('enum');
  const good = await apiShell(page, project.id, 'E1 healthy');
  const bad = await apiShell(page, project.id, 'E2 bad enum');
  await quit();
  corruptDb(userDataDir, (db) => {
    expect(db.prepare("UPDATE sessions SET status = 'bogus' WHERE id = ?").run(bad.id).changes).toBe(1);
  });
  const rawBad = rawSessionRow(userDataDir, bad.id);
  expect(rawBad?.status).toBe('bogus');

  ({ page } = await launch());
  const info = await systemInfo(page);
  expect(info.database.status, `database status: ${JSON.stringify(info.database)}`).toBe('ready');
  await expect(page.getByTestId('unreadable-records-warning')).toHaveAttribute('data-count', '1', { timeout: 15_000 });
  const l = await listing(page);
  expect(l.sessions.map((s) => s.id)).toEqual([good.id]);
  await expect(unlinkedItem(page, bad.tmuxSessionName)).toBeVisible();
  await quit();
  expect(rawSessionRow(userDataDir, bad.id)).toEqual(rawBad);
});

// ---------------------------------------------------------------------------
// 7. Unreadable database -> degraded mode -> explicit recovery
// ---------------------------------------------------------------------------

test('unreadable database: degraded mode, terminal usable; confirmed recovery keeps the original bytes, new database works, live tmux sessions adoptable', async () => {
  test.setTimeout(180_000);
  let { page } = await launch();
  const project = await newProject('unreadable');
  const s = await apiShell(page, project.id, 'survivor');
  await quit();
  const sPid = await tmux.panePid(s.tmuxSessionName);

  const dbFile = dbFileOf(userDataDir);
  for (const suffix of ['-wal', '-shm', '-journal']) rmSync(dbFile + suffix, { force: true });
  const garbage = Buffer.concat([Buffer.from('THIS IS NOT A SQLITE DATABASE\n'.repeat(64)), randomBytes(8192)]);
  writeFileSync(dbFile, garbage, { mode: 0o600 });
  const walGarbage = randomBytes(4096);
  writeFileSync(`${dbFile}-wal`, walGarbage, { mode: 0o600 });
  const hash = sha256(dbFile);
  const walHash = sha256(`${dbFile}-wal`);

  ({ page } = await launch());
  const notice = page.getByTestId('database-error');
  await expect(notice).toBeVisible({ timeout: 15_000 });
  await expect(notice).toHaveAttribute('data-recoverable', 'true');
  await expect(notice).toContainText(dbFile);
  const info = await systemInfo(page);
  expect(info.database).toMatchObject({ status: 'error', recoverable: true });
  // No recovery panel in degraded mode, files untouched by the launch.
  await expect(recoveryPanel(page)).toHaveCount(0);
  expect(sha256(dbFile)).toBe(hash);
  expect(sha256(`${dbFile}-wal`)).toBe(walHash);

  // Settings > Diagnostics shows the same block; the floating notice is hidden there.
  await page.getByTestId('nav-settings').click();
  await expect(page.getByTestId('view-settings')).toBeVisible();
  await page.getByTestId('settings-nav-diagnostics').click();
  await expect(page.getByTestId('database-error')).toHaveCount(1);
  await page.getByTestId('nav-workspace').click();
  await expect(page.getByTestId('database-error')).toHaveCount(1);

  // Degraded mode: the live tmux session is listed as unlinked and usable.
  await expect(unlinkedItem(page, s.tmuxSessionName)).toBeVisible();
  await unlinkedItem(page, s.tmuxSessionName).click();
  await expect.poll(() => tmux.clientCount(s.tmuxSessionName)).toBe(1);
  await page.getByTestId('terminal-container').first().click();
  await page.keyboard.type('echo DEGRADED_OK_$((40+2))', { delay: 5 });
  await page.keyboard.press('Enter');
  await expect.poll(() => tmux.capturePane(s.tmuxSessionName)).toContain('DEGRADED_OK_42');

  // Recovery: button -> confirmation -> cancel does nothing.
  await notice.getByTestId('database-recover-btn').click();
  const confirmDialog = page.getByTestId('database-recover-dialog');
  await expect(confirmDialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(confirmDialog).toBeHidden();
  expect(sha256(dbFile), 'cancel leaves the file').toBe(hash);
  await notice.getByTestId('database-recover-btn').click();
  await expect(confirmDialog).toBeVisible();
  await confirmDialog.getByTestId('database-recover-confirm').click();

  const recovered = page.getByTestId('database-recovered').first();
  await expect(recovered).toBeVisible({ timeout: 15_000 });
  const backupPath = (await recovered.getAttribute('data-backup-path')) ?? '';
  expect(path.dirname(backupPath)).toBe(path.dirname(dbFile));
  expect(path.basename(backupPath)).toMatch(new RegExp(`^${DB_FILE_NAME.replace('.', '\\.')}\\.corrupt-[0-9TZ-]+$`));
  expect(readFileSync(backupPath).equals(garbage), 'backup = original bytes').toBe(true);
  expect(readFileSync(`${backupPath}-wal`).equals(walGarbage), 'wal set aside byte-identical').toBe(true);
  const files = readdirSync(userDataDir).filter((f) => f.startsWith(DB_FILE_NAME));
  // Set aside together: the file, its -wal (and the -shm SQLite created while probing it, if any).
  const setAside = files.filter((f) => f.includes('.corrupt-')).map((f) => f.slice(path.basename(backupPath).length));
  expect(setAside.filter((suffix) => suffix !== '-shm').sort()).toEqual(['', '-wal']);
  await expect(page.getByTestId('database-error')).toHaveCount(0);
  expect((await systemInfo(page)).database.status).toBe('ready');
  // A second recovery is refused (status no longer error).
  expectErrorCode(
    await callApi(page, 'system', 'recoverDatabase', { confirm: true }),
    'DATABASE_NOT_RECOVERABLE',
    'second recovery',
  );

  // New database works; the live session is unlinked and adoptable, never restarted.
  expect(await tmux.panePid(s.tmuxSessionName)).toBe(sPid);
  await expect(unlinkedItem(page, s.tmuxSessionName)).toBeVisible();
  const project2 = await newProject('unreadable', project.path);
  await unlinkedItem(page, s.tmuxSessionName).getByTestId('unlinked-adopt').click();
  await expect(page.getByTestId('adopt-session-dialog')).toBeVisible();
  await page.getByTestId('adopt-session-project').selectOption(project2.id);
  await page.getByTestId('adopt-session-name').fill('adopted survivor');
  await page.getByTestId('adopt-session-submit').click();
  await expect(page.getByTestId('adopt-session-dialog')).toBeHidden();
  await expect(sessionItemByTmux(page, s.tmuxSessionName)).toBeVisible();
  expect(await tmux.panePid(s.tmuxSessionName), 'adopt never restarts').toBe(sPid);
  expect(await tmux.capturePane(s.tmuxSessionName)).toContain('DEGRADED_OK_42');

  // Persisted in the new database across a relaunch.
  ({ page } = await relaunch());
  await expect(page.getByTestId('database-error')).toHaveCount(0);
  expect((await listing(page)).sessions.map((x) => x.tmuxSessionName)).toEqual([s.tmuxSessionName]);
  await quit();
  expect(readFileSync(backupPath).equals(garbage)).toBe(true);
  expect(statSync(dbFile).mode & 0o777).toBe(0o600);
});

// ---------------------------------------------------------------------------
// 8. Founding test (unchanged guarantee)
// ---------------------------------------------------------------------------

test('founding test: quit -> tmux processes keep running -> relaunch -> re-attached without loss, no recovery panel', async () => {
  test.setTimeout(180_000);
  let { page } = await launch();
  const project = await newProject('founding');
  const sessions = [await apiShell(page, project.id, 'found A'), await apiShell(page, project.id, 'found B')];
  const ticks: string[] = [];
  const pids: number[] = [];
  for (const [i, s] of sessions.entries()) {
    await sessionItemById(page, s.id).click();
    const pane = paneBySession(page, s.id);
    await expect(pane).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
    await waitForShell(tmux, s.tmuxSessionName);
    const tick = path.join(tmpRoot, `tick-${i}-${Date.now().toString(36)}.txt`);
    ticks.push(tick);
    await typeInPane(page, pane, `echo FOUND_${i}_$((20+22)); while :; do echo t >> ${tick}; sleep 0.2; done`);
    await expect(paneRows(pane)).toContainText(`FOUND_${i}_42`);
    pids.push(await tmux.panePid(s.tmuxSessionName));
  }
  await quit();
  const sizes = ticks.map((t) => lineCount(t));
  await settle(1500);
  ticks.forEach((t, i) => expect(lineCount(t), 'process keeps running while TermHub is closed').toBeGreaterThan(sizes[i] ?? 0));

  ({ page } = await launch());
  for (const [i, s] of sessions.entries()) {
    await expectStatus(page, s.id, LIVE);
    expect(await tmux.panePid(s.tmuxSessionName)).toBe(pids[i]);
    await sessionItemById(page, s.id).click();
    const pane = paneBySession(page, s.id);
    await expect(pane).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
    await expect(paneRows(pane)).toContainText(`FOUND_${i}_42`);
  }
  await settle(500);
  await expect(recoveryPanel(page)).toHaveCount(0);
  await expect(recoveryBadge(page)).toHaveCount(0);
  const s2 = ticks.map((t) => lineCount(t));
  await settle(1000);
  ticks.forEach((t, i) => expect(lineCount(t)).toBeGreaterThan(s2[i] ?? 0));
});

// ---------------------------------------------------------------------------
// 9. Reconciliation idempotence over 3 relaunches
// ---------------------------------------------------------------------------

test('reconciliation is idempotent over 3 relaunches after a simulated reboot', async () => {
  test.setTimeout(240_000);
  const fakes = makeFakeAgents(tmpRoot, ['codex'], `fake-idem-${Date.now()}`);
  let { page } = await launch(fakes.dir);
  const project = await newProject('idem');
  const marker = markerFile('idem');
  const created = [
    await apiShell(page, project.id, 'idem plain'),
    await apiShell(page, project.id, 'idem cmd', { command: markerCommand(marker, 'IDEM') }),
    await apiAgent(page, project.id, 'codex', 'idem codex', fakes),
  ];
  await expect.poll(() => lineCount(marker)).toBe(1);
  const ids = created.map((s) => s.id);
  await quit();
  await simulateReboot();

  let snapshot: string | null = null;
  let eventCount = -1;
  for (let i = 1; i <= 3; i += 1) {
    ({ page } = await launch(fakes.dir));
    await expectRecoveryPanel(page, ids);
    for (const id of ids) expect(await apiStatus(page, id)).toBe('recovery_required');
    await settle(1500);
    expect(await tmux.listSessions(), `launch ${i}: nothing started`).toEqual([]);
    await quit();
    const rows = JSON.stringify(dbSessions(userDataDir));
    const events = dbEvents(userDataDir);
    if (snapshot === null) {
      snapshot = rows;
      eventCount = events.length;
      // Exactly one "lost" event per session, written by the first reconciliation.
      for (const id of ids) expect(events.filter((e) => e.session_id === id && e.event_type === 'lost')).toHaveLength(1);
    } else {
      expect(rows, `launch ${i}: session rows unchanged`).toBe(snapshot);
      expect(events.length, `launch ${i}: no new events`).toBe(eventCount);
    }
  }
  expect(lineCount(marker)).toBe(1);
  expect(fakes.calls('codex')).toHaveLength(1);
});
