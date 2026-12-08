/**
 * Phase 4 acceptance tests: Session Manager (IMPLEMENTATION_PLAN.md §7,
 * CAHIER_DES_CHARGES.md §5, CLAUDE.md §5 rules 1-10).
 *
 * Real, non-simulated: the built Electron app, real SQLite, real tmux on a
 * unique test socket, real shells. The only stub is the native folder picker
 * (dialog.showOpenDialog in Main), which Playwright cannot drive.
 *
 * Isolation: every test has its own user-data dir (own termhub.db) and starts
 * from an empty tmux server on the TEST socket; afterEach kills only that
 * server and the background loops started by the test. The real `termhub`
 * socket and the user's sessions are never touched.
 */
import { expect, test, type Page } from '@playwright/test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SessionStatus } from '../../packages/shared/src/ipc';
import { launchApp, inShownTab, runInTerminal, shownTerminal, terminalRows, waitForReady, waitForShell, type LaunchedApp } from '../helpers/app';
import {
  createProjectViaUi,
  expectErrorCode,
  projectItem,
  projectsApi,
  quitAndWait,
  stubPicker,
  unwrap,
  workspaceApi,
  type Project,
} from '../helpers/projects';
import {
  activeSessionItem,
  apiStatus,
  createSessionViaUi,
  dbEvents,
  dbSessions,
  ensureProject,
  expectEventsClean,
  getSession,
  listing,
  openNewSessionDialog,
  refreshSessions,
  sessionItemById,
  sessionItemByTmux,
  sessionMenu,
  sessionsApi,
  sidebarTmuxOrder,
  unlinkedItem,
  type CreatedSession,
} from '../helpers/sessions';
import { TmuxHelper, isPidAlive, parentPid, uniqueSocketName } from '../helpers/tmux';
import { paneBySession } from '../helpers/workspace';

const tmux = new TmuxHelper(uniqueSocketName('termhub_e2e4'));
let tmpRoot: string;
let userDataDir: string;
let current: LaunchedApp | undefined;
/** PIDs of background loops started by the tests, killed in afterEach. */
const spawnedPids: number[] = [];

const UNKNOWN_UUID = '00000000-0000-4000-8000-000000000000';
const MSG_EXITED = 'The process exited.';
const MSG_LOST_1 = 'This session was lost';
const MSG_LOST_2 = 'cannot be restored';

test.beforeAll(async () => {
  tmpRoot = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'termhub-e2e4-')));
  await tmux.killServer();
});

test.beforeEach(async ({}, testInfo) => {
  userDataDir = realpathSync(mkdtempSync(path.join(tmpRoot, `ud-${testInfo.testId.slice(0, 8)}-`)));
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
    const clients = await tmux.run(['list-clients', '-F', '#{client_pid} #{session_name}']);
    await testInfo.attach('tmux-state.txt', {
      body: `socket=${tmux.socket}\nsessions=${sessions.join(',')}\nclients=${clients.stdout}\n${panes.join('\n')}`,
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

async function launch(): Promise<LaunchedApp> {
  current = await launchApp(tmux.socket, { userDataDir });
  await waitForReady(current.page);
  return current;
}

async function relaunch(): Promise<LaunchedApp> {
  await quitAndWait(current);
  current = undefined;
  return launch();
}

async function quit(): Promise<void> {
  await quitAndWait(current);
  current = undefined;
}

function app(): LaunchedApp {
  if (!current) throw new Error('app not launched');
  return current;
}

/** Project folder under the canonical temp root (with optional subfolders). */
function makeProjectDir(rel: string): string {
  const dir = path.join(tmpRoot, 'projects', rel);
  mkdirSync(dir, { recursive: true });
  return realpathSync(dir);
}

async function newProject(rel: string): Promise<Project> {
  const p = await createProjectViaUi(app().page, app().app, makeProjectDir(rel));
  await ensureProject(app(), p.id);
  return p;
}

async function create(opts: Parameters<typeof createSessionViaUi>[2] = {}): Promise<CreatedSession> {
  return createSessionViaUi(app(), tmux, opts);
}

async function paneFormat(session: string, format: string): Promise<string> {
  const r = await tmux.run(['display-message', '-p', '-t', `=${session}:`, format]);
  return r.stdout.trim();
}

/** Visible xterm rows (DOM renderer), nbsp-normalized and trimmed. */
async function visibleLines(page: Page): Promise<string[]> {
  const raw = await terminalRows(page).locator(':scope > div').allTextContents();
  return raw.map((l) => l.replace(/ /g, ' ').trim());
}

async function waitAttached(page: Page, s: CreatedSession | { id: string; tmuxName: string }): Promise<void> {
  await expect(sessionItemById(page, s.id)).toHaveAttribute('aria-current', 'true', { timeout: 15_000 });
  await expect(page.getByTestId('terminal-status')).toHaveAttribute('data-status', 'attached', { timeout: 15_000 });
  await expect.poll(() => tmux.clientCount(s.tmuxName), { message: `${s.tmuxName} should have 1 client` }).toBe(1);
  await expect(shownTerminal(page)).toBeVisible();
}

/** Status of a session as shown in the sidebar (item + badge) and as reported by Main. */
async function expectStatus(page: Page, id: string, status: SessionStatus, timeout = 15_000): Promise<void> {
  const item = sessionItemById(page, id);
  await expect(item).toHaveAttribute('data-status', status, { timeout });
  await expect(item.getByTestId('session-status')).toHaveAttribute('data-status', status, { timeout });
  await expect.poll(() => apiStatus(page, id), { timeout }).toBe(status);
}

/** Exact lines of the pane matching `^text$`. */
async function paneLineCount(session: string, text: string): Promise<number> {
  const pane = await tmux.capturePane(session, 2000);
  return pane.split('\n').filter((l) => l.trim() === text).length;
}

function lineCount(file: string): number {
  return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).length : 0;
}

interface Ticker {
  pid: number;
  tickFile: string;
}

function sizeOf(file: string): number {
  return existsSync(file) ? statSync(file).size : 0;
}

/** Identifiable background loop (pid file + growing tick file), child of the pane shell. */
async function startTicker(page: Page, session: string, label: string): Promise<Ticker> {
  const dir = mkdtempSync(path.join(tmpRoot, `${label}-`));
  const pidFile = path.join(dir, 'pid');
  const tickFile = path.join(dir, 'ticks');
  await runInTerminal(page, `sh -c 'echo $$ > ${pidFile}; while :; do echo tick >> ${tickFile}; sleep 0.2; done' &`);
  await expect
    .poll(() => (existsSync(pidFile) ? readFileSync(pidFile, 'utf8').trim() : ''), {
      message: 'background loop should write its pid file',
      timeout: 10_000,
    })
    .toMatch(/^\d+$/);
  const pid = Number.parseInt(readFileSync(pidFile, 'utf8').trim(), 10);
  spawnedPids.push(pid);
  expect(await parentPid(pid)).toBe(await tmux.panePid(session));
  return { pid, tickFile };
}

async function expectTickerAlive(t: Ticker): Promise<void> {
  expect(isPidAlive(t.pid), `ticker pid ${t.pid} should be alive`).toBe(true);
  const start = sizeOf(t.tickFile);
  await expect
    .poll(() => sizeOf(t.tickFile), { message: 'tick file should keep growing', timeout: 5_000 })
    .toBeGreaterThan(start);
}

async function stopViaMenu(page: Page, id: string): Promise<void> {
  await sessionMenu(page, id, 'session-action-stop');
  await expect(page.getByTestId('stop-session-dialog')).toBeVisible();
  await page.getByTestId('stop-session-confirm').click();
  await expect(page.getByTestId('stop-session-dialog')).toBeHidden();
}

function note(type: string, description: string): void {
  test.info().annotations.push({ type, description });
  console.log(`[phase4] ${type}: ${description}`);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// Creation: several sessions, shell and command mode
// ---------------------------------------------------------------------------

test('several independent sessions in one project: shell + command mode, Ctrl+C returns to the shell', async () => {
  test.setTimeout(120_000);
  const { page } = await launch();
  const project = await newProject('multi');

  // Shell mode, default name.
  await ensureProject(app(), project.id);
  await openNewSessionDialog(page);
  await expect(page.getByTestId('new-session-agent-shell')).toBeEnabled();
  // Phase 5: agent entries are enabled exactly when detected as available
  // (machine-dependent; covered in detail by phase5-agent-manager.spec.ts).
  for (const agent of ['claude-code', 'codex']) {
    const btn = page.getByTestId(`new-session-agent-${agent}`);
    await expect(btn).toHaveAttribute('data-agent-status', /^(available|missing|unsupported|error)$/);
    if ((await btn.getAttribute('data-agent-status')) === 'available') await expect(btn).toBeEnabled();
    else await expect(btn).toBeDisabled();
  }
  await expect(page.getByTestId('new-session-cwd')).toContainText(project.path);
  const defaultName = (await page.getByTestId('new-session-name').getAttribute('placeholder')) ?? '';
  expect(defaultName).toMatch(/\S/);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('new-session-dialog')).toBeHidden();

  const shell = await create({ project: project.id });
  expect(shell.session.name).toBe(defaultName);
  expect(shell.session.startup).toEqual({ mode: 'shell' });
  expect(shell.session.agentType).toBe('shell');
  expect(shell.session.workingDirectory).toBe(project.path);
  await waitAttached(page, shell);
  await expect(page.getByTestId('session-info-name')).toContainText(defaultName);
  await waitForShell(tmux, shell.tmuxName);
  await runInTerminal(page, 'echo P4_SHELL_$((2+3))');
  await expect.poll(() => paneLineCount(shell.tmuxName, 'P4_SHELL_5')).toBe(1);

  // Command mode: typed ONCE into the login shell, output exactly once.
  const cmd = 'echo P4_CMD_$((6*7))';
  const withCmd = await create({ project: project.id, name: 'cmd session', command: cmd });
  expect(withCmd.session.startup).toEqual({ mode: 'command', command: cmd });
  await waitAttached(page, withCmd);
  await expect.poll(() => paneLineCount(withCmd.tmuxName, 'P4_CMD_42'), { timeout: 15_000 }).toBe(1);
  await sleep(1500);
  expect(await paneLineCount(withCmd.tmuxName, 'P4_CMD_42'), 'command runs exactly once').toBe(1);
  await expect(terminalRows(page)).toContainText('P4_CMD_42');
  // The shell stays usable afterwards.
  await waitForShell(tmux, withCmd.tmuxName);
  await runInTerminal(page, 'echo AFTER_CMD_$((1+1))');
  await expect.poll(() => paneLineCount(withCmd.tmuxName, 'AFTER_CMD_2')).toBe(1);

  // Long command: Ctrl+C returns to the same login shell.
  const long = await create({ project: project.id, name: 'long', command: 'sleep 300' });
  await waitAttached(page, long);
  const longShell = await tmux.panePid(long.tmuxName);
  await expect.poll(() => paneFormat(long.tmuxName, '#{pane_current_command}'), { timeout: 15_000 }).toBe('sleep');
  await shownTerminal(page).click();
  await page.keyboard.press('Control+c');
  await expect.poll(() => paneFormat(long.tmuxName, '#{pane_current_command}')).not.toBe('sleep');
  expect(await tmux.panePid(long.tmuxName), 'same shell after Ctrl+C').toBe(longShell);
  expect(isPidAlive(longShell)).toBe(true);
  await waitForShell(tmux, long.tmuxName);
  await runInTerminal(page, 'echo AFTER_CTRLC_$((3+4))');
  await expect.poll(() => paneLineCount(long.tmuxName, 'AFTER_CTRLC_7')).toBe(1);
  await expect(sessionItemById(page, long.id)).toHaveAttribute('data-status', 'running');

  // Three distinct identities, independent sessions.
  const all = [shell, withCmd, long];
  expect(new Set(all.map((s) => s.id)).size).toBe(3);
  expect(new Set(all.map((s) => s.tmuxName)).size).toBe(3);
  for (const s of all) {
    expect(s.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(s.tmuxName.startsWith('termhub_')).toBe(true);
    expect(s.tmuxName, 'tmux name is not derived from the TermHub id').not.toContain(s.id);
    expect(s.tmuxName).not.toContain(s.id.replace(/-/g, ''));
  }
  const pids = await Promise.all(all.map((s) => tmux.panePid(s.tmuxName)));
  expect(new Set(pids).size).toBe(3);
  expect(await paneLineCount(shell.tmuxName, 'P4_CMD_42')).toBe(0);
  expect(await paneLineCount(long.tmuxName, 'P4_CMD_42')).toBe(0);
  expect(await paneLineCount(withCmd.tmuxName, 'P4_SHELL_5')).toBe(0);
  // Live tabs: each session opened in its own tab and the (<= 6) live tabs stay
  // attached, so all three are running (before: only the shown one).
  await expectStatus(page, long.id, 'running');
  await expectStatus(page, shell.id, 'running');
  await expectStatus(page, withCmd.id, 'running');
  for (const s of all) expect(await tmux.clientCount(s.tmuxName), `${s.tmuxName}: one client`).toBe(1);
  // The sidebar lists the project's sessions in creation order.
  expect(await sidebarTmuxOrder(page)).toEqual(all.map((s) => s.tmuxName));

  const final = await listing(page);
  await quit();

  // Database (read-only, app closed): statuses match, startup config stored as specified, no command in events.
  const rows = dbSessions(userDataDir);
  for (const s of all) {
    const row = rows.find((r) => r.id === s.id)!;
    expect(row.tmux_session_name).toBe(s.tmuxName);
    expect(row.project_id).toBe(project.id);
  }
  expect(JSON.parse(rows.find((r) => r.id === withCmd.id)!.startup_config ?? 'null')).toEqual({
    version: 1,
    mode: 'command',
    command: cmd,
  });
  expect(JSON.parse(rows.find((r) => r.id === shell.id)!.startup_config ?? 'null')).toEqual({ version: 1, mode: 'shell' });
  // Statuses on disk are the last reconciled ones (the quit may detach the shown one).
  for (const s of final.sessions) {
    const row = rows.find((r) => r.id === s.id)!;
    expect(['running', 'detached'], `${s.name} live on disk`).toContain(row.status);
    if (s.status === 'detached') expect(row.status).toBe('detached');
  }
  const events = expectEventsClean(userDataDir, [cmd, 'P4_CMD', 'sleep 300', 'P4_SHELL', 'AFTER_CMD']);
  for (const s of all) {
    expect(events.filter((e) => e.session_id === s.id).map((e) => e.event_type)).toEqual(['created']);
  }
});

// ---------------------------------------------------------------------------
// Working directory
// ---------------------------------------------------------------------------

test('working directory: custom subfolder, default project folder, invalid directory refused', async () => {
  const { page } = await launch();
  const project = await newProject('cwd');
  const sub = makeProjectDir('cwd/sub/deeper');
  const notADir = path.join(project.path, 'file.txt');
  writeFileSync(notADir, 'x\n');

  const custom = await create({ project: project.id, name: 'in sub', cwd: sub });
  expect(custom.session.workingDirectory).toBe(sub);
  await waitAttached(page, custom);
  await waitForShell(tmux, custom.tmuxName);
  expect(await paneFormat(custom.tmuxName, '#{pane_current_path}')).toBe(sub);
  await runInTerminal(page, 'echo "P4PWD:$(pwd -P)"');
  await expect.poll(() => paneLineCount(custom.tmuxName, `P4PWD:${sub}`)).toBe(1);

  const dflt = await create({ project: project.id, name: 'default cwd' });
  expect(dflt.session.workingDirectory).toBe(project.path);
  await waitForShell(tmux, dflt.tmuxName);
  expect(await paneFormat(dflt.tmuxName, '#{pane_current_path}')).toBe(project.path);

  // Browse then reset brings the project folder back.
  await openNewSessionDialog(page);
  await stubPicker(app().app, sub);
  await page.getByTestId('new-session-cwd-browse').click();
  await expect(page.getByTestId('new-session-cwd')).toContainText(sub);
  await page.getByTestId('new-session-cwd-reset').click();
  await expect(page.getByTestId('new-session-cwd')).toContainText(project.path);
  await expect(page.getByTestId('new-session-cwd')).not.toContainText('deeper');

  // A folder that vanished between picking and submitting: refused, nothing created.
  const before = await tmux.listSessions();
  const beforeIds = (await listing(page)).sessions.map((s) => s.id);
  const gone = makeProjectDir('cwd/vanishing');
  await stubPicker(app().app, gone);
  await page.getByTestId('new-session-cwd-browse').click();
  await expect(page.getByTestId('new-session-cwd')).toContainText('vanishing');
  rmSync(gone, { recursive: true, force: true });
  await page.getByTestId('new-session-submit').click();
  await expect(page.getByTestId('new-session-error')).toHaveAttribute('data-error-code', 'WORKING_DIRECTORY_INVALID');
  await expect(page.getByTestId('new-session-dialog')).toBeVisible();
  await page.keyboard.press('Escape');

  // Through the API.
  const base = { projectId: project.id, agentType: 'shell', startup: { mode: 'shell' }, cols: 80, rows: 24 };
  expectErrorCode(
    await sessionsApi.create(page, { ...base, workingDirectory: path.join(project.path, 'nope') }),
    'WORKING_DIRECTORY_INVALID',
    'nonexistent dir',
  );
  expectErrorCode(
    await sessionsApi.create(page, { ...base, workingDirectory: notADir }),
    'WORKING_DIRECTORY_INVALID',
    'file instead of dir',
  );
  expectErrorCode(
    await sessionsApi.create(page, { ...base, workingDirectory: 'relative/dir' }),
    'VALIDATION_ERROR',
    'relative dir',
  );
  expect((await tmux.listSessions()).sort()).toEqual(before.sort());
  expect((await listing(page)).sessions.map((s) => s.id)).toEqual(beforeIds);
});

// ---------------------------------------------------------------------------
// Rename, shortcuts, navigation
// ---------------------------------------------------------------------------

test('rename persists after a full quit + relaunch (menu and context menu)', async () => {
  let { page } = await launch();
  const project = await newProject('rename');
  const s = await create({ project: project.id, name: 'before' });
  await waitAttached(page, s);

  await sessionMenu(page, s.id, 'session-action-rename');
  await expect(page.getByTestId('rename-session-dialog')).toBeVisible();
  await page.getByTestId('rename-session-input').fill('Build watcher');
  await page.getByTestId('rename-session-submit').click();
  await expect(page.getByTestId('rename-session-dialog')).toBeHidden();
  await expect(sessionItemById(page, s.id)).toContainText('Build watcher');
  await expect(page.getByTestId('session-info-name')).toContainText('Build watcher');
  expect((await getSession(page, s.id)).name).toBe('Build watcher');

  // Context menu path; blank names refused.
  await sessionMenu(page, s.id, 'session-action-rename', 'context');
  await page.getByTestId('rename-session-input').fill('Dev server');
  await page.getByTestId('rename-session-submit').click();
  await expect(sessionItemById(page, s.id)).toContainText('Dev server');
  expectErrorCode(await sessionsApi.rename(page, { id: s.id, name: '   ' }), 'VALIDATION_ERROR', 'blank name');
  expect((await getSession(page, s.id)).name).toBe('Dev server');
  // Renaming changes neither identity.
  expect((await getSession(page, s.id)).tmuxSessionName).toBe(s.tmuxName);

  ({ page } = await relaunch());
  await ensureProject(app(), project.id);
  await expect(sessionItemById(page, s.id)).toContainText('Dev server');
  expect((await getSession(page, s.id)).name).toBe('Dev server');
  await quit();
  const events = dbEvents(userDataDir, s.id).map((e) => e.event_type);
  expect(events).toEqual(['created', 'renamed', 'renamed']);
});

test('Cmd+N opens the dialog with the project preselected and types nothing into the terminal', async () => {
  const { page } = await launch();
  const other = await newProject('cmdn-other');
  const project = await newProject('cmdn');
  const s = await create({ project: project.id });
  await waitAttached(page, s);
  await waitForShell(tmux, s.tmuxName);
  const countBefore = (await listing(page)).sessions.length;

  await shownTerminal(page).click();
  await page.keyboard.type('echo CN_A', { delay: 5 });
  await expect.poll(() => tmux.capturePane(s.tmuxName)).toContain('echo CN_A');
  await page.keyboard.press('Meta+n');
  await expect(page.getByTestId('new-session-dialog')).toBeVisible();
  await expect(page.getByTestId('new-session-project')).toHaveValue(project.id);
  await sleep(300);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('new-session-dialog')).toBeHidden();
  // Finish the line from tmux: an injected "n"/"N" would print CN_An...
  await tmux.run(['send-keys', '-t', `=${s.tmuxName}:`, 'B', 'Enter']);
  await expect.poll(() => tmux.capturePane(s.tmuxName)).toMatch(/^CN_AB\s*$/m);
  expect(await tmux.capturePane(s.tmuxName)).not.toMatch(/CN_A[Nn]/);
  expect((await listing(page)).sessions.length).toBe(countBefore);

  // With the other project selected, Cmd+N preselects it; the created session belongs to it.
  await ensureProject(app(), other.id);
  const viaShortcut = await create({ project: other.id, trigger: 'shortcut', name: 'from shortcut' });
  expect(viaShortcut.session.projectId).toBe(other.id);
});

// Live tabs: every session here has its own (live) tab, so all three keep one
// client each; the guarantees are "the shown terminal only shows its session",
// "one client per session, never a duplicate" and "input never leaks".
test('Cmd+1..9 and clicks switch sessions reliably: only the shown session, input never leaks', async () => {
  test.setTimeout(180_000);
  const { page } = await launch();
  const project = await newProject('switch');
  const names = ['A', 'B', 'C'] as const;
  const s: Record<string, CreatedSession> = {};
  for (const n of names) {
    s[n] = await create({ project: project.id, name: `sess ${n}` });
    await waitAttached(page, s[n]!);
    await waitForShell(tmux, s[n]!.tmuxName);
    await runInTerminal(page, `echo MARK_${n}_$((1+1))`);
    await expect(terminalRows(page)).toContainText(`MARK_${n}_2`);
  }
  const order = await sidebarTmuxOrder(page);
  expect(order).toEqual(names.map((n) => s[n]!.tmuxName));
  const byTmux = Object.fromEntries(names.map((n) => [s[n]!.tmuxName, n]));

  const checkShown = async (n: string): Promise<void> => {
    await waitAttached(page, s[n]!);
    await expect(terminalRows(page)).toContainText(`MARK_${n}_2`);
    const text = (await visibleLines(page)).join('\n');
    for (const o of names.filter((x) => x !== n)) {
      expect(text, `terminal of ${n} must not show ${o}'s output`).not.toContain(`MARK_${o}_`);
      expect(text).not.toMatch(new RegExp(`K\\d+_${o}_`));
    }
    const clients = (await tmux.run(['list-clients', '-F', '#{session_name}'])).stdout.split('\n').filter(Boolean);
    expect(clients.sort(), 'exactly one client per session (live tabs)').toEqual(names.map((x) => s[x]!.tmuxName).sort());
    await expect(activeSessionItem(page)).toHaveCount(1);
  };

  let round = 0;
  const typeIn = async (n: string): Promise<void> => {
    round++;
    await waitForShell(tmux, s[n]!.tmuxName);
    await runInTerminal(page, `echo K${round}_${n}_$((2+3))`);
    await expect.poll(() => paneLineCount(s[n]!.tmuxName, `K${round}_${n}_5`)).toBe(1);
    for (const o of names.filter((x) => x !== n)) {
      expect(await tmux.capturePane(s[o]!.tmuxName, 2000), `input must not leak into ${o}`).not.toContain(
        `K${round}_${n}_`,
      );
    }
  };

  // Keyboard: Cmd+<index> from a focused terminal.
  for (const idx of [0, 2, 1, 2, 0, 1]) {
    const n = byTmux[order[idx]!]!;
    await shownTerminal(page).click();
    await page.keyboard.press(`Meta+${idx + 1}`);
    await checkShown(n);
    await typeIn(n);
  }
  // Cmd+9 / Cmd+4 beyond the list: nothing changes, nothing typed.
  const shownBefore = await activeSessionItem(page).getAttribute('data-session-id');
  await shownTerminal(page).click();
  await page.keyboard.press('Meta+4');
  await page.keyboard.press('Meta+9');
  await sleep(500);
  expect(await activeSessionItem(page).getAttribute('data-session-id')).toBe(shownBefore);

  // Mouse: clicks on the sidebar items.
  for (const n of ['C', 'A', 'B', 'A', 'C']) {
    await sessionItemByTmux(page, s[n]!.tmuxName).click();
    await checkShown(n);
    await typeIn(n);
  }
  // Mixed rapid sequence, then the final state must be consistent.
  for (const k of ['Meta+2', 'Meta+3', 'Meta+1', 'Meta+3']) await page.keyboard.press(k);
  await checkShown('C');
  await typeIn('C');
});

// ---------------------------------------------------------------------------
// Detach / re-attach and statuses
// ---------------------------------------------------------------------------

test('detach / re-attach: session-status running <-> detached; selection persisted', async () => {
  let { page } = await launch();
  const project = await newProject('detach');
  const a = await create({ project: project.id, name: 'A' });
  await waitAttached(page, a);
  await waitForShell(tmux, a.tmuxName);
  const shellPid = await tmux.panePid(a.tmuxName);
  const ticker = await startTicker(page, a.tmuxName, 'detach');
  await expectStatus(page, a.id, 'running');
  expect(unwrap(await workspaceApi.get(page), 'workspace.get').activeSessionId).toBe(a.id);

  await page.getByTestId('detach-btn').click();
  await expect.poll(() => tmux.clientCount(a.tmuxName)).toBe(0);
  await expectStatus(page, a.id, 'detached');
  expect(isPidAlive(shellPid)).toBe(true);
  await expectTickerAlive(ticker);

  await sessionItemById(page, a.id).click();
  await waitAttached(page, a);
  await expectStatus(page, a.id, 'running');
  expect(await tmux.panePid(a.tmuxName)).toBe(shellPid);

  // Switching to another session keeps the first one attached: B opens in a new
  // tab and A's tab stays live (live tabs; before, the switch detached A).
  const b = await create({ project: project.id, name: 'B' });
  await waitAttached(page, b);
  await expectStatus(page, b.id, 'running');
  await expectStatus(page, a.id, 'running');
  expect(unwrap(await workspaceApi.get(page), 'workspace.get').activeSessionId).toBe(b.id);
  await sessionItemById(page, a.id).click();
  await waitAttached(page, a);
  await expectStatus(page, a.id, 'running');
  await expectStatus(page, b.id, 'running');
  expect(await tmux.clientCount(b.tmuxName)).toBe(1);
  await expectTickerAlive(ticker);

  // workspace.selectSession is persisted. Since Phase 6 the saved layout is restored and its
  // VISIBLE pane (A) is re-attached on launch (same shell, nothing restarted); B, not shown,
  // is never auto-attached. (Asserting A "detached" right after relaunch raced that restore.)
  ({ page } = await relaunch());
  expect(unwrap(await workspaceApi.get(page), 'workspace.get').activeSessionId).toBe(a.id);
  await expectStatus(page, a.id, 'running');
  await expect.poll(() => tmux.clientCount(a.tmuxName)).toBe(1);
  expect(await tmux.panePid(a.tmuxName)).toBe(shellPid);
  expect(await apiStatus(page, b.id)).toBe('detached');
  expect(await tmux.clientCount(b.tmuxName)).toBe(0);
  await expectTickerAlive(ticker);
});

// ---------------------------------------------------------------------------
// Stop, shell exit, external kill
// ---------------------------------------------------------------------------

test('stop (confirmed), shell exit and external kill end in process_exited; other sessions untouched', async () => {
  test.setTimeout(120_000);
  const { page } = await launch();
  const project = await newProject('stop');
  const keep = await create({ project: project.id, name: 'keep' });
  await waitAttached(page, keep);
  await waitForShell(tmux, keep.tmuxName);
  const keepShell = await tmux.panePid(keep.tmuxName);
  const keepTicker = await startTicker(page, keep.tmuxName, 'keep');

  // Explicit stop through the menu, with confirmation.
  const victim = await create({ project: project.id, name: 'victim' });
  await waitAttached(page, victim);
  await waitForShell(tmux, victim.tmuxName);
  const victimShell = await tmux.panePid(victim.tmuxName);
  const victimTicker = await startTicker(page, victim.tmuxName, 'victim');
  await sessionMenu(page, victim.id, 'session-action-stop');
  await expect(page.getByTestId('stop-session-dialog')).toBeVisible();
  // Cancel first: nothing happens.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('stop-session-dialog')).toBeHidden();
  expect(await tmux.hasSession(victim.tmuxName)).toBe(true);
  await stopViaMenu(page, victim.id);
  await expect.poll(() => tmux.hasSession(victim.tmuxName)).toBe(false);
  await expect.poll(() => isPidAlive(victimTicker.pid), { timeout: 10_000 }).toBe(false);
  await expect.poll(() => isPidAlive(victimShell), { timeout: 10_000 }).toBe(false);
  await expectStatus(page, victim.id, 'process_exited');
  await expect(inShownTab(page, 'session-ended-panel')).toHaveAttribute('data-status', 'process_exited');
  await expect(inShownTab(page, 'session-ended-panel')).toContainText(MSG_EXITED);
  await expect(inShownTab(page, 'session-restart-btn')).toBeVisible();
  // Menu: stop only for live sessions, restart only for non-live.
  await sessionItemById(page, victim.id).hover();
  await sessionItemById(page, victim.id).getByTestId('session-menu-trigger').click();
  await expect(page.getByTestId('session-action-stop')).toHaveCount(0);
  await expect(page.getByTestId('session-action-restart')).toBeVisible();
  await page.keyboard.press('Escape');

  // Keep is untouched.
  expect(await tmux.hasSession(keep.tmuxName)).toBe(true);
  expect(isPidAlive(keepShell)).toBe(true);
  await expectTickerAlive(keepTicker);
  // Live tabs: keep's tab stays attached while victim's tab is shown.
  await expectStatus(page, keep.id, 'running');

  // Shell exit -> process_exited.
  const exiting = await create({ project: project.id, name: 'exiting' });
  await waitAttached(page, exiting);
  await waitForShell(tmux, exiting.tmuxName);
  await runInTerminal(page, 'exit');
  await expect.poll(() => tmux.hasSession(exiting.tmuxName)).toBe(false);
  await expectStatus(page, exiting.id, 'process_exited');
  await expect(inShownTab(page, 'session-ended-panel')).toHaveAttribute('data-status', 'process_exited');
  await expect(inShownTab(page, 'session-ended-panel')).toContainText(MSG_EXITED);

  // External kill of the pane process while the app runs (session not shown).
  const killed = await create({ project: project.id, name: 'killed' });
  await waitAttached(page, killed);
  await waitForShell(tmux, killed.tmuxName);
  const killedPid = await tmux.panePid(killed.tmuxName);
  await sessionItemById(page, keep.id).click();
  await waitAttached(page, keep);
  await expectStatus(page, killed.id, 'running'); // live tab, hidden
  process.kill(killedPid, 'SIGKILL');
  await expect.poll(() => tmux.hasSession(killed.tmuxName)).toBe(false);
  // sessions.list reconciles; the change is broadcast to the sidebar (no reload).
  await expect.poll(() => apiStatus(page, killed.id)).toBe('process_exited');
  await expectStatus(page, killed.id, 'process_exited');

  // Keep still alive and shown.
  await expectStatus(page, keep.id, 'running');
  await expectTickerAlive(keepTicker);
  expect(await tmux.listSessions()).toEqual([keep.tmuxName]);

  await quit();
  const ev = (id: string) => dbEvents(userDataDir, id).map((e) => e.event_type);
  expect(ev(victim.id)).toEqual(['created', 'stopped']);
  expect(ev(exiting.id)).toEqual(['created', 'exited']);
  expect(ev(killed.id)).toEqual(['created', 'exited']);
  expect(ev(keep.id)).toEqual(['created']);
  const rows = dbSessions(userDataDir);
  expect(rows.find((r) => r.id === victim.id)!.status).toBe('process_exited');
  expect(rows.find((r) => r.id === exiting.id)!.status).toBe('process_exited');
  expect(rows.find((r) => r.id === killed.id)!.status).toBe('process_exited');
});

// ---------------------------------------------------------------------------
// Delete
// ---------------------------------------------------------------------------

test('delete: refused while live, allowed after stop, gone after relaunch; project delete blocked while live', async () => {
  let { page } = await launch();
  const project = await newProject('delete');
  const s = await create({ project: project.id, name: 'to delete' });
  await waitAttached(page, s);
  await waitForShell(tmux, s.tmuxName);
  const shellPid = await tmux.panePid(s.tmuxName);

  // Live: API refuses, UI disables the confirm button with an explanation.
  expectErrorCode(await sessionsApi.delete(page, { id: s.id, confirm: true }), 'SESSION_IS_LIVE', 'delete live');
  await sessionMenu(page, s.id, 'session-action-delete');
  await expect(page.getByTestId('delete-session-dialog')).toBeVisible();
  await expect(page.getByTestId('delete-session-confirm')).toBeDisabled();
  await expect(page.getByTestId('delete-session-dialog')).toContainText('Stop it first');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('delete-session-dialog')).toBeHidden();
  expect(await tmux.hasSession(s.tmuxName)).toBe(true);
  expect(isPidAlive(shellPid)).toBe(true);

  // Project delete blocked while a session is live (even with confirmation).
  expectErrorCode(
    await projectsApi.delete(page, { id: project.id, confirm: true, confirmDeleteSessionMetadata: true }),
    'PROJECT_HAS_LIVE_SESSIONS',
    'project delete with live session',
  );
  expect(await tmux.hasSession(s.tmuxName)).toBe(true);

  // Stop, then delete through the UI.
  unwrap(await sessionsApi.stop(page, { id: s.id, confirm: true }), 'sessions.stop');
  await expectStatus(page, s.id, 'process_exited');
  await sessionMenu(page, s.id, 'session-action-delete');
  await expect(page.getByTestId('delete-session-dialog')).toBeVisible();
  await expect(page.getByTestId('delete-session-confirm')).toBeEnabled();
  await page.getByTestId('delete-session-confirm').click();
  await expect(page.getByTestId('delete-session-dialog')).toBeHidden();
  await expect(sessionItemById(page, s.id)).toHaveCount(0);
  expect((await listing(page)).sessions.some((x) => x.id === s.id)).toBe(false);
  expectErrorCode(await sessionsApi.delete(page, { id: s.id, confirm: true }), 'SESSION_RECORD_NOT_FOUND', 'delete twice');

  ({ page } = await relaunch());
  await ensureProject(app(), project.id);
  await expect(sessionItemById(page, s.id)).toHaveCount(0);
  expect((await listing(page)).sessions.some((x) => x.id === s.id)).toBe(false);
  // The project now has no session metadata: deletable without confirmation.
  unwrap(await projectsApi.delete(page, { id: project.id, confirm: true }), 'projects.delete');
  await expect(projectItem(page, project.id)).toHaveCount(0);
  await quit();
  expect(dbSessions(userDataDir).some((r) => r.id === s.id)).toBe(false);
  expect(dbEvents(userDataDir, s.id)).toEqual([]);
});

// ---------------------------------------------------------------------------
// Full quit / relaunch, reconciliation idempotence
// ---------------------------------------------------------------------------

test('full quit with live sessions: survive, visible one re-attached after relaunch (Phase 6 layout), others detached, re-attach works, nothing restarted, idempotent', async () => {
  test.setTimeout(150_000);
  let { page } = await launch();
  const project = await newProject('quit');
  const marker = path.join(tmpRoot, `quit-marker-${Date.now()}`);
  const a = await create({ project: project.id, name: 'A' });
  await waitAttached(page, a);
  await waitForShell(tmux, a.tmuxName);
  const tickerA = await startTicker(page, a.tmuxName, 'quitA');
  await runInTerminal(page, 'echo QUIT_BEFORE_$((40+2))');
  await expect.poll(() => paneLineCount(a.tmuxName, 'QUIT_BEFORE_42')).toBe(1);
  const b = await create({ project: project.id, name: 'B', command: `echo ran >> ${marker}` });
  await waitAttached(page, b);
  await expect.poll(() => lineCount(marker), { timeout: 15_000 }).toBe(1);
  await sessionItemById(page, a.id).click();
  await waitAttached(page, a);
  const pidA = await tmux.panePid(a.tmuxName);
  const pidB = await tmux.panePid(b.tmuxName);
  // Phase 6: let the debounced layout save (300 ms) land before quitting. A tab
  // switch made just before a quit is lost — product bug, covered by
  // phase6-workspace "layout change made right before quitting is persisted".
  await sleep(700);

  await quit();
  for (const s of [a, b]) {
    expect(await tmux.hasSession(s.tmuxName), `${s.tmuxName} survives the quit`).toBe(true);
    await expect.poll(() => tmux.clientCount(s.tmuxName)).toBe(0);
  }
  await expectTickerAlive(tickerA);
  const s0 = dbSessions(userDataDir);

  // Relaunch #1: same tmux names, nothing restarted. Phase 6: the saved layout is
  // restored, so A (shown in the visible tab at quit) is re-ATTACHED automatically
  // (live session, attach only); B (hidden tab) stays detached.
  ({ page } = await launch());
  await expect(paneBySession(page, a.id)).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
  await expect.poll(() => tmux.clientCount(a.tmuxName), { message: 'A re-attached by the layout restore' }).toBe(1);
  expect(await tmux.clientCount(b.tmuxName), 'B (hidden tab) is not attached').toBe(0);
  const l1 = await listing(page);
  const status1 = Object.fromEntries(l1.sessions.map((s) => [s.id, s.status]));
  expect(status1).toEqual({ [a.id]: 'running', [b.id]: 'detached' });
  expect(l1.sessions.find((s) => s.id === a.id)!.tmuxSessionName).toBe(a.tmuxName);
  expect(l1.sessions.find((s) => s.id === b.id)!.tmuxSessionName).toBe(b.tmuxName);
  expect(l1.unlinked).toEqual([]);
  await ensureProject(app(), project.id);
  await expectStatus(page, a.id, 'running');
  await expectStatus(page, b.id, 'detached');
  await sleep(1500);
  expect(lineCount(marker), 'startup command not re-run on relaunch').toBe(1);
  expect(await tmux.panePid(a.tmuxName)).toBe(pidA);
  expect(await tmux.panePid(b.tmuxName)).toBe(pidB);
  expect((await tmux.listSessions()).sort()).toEqual([a.tmuxName, b.tmuxName].sort());
  await quit();
  const s1 = dbSessions(userDataDir);
  const e1 = dbEvents(userDataDir);
  // Same records and tmux names; the persisted status is the last reconciled one
  // (Phase 6: A was re-attached by the layout restore, so it is 'running' as it
  // was at the first quit — s0 — and B 'detached').
  expect(s1.map((r) => [r.id, r.status, r.tmux_session_name])).toEqual(
    s0.map((r) => [r.id, status1[r.id], r.tmux_session_name]),
  );

  // Relaunch #2: identical reconciliation result, no new events.
  ({ page } = await launch());
  await expect(paneBySession(page, a.id)).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
  await expect.poll(() => tmux.clientCount(a.tmuxName)).toBe(1);
  const l2 = await listing(page);
  expect(Object.fromEntries(l2.sessions.map((s) => [s.id, s.status]))).toEqual(status1);
  expect(l2.sessions.map((s) => s.tmuxSessionName)).toEqual(l1.sessions.map((s) => s.tmuxSessionName));
  // Listing twice in a row is stable too.
  expect((await listing(page)).sessions.map((s) => s.status)).toEqual(l2.sessions.map((s) => s.status));

  // Explicit detach + re-attach: same shell, old output, new command works.
  await ensureProject(app(), project.id);
  await sessionItemById(page, a.id).click(); // already shown: back to the workspace, its pane focused
  await waitAttached(page, a);
  await page.getByTestId('detach-btn').click();
  await expect.poll(() => tmux.clientCount(a.tmuxName)).toBe(0);
  await expectStatus(page, a.id, 'detached');
  await sessionItemById(page, a.id).click();
  await waitAttached(page, a);
  expect(await tmux.panePid(a.tmuxName)).toBe(pidA);
  await expect(terminalRows(page)).toContainText('QUIT_BEFORE_42');
  await waitForShell(tmux, a.tmuxName);
  await runInTerminal(page, 'echo QUIT_AFTER_$((40+2))');
  await expect.poll(() => paneLineCount(a.tmuxName, 'QUIT_AFTER_42')).toBe(1);
  await expectStatus(page, a.id, 'running');
  await expectTickerAlive(tickerA);
  expect(lineCount(marker)).toBe(1);
  await quit();
  expect(dbEvents(userDataDir)).toEqual(e1);
  expectEventsClean(userDataDir, [marker, 'echo ran']);
});

// ---------------------------------------------------------------------------
// Lost with its tmux server (reboot equivalent) -> explicit restart
// ---------------------------------------------------------------------------

test('lost with the tmux server: recovery_required, honest panel, explicit restart with/without the command', async () => {
  test.setTimeout(150_000);
  let { page } = await launch();
  const project = await newProject('lost');
  const marker = path.join(tmpRoot, `lost-marker-${Date.now()}`);
  const cmd = `echo ran >> ${marker}`;
  const s = await create({ project: project.id, name: 'lost one', command: cmd });
  await waitAttached(page, s);
  await expect.poll(() => lineCount(marker), { timeout: 15_000 }).toBe(1);
  const oldName = s.tmuxName;

  await quit();
  await tmux.killServer();
  expect(await tmux.listSessions()).toEqual([]);

  ({ page } = await launch());
  await expect.poll(() => apiStatus(page, s.id)).toBe('recovery_required');
  await ensureProject(app(), project.id);
  await expectStatus(page, s.id, 'recovery_required');
  // Selecting it shows the honest panel; nothing is created or re-run.
  await sessionItemById(page, s.id).click();
  const panel = inShownTab(page, 'session-ended-panel');
  await expect(panel).toHaveAttribute('data-status', 'recovery_required');
  await expect(panel).toContainText(MSG_LOST_1);
  await expect(panel).toContainText(MSG_LOST_2);
  await expect(inShownTab(page, 'session-restart-btn')).toBeVisible();
  await sleep(1500);
  expect(await tmux.listSessions(), 'no tmux session created automatically').toEqual([]);
  expect(lineCount(marker), 'startup command not re-run automatically').toBe(1);

  // Restart WITHOUT the command (checkbox unchecked by default).
  await inShownTab(page, 'session-restart-btn').click();
  await expect(page.getByTestId('restart-session-dialog')).toBeVisible();
  const runCmd = page.getByTestId('restart-session-run-command');
  await expect(runCmd).toBeVisible();
  await expect(runCmd).not.toBeChecked();
  await expect(page.getByTestId('restart-session-dialog')).toContainText(cmd);
  await page.getByTestId('restart-session-confirm').click();
  await expect(page.getByTestId('restart-session-dialog')).toBeHidden();
  let afterShell = await getSession(page, s.id);
  await expect.poll(async () => (afterShell = await getSession(page, s.id)).status).toMatch(/^(running|detached)$/);
  const name2 = afterShell.tmuxSessionName;
  expect(name2).not.toBe(oldName);
  expect(name2).toMatch(/^termhub_/);
  expect(await tmux.listSessions()).toEqual([name2]);
  await expect(sessionItemById(page, s.id)).toHaveAttribute('data-tmux-name', name2);
  await waitForShell(tmux, name2);
  await sleep(1500);
  expect(lineCount(marker), 'restart without the checkbox: shell only').toBe(1);
  expect(await tmux.capturePane(name2)).not.toContain(path.basename(marker));

  // Stop, then restart WITH the command: runs exactly once.
  await stopViaMenu(page, s.id);
  await expectStatus(page, s.id, 'process_exited');
  await inShownTab(page, 'session-restart-btn').click();
  await expect(page.getByTestId('restart-session-dialog')).toBeVisible();
  await page.getByTestId('restart-session-run-command').check();
  await page.getByTestId('restart-session-confirm').click();
  await expect(page.getByTestId('restart-session-dialog')).toBeHidden();
  await expect.poll(() => lineCount(marker), { timeout: 15_000 }).toBe(2);
  const after = await getSession(page, s.id);
  expect(after.id).toBe(s.id);
  expect(after.tmuxSessionName).not.toBe(name2);
  expect(after.tmuxSessionName).not.toBe(oldName);
  await sleep(1500);
  expect(lineCount(marker), 'command typed once').toBe(2);
  expect(await tmux.listSessions()).toEqual([after.tmuxSessionName]);
  // Restart of a live session is refused.
  expectErrorCode(
    await sessionsApi.restart(page, { id: s.id, runStartupCommand: false, cols: 80, rows: 24 }),
    'SESSION_IS_LIVE',
    'restart live',
  );
  const finalStatus = await apiStatus(page, s.id);

  await quit();
  const events = expectEventsClean(userDataDir, [cmd, marker, 'echo ran']);
  const mine = events.filter((e) => e.session_id === s.id);
  expect(mine.map((e) => e.event_type)).toEqual(['created', 'lost', 'restarted', 'stopped', 'restarted']);
  const restarts = mine.filter((e) => e.event_type === 'restarted').map((e) => JSON.parse(e.payload ?? '{}'));
  expect(restarts.map((p: { ranStartupCommand?: boolean }) => p.ranStartupCommand)).toEqual([false, true]);
  const row = dbSessions(userDataDir).find((r) => r.id === s.id)!;
  expect(row.tmux_session_name).toBe(after.tmuxSessionName);
  expect(['running', 'detached']).toContain(row.status);
  if (finalStatus === 'detached') expect(row.status).toBe('detached');
});

// ---------------------------------------------------------------------------
// Unlinked managed sessions
// ---------------------------------------------------------------------------

test('unlinked managed sessions: listed, attach, adopt without restart, stop; foreign sessions never touched', async () => {
  test.setTimeout(120_000);
  const { page } = await launch();
  const project = await newProject('unlinked');
  // A regular session first, so the tmux server runs with TermHub's config.
  const linked = await create({ project: project.id, name: 'linked' });
  await waitAttached(page, linked);

  const rand = Math.random().toString(36).slice(2, 10);
  const unl = `termhub_unl${rand}`;
  const unl2 = `termhub_unlstop${rand}`;
  const foreign = `foreign_p4${rand}`;
  const unlDir = makeProjectDir('unlinked/inner');
  for (const [name, cwd] of [
    [unl, unlDir],
    [unl2, project.path],
    [foreign, project.path],
  ] as const) {
    const r = await tmux.run(['new-session', '-d', '-s', name, '-x', '120', '-y', '30', '-c', cwd]);
    expect(r.code, r.stderr).toBe(0);
  }

  const l = await listing(page);
  expect(l.unlinked.map((u) => u.name).sort()).toEqual([unl, unl2].sort());
  expect(l.sessions.map((x) => x.tmuxSessionName)).toEqual([linked.tmuxName]);
  await refreshSessions(page);
  await expect(page.getByTestId('unlinked-sessions')).toBeVisible();
  await expect(unlinkedItem(page, unl)).toBeVisible();
  await expect(unlinkedItem(page, unl2)).toBeVisible();
  await expect(page.locator(`[data-tmux-name="${foreign}"]`)).toHaveCount(0);
  await expect(page.getByText(foreign)).toHaveCount(0);

  // Attach (click) and use it.
  await unlinkedItem(page, unl).click();
  await expect.poll(() => tmux.clientCount(unl)).toBe(1);
  await waitForShell(tmux, unl);
  const unlPid = await tmux.panePid(unl);
  await runInTerminal(page, 'echo UNL_$((3*3))');
  await expect.poll(() => paneLineCount(unl, 'UNL_9')).toBe(1);

  // Adopt into the project: becomes a session-item, same live process.
  await unlinkedItem(page, unl).hover();
  await unlinkedItem(page, unl).getByTestId('unlinked-adopt').click();
  await expect(page.getByTestId('adopt-session-dialog')).toBeVisible();
  await page.getByTestId('adopt-session-project').selectOption(project.id);
  await page.getByTestId('adopt-session-name').fill('Adopted');
  await page.getByTestId('adopt-session-submit').click();
  await expect(page.getByTestId('adopt-session-dialog')).toBeHidden();
  await expect(sessionItemByTmux(page, unl)).toBeVisible();
  await expect(unlinkedItem(page, unl)).toHaveCount(0);
  const adoptedId = (await sessionItemByTmux(page, unl).getAttribute('data-session-id')) ?? '';
  const adopted = await getSession(page, adoptedId);
  expect(adopted).toMatchObject({
    projectId: project.id,
    name: 'Adopted',
    tmuxSessionName: unl,
    startup: { mode: 'shell' },
    workingDirectory: unlDir,
  });
  expect(['running', 'detached']).toContain(adopted.status);
  expect(await tmux.panePid(unl), 'adopt never restarts').toBe(unlPid);
  expect(await paneLineCount(unl, 'UNL_9')).toBe(1);
  expectErrorCode(
    await sessionsApi.adopt(page, { sessionName: unl, projectId: project.id, name: 'again' }),
    'SESSION_ALREADY_LINKED',
    'adopt twice',
  );
  expectErrorCode(
    await sessionsApi.adopt(page, { sessionName: linked.tmuxName, projectId: project.id, name: 'linked' }),
    'SESSION_ALREADY_LINKED',
    'adopt a linked session',
  );

  // Stop an unlinked session (confirmed).
  await unlinkedItem(page, unl2).hover();
  await unlinkedItem(page, unl2).getByTestId('unlinked-stop').click();
  await expect(page.getByTestId('stop-session-dialog')).toBeVisible();
  await page.getByTestId('stop-session-confirm').click();
  await expect.poll(() => tmux.hasSession(unl2)).toBe(false);
  await expect(unlinkedItem(page, unl2)).toHaveCount(0);
  await expect(page.getByTestId('unlinked-sessions')).toHaveCount(0);

  // The foreign session was never listed nor touched.
  expect(await tmux.hasSession(foreign)).toBe(true);
  const final = await listing(page);
  expect(final.unlinked).toEqual([]);
  expect(final.sessions.map((x) => x.tmuxSessionName).sort()).toEqual([linked.tmuxName, unl].sort());
  await quit();
  expect(await tmux.hasSession(foreign), 'foreign session alive after quit').toBe(true);
  expect(dbEvents(userDataDir, adoptedId).map((e) => e.event_type)).toEqual(['adopted']);
});

// ---------------------------------------------------------------------------
// IPC validation and error codes
// ---------------------------------------------------------------------------

test('IPC validation: confirm required, control characters, bad ids, unknown ids, linked adopt', async () => {
  const { page } = await launch();
  const project = await newProject('ipc');
  const s = await create({ project: project.id, name: 'ipc' });
  await waitAttached(page, s);
  const tmuxBefore = (await tmux.listSessions()).sort();
  const base = { projectId: project.id, agentType: 'shell', cols: 80, rows: 24 };

  // Destructive operations without confirm.
  expectErrorCode(await sessionsApi.stop(page, { id: s.id }), 'VALIDATION_ERROR', 'stop w/o confirm');
  expectErrorCode(await sessionsApi.stop(page, { id: s.id, confirm: false }), 'VALIDATION_ERROR', 'stop confirm:false');
  expectErrorCode(await sessionsApi.delete(page, { id: s.id }), 'VALIDATION_ERROR', 'delete w/o confirm');
  expect(await tmux.hasSession(s.tmuxName)).toBe(true);

  // Startup command: control characters, empty, too long.
  for (const command of ['a\nb', 'echo x\r', 'echo \u001b[31m', '   ', 'x'.repeat(4097)]) {
    expectErrorCode(
      await sessionsApi.create(page, { ...base, startup: { mode: 'command', command } }),
      'VALIDATION_ERROR',
      `command ${JSON.stringify(command.slice(0, 12))}`,
    );
  }
  // Phase 5: an agent session requires agentLaunch (details in phase5-agent-manager.spec.ts).
  expectErrorCode(
    await sessionsApi.create(page, { ...base, agentType: 'claude-code', startup: { mode: 'shell' } }),
    'VALIDATION_ERROR',
    'claude-code without agentLaunch',
  );
  // Bad ids.
  expectErrorCode(
    await sessionsApi.create(page, { ...base, projectId: 'not-a-uuid', startup: { mode: 'shell' } }),
    'VALIDATION_ERROR',
    'bad project uuid',
  );
  expectErrorCode(await sessionsApi.rename(page, { id: 'nope', name: 'x' }), 'VALIDATION_ERROR', 'rename bad uuid');
  expectErrorCode(await sessionsApi.stop(page, { id: 'nope', confirm: true }), 'VALIDATION_ERROR', 'stop bad uuid');
  expectErrorCode(await sessionsApi.selectSession(page, 'nope'), 'VALIDATION_ERROR', 'selectSession bad uuid');
  expectErrorCode(
    await sessionsApi.adopt(page, { sessionName: 'foreign; rm -rf /', projectId: project.id, name: 'x' }),
    'VALIDATION_ERROR',
    'adopt non-managed name',
  );
  // Unknown ids.
  expectErrorCode(
    await sessionsApi.create(page, { ...base, projectId: UNKNOWN_UUID, startup: { mode: 'shell' } }),
    'PROJECT_NOT_FOUND',
    'create unknown project',
  );
  expectErrorCode(await sessionsApi.rename(page, { id: UNKNOWN_UUID, name: 'x' }), 'SESSION_RECORD_NOT_FOUND', 'rename');
  expectErrorCode(await sessionsApi.stop(page, { id: UNKNOWN_UUID, confirm: true }), 'SESSION_RECORD_NOT_FOUND', 'stop');
  expectErrorCode(await sessionsApi.delete(page, { id: UNKNOWN_UUID, confirm: true }), 'SESSION_RECORD_NOT_FOUND', 'delete');
  expectErrorCode(
    await sessionsApi.restart(page, { id: UNKNOWN_UUID, runStartupCommand: false, cols: 80, rows: 24 }),
    'SESSION_RECORD_NOT_FOUND',
    'restart',
  );
  expectErrorCode(await sessionsApi.selectSession(page, UNKNOWN_UUID), 'SESSION_RECORD_NOT_FOUND', 'selectSession unknown');
  // Adopt of a linked session / into an unknown project.
  expectErrorCode(
    await sessionsApi.adopt(page, { sessionName: s.tmuxName, projectId: project.id, name: 'dup' }),
    'SESSION_ALREADY_LINKED',
    'adopt linked',
  );
  // Restart of a live session.
  expectErrorCode(
    await sessionsApi.restart(page, { id: s.id, runStartupCommand: true, cols: 80, rows: 24 }),
    'SESSION_IS_LIVE',
    'restart live',
  );

  // Nothing was created, killed or renamed by the refused calls.
  expect((await tmux.listSessions()).sort()).toEqual(tmuxBefore);
  const l = await listing(page);
  expect(l.sessions.map((x) => [x.id, x.name, x.tmuxSessionName])).toEqual([[s.id, 'ipc', s.tmuxName]]);
  expect(await tmux.clientCount(s.tmuxName)).toBe(1);
  note('ipc', `refused calls left ${l.sessions.length} session(s) and ${tmuxBefore.length} tmux session(s)`);
});
