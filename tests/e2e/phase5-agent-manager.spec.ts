/**
 * Phase 5 acceptance tests: Agent Manager (IMPLEMENTATION_PLAN.md §8,
 * CAHIER_DES_CHARGES.md §4, CLAUDE.md §5-§6).
 *
 * Acceptance criterion: the user can create a session with Claude Code, Codex
 * or a classic shell without changing interface.
 *
 * What is REAL: the built Electron app, SQLite, tmux on a unique test socket,
 * login shells, and — in the tests whose names say "real Claude" — the
 * installed Claude Code CLI. Real Claude is only LAUNCHED (its argv / cwd are
 * checked with ps / lsof) and quit with Ctrl+C: no prompt is ever sent, so no
 * network request on behalf of the user and no token use. Every app launch
 * passes `CLAUDE_CONFIG_DIR=<per-test tmp dir>` (+ auto-update / telemetry
 * disabled), so the user's ~/.claude is never read or written.
 *
 * What is FAKE (and labelled "FAKE" in test names): Codex is not installed on
 * this Mac and must not be. A fake `codex` (and, for deterministic argv
 * checks, a fake `claude`) shell script lives in a per-test temp dir injected
 * with the test-only env `TERMHUB_AGENT_EXTRA_PATH`; it records its argv + cwd
 * and sleeps (see tests/helpers/agents.ts). Real Codex launch is therefore
 * NOT verified by this suite.
 *
 * Isolation: own user-data dir, own Claude config dir, empty tmux server on
 * the TEST socket at start; afterEach kills only that server.
 */
import { expect, test, type Page } from '@playwright/test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SessionStatus, TermHubSession } from '../../packages/shared/src/ipc';
import {
  FAKE_CLAUDE_VERSION,
  FAKE_CODEX_VERSION,
  UUID_RE,
  BUNDLED_CODEX,
  agentTestEnv,
  agentsApi,
  childrenOf,
  claudeVersion,
  findRealClaude,
  makeFakeAgents,
  processCwd,
  type AgentInfo,
  type FakeAgentName,
  type FakeAgents,
  type ProcInfo,
} from '../helpers/agents';
import { launchApp, inShownTab, runInTerminal, shownTerminal, waitForReady, waitForShell, type LaunchedApp } from '../helpers/app';
import { createProjectViaUi, expectErrorCode, quitAndWait, unwrap, type Project } from '../helpers/projects';
import {
  apiStatus,
  createSessionViaUi,
  dbAgentSessions,
  dbEvents,
  dbSessions,
  ensureProject,
  expectEventsClean,
  getSession,
  listing,
  openNewSessionDialog,
  sessionItemById,
  sessionMenu,
  sessionsApi,
  type CreateSessionOptions,
  type CreatedSession,
} from '../helpers/sessions';
import { TmuxHelper, isPidAlive, uniqueSocketName } from '../helpers/tmux';

const tmux = new TmuxHelper(uniqueSocketName('termhub_e2e5'));
let tmpRoot: string;
let userDataDir: string;
let claudeConfigDir: string;
let current: LaunchedApp | undefined;
/** Extra PATH dir (fake agents) of the current test's launches, if any. */
let currentExtraPath: string | undefined;
const spawnedPids: number[] = [];

const UNKNOWN_UUID = '00000000-0000-4000-8000-000000000000';

test.beforeAll(async () => {
  tmpRoot = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'termhub-e2e5-')));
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
      const a = await agentsApi.list(current.page).catch((e) => String(e));
      await testInfo.attach('agents.json', { body: JSON.stringify(a, null, 2), contentType: 'application/json' });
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

/** Launch with the isolated Claude config dir and, optionally, the fake agents dir. */
async function launch(extraPath?: string): Promise<LaunchedApp> {
  currentExtraPath = extraPath;
  current = await launchApp(tmux.socket, { userDataDir, env: agentTestEnv(claudeConfigDir, extraPath) });
  await waitForReady(current.page);
  return current;
}

/**
 * Quit and relaunch with the same environment (unless overridden). Pass
 * `null` to relaunch WITHOUT fake agents (`undefined` would mean "same as
 * before" because of the default parameter).
 */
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

function makeProjectDir(rel: string): string {
  const dir = path.join(tmpRoot, 'projects', `${rel}-${Date.now().toString(36)}`);
  mkdirSync(dir, { recursive: true });
  return realpathSync(dir);
}

async function newProject(rel: string): Promise<Project> {
  const p = await createProjectViaUi(app().page, app().app, makeProjectDir(rel));
  await ensureProject(app(), p.id);
  return p;
}

async function create(opts: CreateSessionOptions = {}): Promise<CreatedSession> {
  return createSessionViaUi(app(), tmux, opts);
}

async function paneFormat(session: string, format: string): Promise<string> {
  const r = await tmux.run(['display-message', '-p', '-t', `=${session}:`, format]);
  return r.stdout.trim();
}

async function paneLineCount(session: string, text: string): Promise<number> {
  const pane = await tmux.capturePane(session, 2000);
  return pane.split('\n').filter((l) => l.trim() === text).length;
}

async function expectStatus(page: Page, id: string, status: SessionStatus, timeout = 15_000): Promise<void> {
  const item = sessionItemById(page, id);
  await expect(item).toHaveAttribute('data-status', status, { timeout });
  await expect.poll(() => apiStatus(page, id), { timeout }).toBe(status);
}

async function waitLive(page: Page, id: string): Promise<TermHubSession> {
  let s = await getSession(page, id);
  await expect
    .poll(async () => (s = await getSession(page, id)).status, { message: `${id} should be live`, timeout: 15_000 })
    .toMatch(/^(running|detached)$/);
  return s;
}

async function agentInfo(page: Page, type: string, refresh = false): Promise<AgentInfo> {
  const list = unwrap(await agentsApi.list(page, refresh ? { refresh: true } : undefined), 'agents.list');
  const info = list.find((a) => a.agentType === type);
  if (!info) throw new Error(`agents.list has no ${type}: ${JSON.stringify(list)}`);
  return info;
}

/** Wait until the fake recorded exactly `n` launches, then make sure no extra one comes in. */
async function expectCalls(fakes: FakeAgents, name: FakeAgentName, n: number, settleMs = 1500) {
  await expect
    .poll(() => fakes.calls(name).length, { message: `fake ${name} should be launched ${n} time(s)`, timeout: 20_000 })
    .toBe(n);
  await sleep(settleMs);
  const calls = fakes.calls(name);
  expect(calls.length, `fake ${name} launched exactly ${n} time(s)`).toBe(n);
  return calls;
}

async function stopViaMenu(page: Page, id: string): Promise<void> {
  await sessionMenu(page, id, 'session-action-stop');
  await expect(page.getByTestId('stop-session-dialog')).toBeVisible();
  await page.getByTestId('stop-session-confirm').click();
  await expect(page.getByTestId('stop-session-dialog')).toBeHidden();
}

type RestartAction = 'resume' | 'continue-last' | 'picker' | 'new' | 'none';

/**
 * Restart a non-live agent session from its ended panel. Asserts the agent
 * radios and that `restart-agent-none` is the default; `action` undefined =
 * keep the default.
 */
async function restartAgentViaUi(page: Page, id: string, action?: RestartAction): Promise<TermHubSession> {
  const item = sessionItemById(page, id);
  if ((await item.getAttribute('aria-current')) !== 'true') await item.click();
  await expect(inShownTab(page, 'session-ended-panel')).toBeVisible();
  await inShownTab(page, 'session-restart-btn').click();
  const dialog = page.getByTestId('restart-session-dialog');
  await expect(dialog).toBeVisible();
  for (const a of ['resume', 'continue-last', 'picker', 'new', 'none']) {
    await expect(page.getByTestId(`restart-agent-${a}`)).toBeVisible();
  }
  await expect(page.getByTestId('restart-agent-none'), 'restart-agent-none is the default').toBeChecked();
  if (action && action !== 'none') {
    const radio = page.getByTestId(`restart-agent-${action}`);
    await expect(radio).toBeEnabled();
    await radio.click();
    await expect(radio).toBeChecked();
  }
  await page.getByTestId('restart-session-confirm').click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  return waitLive(page, id);
}

/** Sessions/agent rows of the TEST db must not reveal output, prompts or command lines. */
const ALWAYS_SECRET = ['FAKE_CODEX', 'FAKE_CLAUDE', 'ARGC=', 'sleep 600', '--session-id', '--resume', '--continue', 'P5_'];

function note(type: string, description: string): void {
  test.info().annotations.push({ type, description });
  console.log(`[phase5] ${type}: ${description}`);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// 1. Detection
// ---------------------------------------------------------------------------

test('detection: real Claude available with its version, real Codex missing (docs link), FAKE Codex available when injected', async () => {
  test.setTimeout(120_000);
  const realClaude = findRealClaude();
  test.skip(!realClaude, 'Claude Code is not installed on this machine');
  const expectedVersion = (await claudeVersion(realClaude!)).split(/\s+/)[0]!;

  let { page } = await launch();
  const claude = await agentInfo(page, 'claude-code', true);
  expect(claude.status).toBe('available');
  expect(claude.path).not.toBeNull();
  expect(path.isAbsolute(claude.path!)).toBe(true);
  expect(realpathSync(claude.path!)).toBe(realpathSync(realClaude!));
  expect(claude.version ?? '').toContain(expectedVersion);
  expect(claude.capabilities).toEqual({ assignSessionId: true, resumeById: true, continueLast: true, resumePicker: true });
  expect(claude.docsUrl).toMatch(/^https:\/\//);
  const codex = await agentInfo(page, 'codex');
  expect(codex.status, 'Codex is not installed on this Mac').toBe('missing');
  expect(codex.path).toBeNull();
  expect(codex.docsUrl).toMatch(/^https:\/\//);
  const shellInfo = await agentInfo(page, 'shell');
  expect(shellInfo.status).toBe('available');
  note('detection', `claude ${claude.version} at ${claude.path}; codex ${codex.status}`);

  // New-session dialog.
  await newProject('detect');
  await openNewSessionDialog(page);
  await expect(page.getByTestId('new-session-agent-shell')).toBeEnabled();
  const claudeBtn = page.getByTestId('new-session-agent-claude-code');
  await expect(claudeBtn).toHaveAttribute('data-agent-status', 'available');
  await expect(claudeBtn).toBeEnabled();
  await expect(page.getByTestId('new-session-agent-card-claude-code')).toContainText(expectedVersion);
  const codexBtn = page.getByTestId('new-session-agent-codex');
  await expect(codexBtn).toHaveAttribute('data-agent-status', 'missing');
  await expect(codexBtn).toBeDisabled();
  await expect(page.getByTestId('new-session-dialog').getByTestId('agent-docs-codex')).toBeVisible();
  await expect(page.getByTestId('agents-refresh')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('new-session-dialog')).toBeHidden();

  // Settings > Agents & CLI.
  await page.getByTestId('nav-settings').click();
  await page.getByTestId('settings-nav-agents').click();
  const panel = page.getByTestId('agents-panel');
  await expect(panel).toBeVisible();
  const claudeRow = panel.locator('[data-testid="agent-row"][data-agent-type="claude-code"]');
  await expect(claudeRow).toHaveAttribute('data-agent-status', 'available');
  await expect(claudeRow).toContainText(expectedVersion);
  await expect(claudeRow).toContainText(claude.path!);
  const codexRow = panel.locator('[data-testid="agent-row"][data-agent-type="codex"]');
  await expect(codexRow).toHaveAttribute('data-agent-status', 'missing');
  await expect(codexRow.getByTestId('agent-row-docs')).toBeVisible();
  await page.getByTestId('nav-workspace').click();

  // openDocs: the URL is fixed in Main; only the agent type is accepted. (A
  // valid call would open the browser: not done here on purpose.)
  for (const bad of [{ agentType: 'nope' }, {}, undefined, { agentType: 42 }, 'codex']) {
    expectErrorCode(await agentsApi.openDocs(page, bad), 'VALIDATION_ERROR', `openDocs ${JSON.stringify(bad)}`);
  }
  expectErrorCode(await agentsApi.list(page, { refresh: 'yes' }), 'VALIDATION_ERROR', 'list refresh:"yes"');

  // FAKE codex injected through the test-only extra PATH -> available.
  const fakes = makeFakeAgents(tmpRoot, ['codex'], `fake-detect-${Date.now()}`);
  ({ page } = await relaunch(fakes.dir));
  const fakeCodex = await agentInfo(page, 'codex', true);
  expect(fakeCodex.status).toBe('available');
  expect(fakeCodex.path).toBe(fakes.executable('codex'));
  expect(fakeCodex.version ?? '').toContain(FAKE_CODEX_VERSION.split('-')[0]!);
  expect(fakeCodex.capabilities).toMatchObject({ resumeById: true, continueLast: true, resumePicker: true });
  expect(fakeCodex.capabilities.assignSessionId).toBe(false);
  // Claude still the real one (the fake dir has no claude).
  expect(realpathSync((await agentInfo(page, 'claude-code')).path!)).toBe(realpathSync(realClaude!));
  await ensureProject(app());
  await openNewSessionDialog(page);
  await expect(page.getByTestId('new-session-agent-codex')).toHaveAttribute('data-agent-status', 'available');
  await expect(page.getByTestId('new-session-agent-codex')).toBeEnabled();
  await page.getByTestId('agents-refresh').click();
  await expect(page.getByTestId('new-session-agent-codex')).toHaveAttribute('data-agent-status', 'available');
  await page.keyboard.press('Escape');
  expect(fakes.probes('codex').length, 'detection probed the fake (--version/--help)').toBeGreaterThan(0);
  expect(fakes.calls('codex'), 'detection never launches an agent session').toEqual([]);
  expect(await tmux.listSessions(), 'detection creates no tmux session').toEqual([]);
  note('detection', `fake codex probes: ${fakes.probes('codex').join(' | ')}`);
});

// ---------------------------------------------------------------------------
// 2. Real Claude: new session
// ---------------------------------------------------------------------------

test('real Codex (ChatGPT app bundle): detected via the fallback, new session launches it in an isolated CODEX_HOME; quitting returns to the shell', async () => {
  test.setTimeout(150_000);
  test.skip(!existsSync(BUNDLED_CODEX), 'Codex (ChatGPT app bundle) is not installed on this machine');
  const codexHome = mkdtempSync(path.join(tmpRoot, 'codex-home-'));
  current = await launchApp(tmux.socket, { userDataDir, env: agentTestEnv(claudeConfigDir, undefined, { realCodexHome: codexHome }) });
  await waitForReady(current.page);
  const page = current.page;
  const project = await newProject('real-codex');

  // Safety first: the session shells see the ISOLATED CODEX_HOME (the user's ~/.codex is never used).
  const probe = await create({ project: project.id, name: 'env probe' });
  await waitForShell(tmux, probe.tmuxName);
  await runInTerminal(page, `[ "$CODEX_HOME" = '${codexHome}' ] && echo P5_CODEX_HOME_$((40+2))`);
  await expect.poll(() => paneLineCount(probe.tmuxName, 'P5_CODEX_HOME_42')).toBe(1);

  const info = await agentInfo(page, 'codex', true);
  expect(info.status).toBe('available');
  expect(info.path).toBe(BUNDLED_CODEX);
  expect(info.version).toMatch(/^\d+\.\d+/);
  expect(info.capabilities).toEqual({ assignSessionId: false, resumeById: true, continueLast: true, resumePicker: true });

  const s = await create({ project: project.id, agent: 'codex', launch: 'new' });
  expect(s.session.agentType).toBe('codex');
  expect(s.session.externalSessionId).toBeNull();
  const shellPid = await tmux.panePid(s.tmuxName);
  // bin/codex is a wrapper that execs CodexCLI.app/Contents/MacOS/codex with the same argv (none for "new").
  let child: ProcInfo | undefined;
  await expect
    .poll(
      async () => {
        child = (await childrenOf(shellPid)).find((p) => p.args.includes('CodexCLI.app/Contents/MacOS/codex'));
        return child?.args.replace(/^.*CodexCLI\.app\/Contents\/MacOS\/codex/, 'codex') ?? '';
      },
      { message: 'the real codex should run as a child of the pane shell', timeout: 20_000 },
    )
    .toBe('codex');
  spawnedPids.push(child!.pid);
  expect(await processCwd(child!.pid)).toBe(s.session.workingDirectory);
  await expectStatus(page, s.id, 'running');
  note('real-codex', `argv: ${child!.args}`);

  await shownTerminal(page).click();
  let quitVia = 'ctrl-c';
  for (let attempt = 0; attempt < 3 && isPidAlive(child!.pid); attempt++) {
    await page.keyboard.press('Control+c');
    await sleep(700);
    await page.keyboard.press('Control+c');
    await expect.poll(() => isPidAlive(child!.pid), { timeout: 5_000 }).toBe(false).catch(() => undefined);
  }
  if (isPidAlive(child!.pid)) {
    quitVia = 'SIGTERM';
    process.kill(child!.pid, 'SIGTERM');
    await expect.poll(() => isPidAlive(child!.pid)).toBe(false);
  }
  note('real-codex', `quit via ${quitVia}`);
  expect(await tmux.panePid(s.tmuxName), 'same login shell').toBe(shellPid);
  await waitForShell(tmux, s.tmuxName);
  await runInTerminal(page, 'echo P5_CODEX_BACK_$((6*7))');
  await expect.poll(() => paneLineCount(s.tmuxName, 'P5_CODEX_BACK_42'), { timeout: 15_000 }).toBe(1);
  await expectStatus(page, s.id, 'running');
  note('real-codex', `isolated CODEX_HOME entries: ${readdirSync(codexHome).join(',') || '(none)'}`);
});

test('real Claude: new session types the absolute path + --session-id <uuid>, recorded id, cwd; quitting returns to the shell', async () => {
  test.setTimeout(150_000);
  const realClaude = findRealClaude();
  test.skip(!realClaude, 'Claude Code is not installed on this machine');
  const { page } = await launch();
  const project = await newProject('real-claude');

  // Safety first: prove the tmux server's shells see the ISOLATED Claude
  // config dir before any real Claude is launched.
  const probe = await create({ project: project.id, name: 'env probe' });
  await waitForShell(tmux, probe.tmuxName);
  await runInTerminal(page, `[ "$CLAUDE_CONFIG_DIR" = '${claudeConfigDir}' ] && echo P5_CFG_$((40+2))`);
  await expect
    .poll(() => paneLineCount(probe.tmuxName, 'P5_CFG_42'), { message: 'CLAUDE_CONFIG_DIR must reach the session shells' })
    .toBe(1);

  const info = await agentInfo(page, 'claude-code', true);
  expect(info.status).toBe('available');
  const s = await create({ project: project.id, agent: 'claude-code', launch: 'new' });
  expect(s.session.agentType).toBe('claude-code');
  expect(s.session.name).toMatch(/^Claude \d+$/);
  expect(s.session.startup).toEqual({ mode: 'shell' });
  const uuid = s.session.externalSessionId ?? '';
  expect(uuid).toMatch(UUID_RE);
  expect(uuid, 'conversation id differs from the TermHub id').not.toBe(s.id);
  expect(s.tmuxName).not.toContain(uuid);
  expect(s.tmuxName).not.toContain(uuid.replace(/-/g, ''));
  await expect(sessionItemById(page, s.id).getByTestId('session-agent')).toHaveAttribute('data-agent-type', 'claude-code');
  await expect(page.getByTestId('session-info-external-id')).toHaveAttribute('data-external-id', uuid);

  // The real CLI runs as a child of the pane's login shell with exactly the
  // absolute path + --session-id <uuid>, in the session's working directory.
  const shellPid = await tmux.panePid(s.tmuxName);
  let child: ProcInfo | undefined;
  await expect
    .poll(
      async () => {
        child = (await childrenOf(shellPid)).find((p) => p.args.includes('--session-id'));
        return child?.args ?? '';
      },
      { message: 'claude should run as a child of the pane shell', timeout: 20_000 },
    )
    .toBe(`${info.path} --session-id ${uuid}`);
  spawnedPids.push(child!.pid);
  expect(path.isAbsolute(child!.args.split(' ')[0]!)).toBe(true);
  expect(await processCwd(child!.pid)).toBe(s.session.workingDirectory);
  expect(s.session.workingDirectory).toBe(project.path);
  await expectStatus(page, s.id, 'running');
  await sleep(1000);
  expect(
    (await childrenOf(shellPid)).filter((p) => p.args.includes(info.path!)).length,
    'claude typed exactly once',
  ).toBe(1);
  note('real-claude', `argv: ${child!.args}`);

  // Quit Claude (Ctrl+C twice, as a user would): back in the same shell.
  await shownTerminal(page).click();
  let quitVia = 'ctrl-c';
  for (let attempt = 0; attempt < 3 && isPidAlive(child!.pid); attempt++) {
    await page.keyboard.press('Control+c');
    await sleep(700);
    await page.keyboard.press('Control+c');
    await expect.poll(() => isPidAlive(child!.pid), { timeout: 5_000 }).toBe(false).catch(() => undefined);
  }
  if (isPidAlive(child!.pid)) {
    quitVia = 'SIGTERM';
    process.kill(child!.pid, 'SIGTERM');
    await expect.poll(() => isPidAlive(child!.pid)).toBe(false);
  }
  note('real-claude', `quit via ${quitVia}`);
  expect(await tmux.panePid(s.tmuxName), 'same login shell').toBe(shellPid);
  await waitForShell(tmux, s.tmuxName);
  await runInTerminal(page, 'echo P5_BACK_$((6*7))');
  await expect.poll(() => paneLineCount(s.tmuxName, 'P5_BACK_42'), { timeout: 15_000 }).toBe(1);
  expect(await tmux.hasSession(s.tmuxName)).toBe(true);
  await expectStatus(page, s.id, 'running');
  expect((await getSession(page, s.id)).externalSessionId).toBe(uuid);
  note('real-claude', `isolated config dir entries: ${readdirSync(claudeConfigDir).join(',') || '(none)'}`);

  await quit();
  const rows = dbAgentSessions(userDataDir);
  expect(rows.map((r) => [r.session_id, r.provider, r.external_session_id])).toEqual([[s.id, 'claude-code', uuid]]);
  expect(dbSessions(userDataDir).find((r) => r.id === s.id)).toMatchObject({ tmux_session_name: s.tmuxName });
  expectEventsClean(userDataDir, [...ALWAYS_SECRET, uuid]);
});

// ---------------------------------------------------------------------------
// 3. FAKE Codex: launch modes
// ---------------------------------------------------------------------------

test('FAKE codex: new / continue-last / resume <id> / picker -> exact argv once, cwd, recorded id only for resume by id', async () => {
  test.setTimeout(150_000);
  const fakes = makeFakeAgents(tmpRoot, ['codex'], `fake-codex-${Date.now()}`);
  const { page } = await launch(fakes.dir);
  const project = await newProject('codex-modes');
  const sub = path.join(project.path, 'sub');
  mkdirSync(sub);

  const fresh = await create({ project: project.id, agent: 'codex', launch: 'new' });
  expect(fresh.session.agentType).toBe('codex');
  expect(fresh.session.name).toMatch(/^Codex \d+$/);
  expect(fresh.session.externalSessionId).toBeNull();
  let calls = await expectCalls(fakes, 'codex', 1);
  expect(calls[0]).toEqual({ argv: [], cwd: project.path });
  await expect.poll(() => paneFormat(fresh.tmuxName, '#{pane_current_command}')).toBe('sleep');
  await expect(sessionItemById(page, fresh.id).getByTestId('session-agent')).toHaveAttribute('data-agent-type', 'codex');
  await expect(page.getByTestId('session-info-external-id')).toHaveCount(0);
  await expectStatus(page, fresh.id, 'running');

  const last = await create({ project: project.id, agent: 'codex', launch: 'continue-last' });
  calls = await expectCalls(fakes, 'codex', 2);
  expect(calls[1]).toEqual({ argv: ['resume', '--last'], cwd: project.path });
  expect(last.session.externalSessionId).toBeNull();

  const givenId = 'my-codex.session_2';
  const byId = await create({ project: project.id, agent: 'codex', launch: 'resume', externalId: givenId, cwd: sub });
  calls = await expectCalls(fakes, 'codex', 3);
  expect(calls[2]).toEqual({ argv: ['resume', givenId], cwd: realpathSync(sub) });
  expect(byId.session.externalSessionId).toBe(givenId);
  expect(byId.session.workingDirectory).toBe(realpathSync(sub));
  await expect(page.getByTestId('session-info-external-id')).toHaveAttribute('data-external-id', givenId);

  const picker = await create({ project: project.id, agent: 'codex', launch: 'picker' });
  calls = await expectCalls(fakes, 'codex', 4);
  expect(calls[3]).toEqual({ argv: ['resume'], cwd: project.path });
  expect(picker.session.externalSessionId).toBeNull();

  // Each session ran its own fake; the others are still sleeping, independent.
  for (const s of [fresh, last, byId, picker]) {
    expect(await paneFormat(s.tmuxName, '#{pane_current_command}')).toBe('sleep');
  }
  const ids = new Map([
    [fresh.id, ['new', null]],
    [last.id, ['continue-last', null]],
    [byId.id, ['resume', givenId]],
    [picker.id, ['picker', null]],
  ] as const);
  const listed = await listing(page);
  for (const [id, [, ext]] of ids) expect(listed.sessions.find((x) => x.id === id)?.externalSessionId).toBe(ext);

  await quit();
  const rows = dbAgentSessions(userDataDir);
  expect(rows).toHaveLength(4);
  for (const r of rows) {
    const [mode, ext] = ids.get(r.session_id)!;
    expect(r.provider).toBe('codex');
    expect(r.external_session_id).toBe(ext);
    expect((JSON.parse(r.metadata ?? '{}') as { launch?: string }).launch).toBe(mode);
  }
  expectEventsClean(userDataDir, [...ALWAYS_SECRET, givenId]);
});

// ---------------------------------------------------------------------------
// 4. FAKE Claude: launch modes
// ---------------------------------------------------------------------------

test('FAKE claude: new (--session-id), continue-last (--continue), resume (--resume <id>), picker (--resume)', async () => {
  test.setTimeout(150_000);
  const fakes = makeFakeAgents(tmpRoot, ['claude', 'codex'], `fake-claude-${Date.now()}`);
  const { page } = await launch(fakes.dir);
  const info = await agentInfo(page, 'claude-code', true);
  expect(info.path, 'the injected FAKE claude wins over the real one').toBe(fakes.executable('claude'));
  expect(info.version ?? '').toContain(FAKE_CLAUDE_VERSION);
  const project = await newProject('claude-modes');

  const fresh = await create({ project: project.id, agent: 'claude-code', launch: 'new' });
  const u1 = fresh.session.externalSessionId ?? '';
  expect(u1).toMatch(UUID_RE);
  expect(u1).not.toBe(fresh.id);
  let calls = await expectCalls(fakes, 'claude', 1);
  expect(calls[0]).toEqual({ argv: ['--session-id', u1], cwd: project.path });
  await expect(page.getByTestId('session-info-external-id')).toHaveAttribute('data-external-id', u1);

  const last = await create({ project: project.id, agent: 'claude-code', launch: 'continue-last' });
  calls = await expectCalls(fakes, 'claude', 2);
  expect(calls[1]).toEqual({ argv: ['--continue'], cwd: project.path });
  expect(last.session.externalSessionId).toBeNull();

  const given = '1b4e28ba-2fa1-11d2-883f-0016d3cca427';
  const byId = await create({ project: project.id, agent: 'claude-code', launch: 'resume', externalId: given });
  calls = await expectCalls(fakes, 'claude', 3);
  expect(calls[2]).toEqual({ argv: ['--resume', given], cwd: project.path });
  expect(byId.session.externalSessionId).toBe(given);

  const picker = await create({ project: project.id, agent: 'claude-code', launch: 'picker' });
  calls = await expectCalls(fakes, 'claude', 4);
  expect(calls[3]).toEqual({ argv: ['--resume'], cwd: project.path });
  expect(picker.session.externalSessionId).toBeNull();
  expect(fakes.calls('codex')).toEqual([]);

  await quit();
  const rows = dbAgentSessions(userDataDir);
  expect(rows.map((r) => [r.session_id, r.provider, r.external_session_id]).sort()).toEqual(
    [
      [fresh.id, 'claude-code', u1],
      [last.id, 'claude-code', null],
      [byId.id, 'claude-code', given],
      [picker.id, 'claude-code', null],
    ].sort(),
  );
  expectEventsClean(userDataDir, [...ALWAYS_SECRET, u1, given]);
});

// ---------------------------------------------------------------------------
// 5. Validation and unavailable agents
// ---------------------------------------------------------------------------

test('validation: invalid external ids (UI + API), agentLaunch rules, real Codex missing -> AGENT_UNAVAILABLE, nothing created', async () => {
  test.setTimeout(120_000);
  const fakes = makeFakeAgents(tmpRoot, ['claude', 'codex'], `fake-valid-${Date.now()}`);
  let { page } = await launch(fakes.dir);
  const project = await newProject('validation');
  const badIds = ['a b', '$(x)', '-x', '', 'x'.repeat(129), 'a;b', "a'b"];

  // UI: the id field mirrors ExternalSessionIdSchema; an invalid id never submits.
  await openNewSessionDialog(page);
  await page.getByTestId('new-session-agent-claude-code').click();
  await page.getByTestId('new-session-launch-resume').click();
  const idInput = page.getByTestId('new-session-external-id');
  const submit = page.getByTestId('new-session-submit');
  for (const bad of badIds.slice(0, 3)) {
    await idInput.fill(bad);
    if (!(await submit.isDisabled())) {
      await submit.click();
      await sleep(500);
      await expect(page.getByTestId('new-session-dialog'), `invalid id ${JSON.stringify(bad)} must not submit`).toBeVisible();
    }
    expect((await listing(page)).sessions, `nothing created for ${JSON.stringify(bad)}`).toEqual([]);
  }
  await idInput.fill('valid-id_1.2');
  await expect(submit).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('new-session-dialog')).toBeHidden();

  // API.
  const base = { projectId: project.id, cols: 80, rows: 24, startup: { mode: 'shell' } };
  for (const agentType of ['claude-code', 'codex']) {
    for (const bad of badIds) {
      expectErrorCode(
        await sessionsApi.create(page, { ...base, agentType, agentLaunch: { mode: 'resume', externalSessionId: bad } }),
        'VALIDATION_ERROR',
        `${agentType} resume ${JSON.stringify(bad)}`,
      );
    }
    expectErrorCode(await sessionsApi.create(page, { ...base, agentType }), 'VALIDATION_ERROR', `${agentType} w/o agentLaunch`);
    expectErrorCode(
      await sessionsApi.create(page, { ...base, agentType, agentLaunch: { mode: 'resume' } }),
      'VALIDATION_ERROR',
      `${agentType} resume w/o id`,
    );
    expectErrorCode(
      await sessionsApi.create(page, { ...base, agentType, agentLaunch: { mode: 'bogus' } }),
      'VALIDATION_ERROR',
      `${agentType} bogus mode`,
    );
    expectErrorCode(
      await sessionsApi.create(page, {
        ...base,
        agentType,
        agentLaunch: { mode: 'new' },
        startup: { mode: 'command', command: 'echo P5_NO' },
      }),
      'VALIDATION_ERROR',
      `${agentType} with a startup command`,
    );
  }
  expectErrorCode(
    await sessionsApi.create(page, { ...base, agentType: 'shell', agentLaunch: { mode: 'new' } }),
    'VALIDATION_ERROR',
    'shell with agentLaunch',
  );
  expectErrorCode(
    await sessionsApi.create(page, { ...base, agentType: 'gemini', agentLaunch: { mode: 'new' } }),
    'VALIDATION_ERROR',
    'unknown agent type',
  );
  expectErrorCode(
    await sessionsApi.restart(page, { id: UNKNOWN_UUID, runStartupCommand: false, agentAction: 'bogus', cols: 80, rows: 24 }),
    'VALIDATION_ERROR',
    'restart bogus agentAction',
  );
  expect(await tmux.listSessions(), 'refused calls create no tmux session').toEqual([]);
  expect((await listing(page)).sessions).toEqual([]);
  expect(fakes.calls('claude')).toEqual([]);
  expect(fakes.calls('codex')).toEqual([]);

  // Real Codex (no fake on the PATH) is missing -> AGENT_UNAVAILABLE, nothing created.
  ({ page } = await relaunch(null));
  expect((await agentInfo(page, 'codex', true)).status).toBe('missing');
  for (const agentLaunch of [{ mode: 'new' }, { mode: 'continue-last' }, { mode: 'picker' }, { mode: 'resume', externalSessionId: 'abc' }]) {
    expectErrorCode(
      await sessionsApi.create(page, { ...base, agentType: 'codex', agentLaunch }),
      'AGENT_UNAVAILABLE',
      `codex missing ${agentLaunch.mode}`,
    );
  }
  await ensureProject(app(), project.id);
  await openNewSessionDialog(page);
  await expect(page.getByTestId('new-session-agent-codex')).toBeDisabled();
  await page.keyboard.press('Escape');
  await sleep(500);
  expect(await tmux.listSessions(), 'AGENT_UNAVAILABLE creates no tmux session').toEqual([]);
  expect((await listing(page)).sessions, 'AGENT_UNAVAILABLE creates no record').toEqual([]);

  await quit();
  expect(dbSessions(userDataDir)).toEqual([]);
  expect(dbAgentSessions(userDataDir)).toEqual([]);
  expect(dbEvents(userDataDir)).toEqual([]);
});

// ---------------------------------------------------------------------------
// 6. Interrupted agent sessions (tmux server lost) -> explicit restart
// ---------------------------------------------------------------------------

test('FAKE agents interrupted (tmux server lost): recovery_required, nothing auto-started; restart none/resume/continue-last/new', async () => {
  test.setTimeout(240_000);
  const fakes = makeFakeAgents(tmpRoot, ['claude', 'codex'], `fake-lost-${Date.now()}`);
  let { page } = await launch(fakes.dir);
  const project = await newProject('lost-agents');
  const cl = await create({ project: project.id, agent: 'claude-code', launch: 'new', name: 'lost claude' });
  const u1 = cl.session.externalSessionId ?? '';
  expect(u1).toMatch(UUID_RE);
  await expectCalls(fakes, 'claude', 1, 0);
  const cx = await create({ project: project.id, agent: 'codex', launch: 'new', name: 'lost codex' });
  await expectCalls(fakes, 'codex', 1, 0);

  await quit();
  await tmux.killServer();
  expect(await tmux.listSessions()).toEqual([]);

  ({ page } = await launch(fakes.dir));
  await ensureProject(app(), project.id);
  await expectStatus(page, cl.id, 'recovery_required');
  await expectStatus(page, cx.id, 'recovery_required');
  await sessionItemById(page, cl.id).click();
  await expect(inShownTab(page, 'session-ended-panel')).toHaveAttribute('data-status', 'recovery_required');
  await sleep(2000);
  expect(await tmux.listSessions(), 'nothing auto-started after the loss').toEqual([]);
  expect(fakes.calls('claude'), 'claude not auto-resumed').toHaveLength(1);
  expect(fakes.calls('codex'), 'codex not auto-resumed').toHaveLength(1);
  expect((await getSession(page, cl.id)).externalSessionId, 'recorded id kept').toBe(u1);

  // Claude, default action (none): login shell only.
  let s = await restartAgentViaUi(page, cl.id);
  const name1 = s.tmuxSessionName;
  expect(name1).not.toBe(cl.tmuxName);
  expect(await tmux.listSessions()).toEqual([name1]);
  await waitForShell(tmux, name1);
  await expectCalls(fakes, 'claude', 1);
  expect(await paneFormat(name1, '#{pane_current_command}')).not.toBe('sleep');
  expect(s.externalSessionId).toBe(u1);

  // resume -> --resume <recorded uuid>.
  await stopViaMenu(page, cl.id);
  await expectStatus(page, cl.id, 'process_exited');
  s = await restartAgentViaUi(page, cl.id, 'resume');
  let calls = await expectCalls(fakes, 'claude', 2);
  expect(calls[1]).toEqual({ argv: ['--resume', u1], cwd: project.path });
  expect(s.externalSessionId).toBe(u1);

  // continue-last -> --continue.
  await stopViaMenu(page, cl.id);
  await expectStatus(page, cl.id, 'process_exited');
  await restartAgentViaUi(page, cl.id, 'continue-last');
  calls = await expectCalls(fakes, 'claude', 3);
  expect(calls[2]).toEqual({ argv: ['--continue'], cwd: project.path });

  // new -> a NEW uuid, recorded.
  await stopViaMenu(page, cl.id);
  await expectStatus(page, cl.id, 'process_exited');
  s = await restartAgentViaUi(page, cl.id, 'new');
  calls = await expectCalls(fakes, 'claude', 4);
  const u2 = s.externalSessionId ?? '';
  expect(u2).toMatch(UUID_RE);
  expect(u2, 'restart "new" assigns a new conversation id').not.toBe(u1);
  expect(calls[3]).toEqual({ argv: ['--session-id', u2], cwd: project.path });
  await expect(page.getByTestId('session-info-external-id')).toHaveAttribute('data-external-id', u2);

  // Codex without a recorded id: resume impossible (UI disabled, API refused).
  await sessionItemById(page, cx.id).click();
  await expect(inShownTab(page, 'session-ended-panel')).toHaveAttribute('data-status', 'recovery_required');
  await inShownTab(page, 'session-restart-btn').click();
  await expect(page.getByTestId('restart-session-dialog')).toBeVisible();
  await expect(page.getByTestId('restart-agent-resume')).toBeDisabled();
  await expect(page.getByTestId('restart-agent-none')).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('restart-session-dialog')).toBeHidden();
  const before = await tmux.listSessions();
  expectErrorCode(
    await sessionsApi.restart(page, { id: cx.id, runStartupCommand: false, agentAction: 'resume', cols: 80, rows: 24 }),
    'AGENT_RESUME_UNSUPPORTED',
    'codex resume without a recorded id',
  );
  expect(await tmux.listSessions(), 'refused restart creates nothing').toEqual(before);
  expect(await apiStatus(page, cx.id)).toBe('recovery_required');
  await restartAgentViaUi(page, cx.id, 'continue-last');
  const cxCalls = await expectCalls(fakes, 'codex', 2);
  expect(cxCalls[1]).toEqual({ argv: ['resume', '--last'], cwd: project.path });
  expect((await getSession(page, cx.id)).externalSessionId).toBeNull();
  // Live agent session: restart refused.
  expectErrorCode(
    await sessionsApi.restart(page, { id: cl.id, runStartupCommand: false, agentAction: 'new', cols: 80, rows: 24 }),
    'SESSION_IS_LIVE',
    'restart live agent session',
  );

  await quit();
  const rows = dbAgentSessions(userDataDir);
  expect(rows.find((r) => r.session_id === cl.id)?.external_session_id).toBe(u2);
  expect(rows.find((r) => r.session_id === cx.id)?.external_session_id).toBeNull();
  expect(rows).toHaveLength(2);
  const events = expectEventsClean(userDataDir, [...ALWAYS_SECRET, u1, u2]);
  const clEvents = events.filter((e) => e.session_id === cl.id);
  expect(clEvents.map((e) => e.event_type)).toEqual([
    'created',
    'lost',
    'restarted',
    'stopped',
    'restarted',
    'stopped',
    'restarted',
    'stopped',
    'restarted',
  ]);
  const actions = clEvents
    .filter((e) => e.event_type === 'restarted')
    .map((e) => (JSON.parse(e.payload ?? '{}') as { agentAction?: string }).agentAction);
  expect(actions).toEqual(['none', 'resume', 'continue-last', 'new']);
  const cxActions = events
    .filter((e) => e.session_id === cx.id && e.event_type === 'restarted')
    .map((e) => (JSON.parse(e.payload ?? '{}') as { agentAction?: string }).agentAction);
  expect(cxActions).toEqual(['continue-last']);
});

// ---------------------------------------------------------------------------
// 7. Shell sessions unchanged
// ---------------------------------------------------------------------------

test('shell session + startup command still works with agents on the PATH (no agent launched, no agent row)', async () => {
  const fakes = makeFakeAgents(tmpRoot, ['claude', 'codex'], `fake-shell-${Date.now()}`);
  const { page } = await launch(fakes.dir);
  const project = await newProject('shell-smoke');
  const s = await create({ project: project.id, command: 'echo P5_SHELL_$((6*7))' });
  expect(s.session.agentType).toBe('shell');
  expect(s.session.name).toMatch(/^Shell \d+$/);
  expect(s.session.externalSessionId).toBeNull();
  await expect(sessionItemById(page, s.id).getByTestId('session-agent')).toHaveAttribute('data-agent-type', 'shell');
  await expect.poll(() => paneLineCount(s.tmuxName, 'P5_SHELL_42'), { timeout: 15_000 }).toBe(1);
  await sleep(1500);
  expect(await paneLineCount(s.tmuxName, 'P5_SHELL_42'), 'command runs exactly once').toBe(1);
  await waitForShell(tmux, s.tmuxName);
  await runInTerminal(page, 'echo P5_AFTER_$((1+1))');
  await expect.poll(() => paneLineCount(s.tmuxName, 'P5_AFTER_2')).toBe(1);
  expect(fakes.calls('claude')).toEqual([]);
  expect(fakes.calls('codex')).toEqual([]);
  await quit();
  expect(dbAgentSessions(userDataDir)).toEqual([]);
  const row = dbSessions(userDataDir)[0] as (ReturnType<typeof dbSessions>[number] & { agent_type?: string }) | undefined;
  expect(row?.agent_type).toBe('shell');
  expect(JSON.parse(row?.startup_config ?? 'null')).toEqual({ version: 1, mode: 'command', command: 'echo P5_SHELL_$((6*7))' });
});

// ---------------------------------------------------------------------------
// 8. Error isolation
// ---------------------------------------------------------------------------

test('FAKE codex exiting with an error: user back in the shell, other sessions unaffected, next agent session fine', async () => {
  test.setTimeout(150_000);
  const fakes = makeFakeAgents(tmpRoot, ['codex'], `fake-err-${Date.now()}`);
  const { page } = await launch(fakes.dir);
  const project = await newProject('isolation');

  const other = await create({ project: project.id, name: 'bystander' });
  await waitForShell(tmux, other.tmuxName);
  const otherShell = await tmux.panePid(other.tmuxName);
  await runInTerminal(page, 'sleep 600 &');
  await sleep(500);
  const bg = (await childrenOf(otherShell)).find((p) => p.args.startsWith('sleep 600'));
  expect(bg, 'background job in the bystander session').toBeTruthy();
  spawnedPids.push(bg!.pid);

  fakes.setBehavior('codex', 'exit:3');
  const failing = await create({ project: project.id, agent: 'codex', launch: 'new', name: 'failing' });
  await expectCalls(fakes, 'codex', 1, 0);
  await expect.poll(async () => (await tmux.capturePane(failing.tmuxName)).includes('FAKE_CODEX_ERROR rc=3')).toBe(true);
  await waitForShell(tmux, failing.tmuxName);
  await runInTerminal(page, 'echo P5_RC_$?');
  await expect.poll(() => paneLineCount(failing.tmuxName, 'P5_RC_3'), { timeout: 15_000 }).toBe(1);
  await expectStatus(page, failing.id, 'running');
  expect(await tmux.hasSession(failing.tmuxName)).toBe(true);

  // The bystander is untouched and still interactive.
  expect(await tmux.panePid(other.tmuxName)).toBe(otherShell);
  expect(isPidAlive(bg!.pid)).toBe(true);
  // Live tabs: the bystander's tab stays attached while the failing one is shown.
  await expectStatus(page, other.id, 'running');
  await sessionItemById(page, other.id).click();
  await expect(sessionItemById(page, other.id)).toHaveAttribute('aria-current', 'true');
  await expect.poll(() => tmux.clientCount(other.tmuxName)).toBe(1);
  await runInTerminal(page, 'echo P5_OK_$((5*5))');
  await expect.poll(() => paneLineCount(other.tmuxName, 'P5_OK_25')).toBe(1);

  // The failure did not poison the agent manager.
  fakes.setBehavior('codex', 'sleep');
  const next = await create({ project: project.id, agent: 'codex', launch: 'new', name: 'next' });
  await expectCalls(fakes, 'codex', 2, 0);
  await expect.poll(() => paneFormat(next.tmuxName, '#{pane_current_command}')).toBe('sleep');
  expect((await agentInfo(page, 'codex')).status).toBe('available');
  for (const s of [other, failing, next]) expect(await tmux.hasSession(s.tmuxName)).toBe(true);

  await quit();
  expectEventsClean(userDataDir, ALWAYS_SECRET);
});

// ---------------------------------------------------------------------------
// 9. Database content after a mixed run (read-only, app closed)
// ---------------------------------------------------------------------------

test('database: agent_sessions rows match the sessions, events carry no output / command lines / ids', async () => {
  test.setTimeout(120_000);
  const fakes = makeFakeAgents(tmpRoot, ['claude', 'codex'], `fake-db-${Date.now()}`);
  const { page } = await launch(fakes.dir);
  const project = await newProject('db');
  const sh = await create({ project: project.id, name: 'db shell' });
  const cl = await create({ project: project.id, agent: 'claude-code', launch: 'new', name: 'db claude' });
  const cx = await create({ project: project.id, agent: 'codex', launch: 'resume', externalId: 'codex-conv-7', name: 'db codex' });
  await expectCalls(fakes, 'claude', 1, 0);
  await expectCalls(fakes, 'codex', 1, 0);
  const uuid = cl.session.externalSessionId ?? '';
  expect(uuid).toMatch(UUID_RE);
  const l = await listing(page);

  await quit();
  const sessions = dbSessions(userDataDir) as Array<ReturnType<typeof dbSessions>[number] & { agent_type?: string }>;
  expect(sessions.map((r) => [r.id, r.agent_type]).sort()).toEqual(
    [
      [sh.id, 'shell'],
      [cl.id, 'claude-code'],
      [cx.id, 'codex'],
    ].sort(),
  );
  const rows = dbAgentSessions(userDataDir);
  expect(rows.map((r) => [r.session_id, r.provider, r.external_session_id]).sort()).toEqual(
    [
      [cl.id, 'claude-code', uuid],
      [cx.id, 'codex', 'codex-conv-7'],
    ].sort(),
  );
  for (const r of rows) {
    expect(r.id, 'agent row id is its own identity').not.toBe(r.session_id);
    expect(r.metadata ?? '').not.toMatch(/FAKE|ARGC|sleep|--/);
  }
  for (const s of l.sessions) {
    const row = rows.find((r) => r.session_id === s.id);
    expect(row?.external_session_id ?? null).toBe(s.externalSessionId);
  }
  const events = expectEventsClean(userDataDir, [...ALWAYS_SECRET, uuid, 'codex-conv-7', fakes.dir]);
  for (const s of [sh, cl, cx]) {
    expect(events.filter((e) => e.session_id === s.id).map((e) => e.event_type)).toEqual(['created']);
  }
});
