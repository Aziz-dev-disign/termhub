/**
 * Phase 0 acceptance tests (IMPLEMENTATION_PLAN.md §3, CLAUDE.md §12).
 *
 * Real, non-simulated: the built Electron app, a real tmux control-mode client and a real tmux
 * server. Isolation: every run uses a unique tmux socket passed through
 * TERMHUB_TMUX_SOCKET; afterAll kills only that server.
 */
import { expect, test, type Page } from '@playwright/test';
import { mkdtempSync, readFileSync, rmSync, statSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  closeApp,
  launchApp,
  runInTerminal,
  terminalRows,
  waitForReady,
  waitForShell,
  type LaunchedApp,
} from '../helpers/app';
import { createSessionViaUi as createTermHubSessionViaUi, sessionItemByTmux } from '../helpers/sessions';
import { TmuxHelper, isPidAlive, parentPid, uniqueSocketName } from '../helpers/tmux';

const tmux = new TmuxHelper(uniqueSocketName());
let tmpRoot: string;
let current: LaunchedApp | undefined;
/** PIDs of background loops started by the tests, killed in afterAll. */
const spawnedPids: number[] = [];

test.beforeAll(async () => {
  tmpRoot = mkdtempSync(path.join(os.tmpdir(), 'termhub-e2e-'));
  await tmux.killServer(); // paranoia: the socket is unique, should not exist
});

test.afterEach(async ({}, testInfo) => {
  if (current && testInfo.status !== testInfo.expectedStatus) {
    await testInfo.attach('app-logs.txt', { body: current.logs.join(''), contentType: 'text/plain' });
    const sessions = await tmux.listSessions();
    const panes = await Promise.all(
      sessions.map(async (s) => `--- ${s}\n${await tmux.capturePane(s).catch((e) => String(e))}`),
    );
    await testInfo.attach('tmux-state.txt', {
      body: `socket=${tmux.socket}\nsessions=${sessions.join(',')}\n${panes.join('\n')}`,
      contentType: 'text/plain',
    });
  }
  await closeApp(current);
  current = undefined;
});

test.afterAll(async () => {
  for (const pid of spawnedPids) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // already gone
    }
  }
  await tmux.killServer();
  if (tmpRoot) rmSync(tmpRoot, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Helpers local to this spec
// ---------------------------------------------------------------------------

interface Ticker {
  pid: number;
  pidFile: string;
  tickFile: string;
}

function sizeOf(file: string): number {
  return existsSync(file) ? statSync(file).size : 0;
}

/**
 * Start an identifiable background loop inside the session's shell. It records
 * its own PID and appends to a tick file every 200 ms, so liveness can be
 * proven both by PID and by the file still growing.
 */
async function startTicker(page: Page, session: string, label: string): Promise<Ticker> {
  const dir = mkdtempSync(path.join(tmpRoot, `${label}-`));
  const pidFile = path.join(dir, 'pid');
  const tickFile = path.join(dir, 'ticks');
  await runInTerminal(
    page,
    `sh -c 'echo $$ > ${pidFile}; while :; do echo tick >> ${tickFile}; sleep 0.2; done' &`,
  );
  await expect
    .poll(() => (existsSync(pidFile) ? readFileSync(pidFile, 'utf8').trim() : ''), {
      message: 'background loop should write its pid file',
      timeout: 10_000,
    })
    .toMatch(/^\d+$/);
  const pid = Number.parseInt(readFileSync(pidFile, 'utf8').trim(), 10);
  spawnedPids.push(pid);
  // The loop must be a child of the tmux pane's shell (i.e. live inside tmux).
  expect(await parentPid(pid)).toBe(await tmux.panePid(session));
  return { pid, pidFile, tickFile };
}

/** Assert the ticker process is alive and its file keeps growing. */
async function expectTickerAlive(t: Ticker): Promise<void> {
  expect(isPidAlive(t.pid), `ticker pid ${t.pid} should be alive`).toBe(true);
  const start = sizeOf(t.tickFile);
  await expect
    .poll(() => sizeOf(t.tickFile), { message: 'tick file should keep growing', timeout: 5_000 })
    .toBeGreaterThan(start);
}

async function expectNoErrorBanner(page: Page): Promise<void> {
  await expect(page.getByTestId('error-banner')).toHaveCount(0);
}

function sessionItem(page: Page, name: string) {
  return sessionItemByTmux(page, name);
}

/**
 * Phase 4: sessions belong to a project and are created through the
 * new-session dialog. Returns the tmux session name (the identity these
 * Phase 0 checks are about).
 */
async function createSessionViaUi(_page: Page, _tmux: TmuxHelper): Promise<string> {
  if (!current) throw new Error('app not launched');
  return (await createTermHubSessionViaUi(current, tmux)).tmuxName;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test('window opens and React renders the tmux status', async () => {
  current = await launchApp(tmux.socket);
  const { page } = current;
  await waitForReady(page);
  await expect(page.getByTestId('status-pill')).toContainText(/tmux 3\.\d/);
  await expect(page.getByTestId('new-session-btn')).toBeVisible();
  await expectNoErrorBanner(page);
});

test('renderer is sandboxed: no Node, minimal window.termhub API', async () => {
  current = await launchApp(tmux.socket);
  const { page } = current;
  await waitForReady(page);
  const probe = await page.evaluate(() => {
    const w = globalThis as unknown as Record<string, unknown>;
    const proc = (globalThis as Record<string, unknown>).process as
      | { versions?: { node?: string } }
      | undefined;
    const api = w.termhub as Record<string, unknown> | undefined;
    return {
      requireType: typeof (globalThis as Record<string, unknown>).require,
      moduleType: typeof (globalThis as Record<string, unknown>).module,
      nodeVersion: proc?.versions?.node ?? null,
      bufferType: typeof (globalThis as Record<string, unknown>).Buffer,
      apiKeys: api ? Object.keys(api).sort() : null,
      systemKeys: api ? Object.keys(api.system as object).sort() : null,
      terminalKeys: api ? Object.keys(api.terminal as object).sort() : null,
      sessionsKeys: api ? Object.keys(api.sessions as object).sort() : null,
      workspaceKeys: api ? Object.keys(api.workspace as object).sort() : null,
      editKeys: api ? Object.keys(api.edit as object).sort() : null,
      menuKeys: api ? Object.keys(api.menu as object).sort() : null,
      gitKeys: api ? Object.keys(api.git as object).sort() : null,
      apiFrozen: api ? Object.isFrozen(api) : null,
    };
  });
  expect(probe.requireType).toBe('undefined');
  expect(probe.moduleType).toBe('undefined');
  expect(probe.nodeVersion).toBeNull();
  expect(probe.bufferType).toBe('undefined');
  // Phase 2 added the `projects` and `workspace` namespaces, Phase 4 `sessions`, Phase 5 `agents`,
  // Phase 6 `edit` (paste through Main) and `menu` (native menu commands), Phase 7 `git` (read-only status).
  expect(probe.apiKeys).toEqual(['agents', 'appearance', 'changes', 'commands', 'edit', 'general', 'git', 'inspector', 'language', 'menu', 'projects', 'records', 'sessions', 'shellHistory', 'skills', 'system', 'terminal', 'terminalArt', 'uiAppearance', 'updates', 'workspace', 'workspacePreferences']);
  // Phase 8 added system.recoverDatabase (explicit, confirmed, Zod-validated in Main)
  // and `records` (list / confirmed removal of unreadable rows).
  expect(probe.systemKeys).toEqual(['getImportCandidate', 'getInfo', 'getWslDistros', 'getWslInstall', 'importDevData', 'installWsl', 'onWslInstallChanged', 'recheckTmux', 'recoverDatabase', 'setWslDistro']);
  expect(probe.terminalKeys).toEqual(
    [
      // Phase 3 added ack (flow control), getSessionInfo and killSession.
      // Phase 4 removed createSession/listSessions (now sessions.create/list).
      'ack',
      'attach',
      'detach',
      'getSessionInfo',
      'killSession',
      'onAttached',
      'onData',
      'onDetached',
      'onError',
      'onExited',
      // Cmd+click on a file path in the output (validated in Main; never runs executables).
      'openPath',
      // Post-MVP: path of a file dropped on a terminal (preload webUtils, no IPC).
      'pathForDroppedFile',
      'resize',
      'write',
    ].sort(),
  );
  expect(probe.sessionsKeys).toEqual(
    ['adopt', 'create', 'delete', 'list', 'onChanged', 'rename', 'restart', 'stop'].sort(),
  );
  // Phase 6 added workspace.saveLayout.
  expect(probe.workspaceKeys).toEqual(['get', 'saveLayout', 'selectProject', 'selectSession']);
  expect(probe.editKeys).toEqual(['paste']);
  expect(probe.menuKeys).toEqual(['onCommand']);
  // Phase 7: READ-ONLY Git — a single status query, nothing that acts on a repository.
  expect(probe.gitKeys).toEqual(['status']);

  // The bridge works and reports the isolated socket, not the real one.
  const info = await page.evaluate(() =>
    (globalThis as unknown as { termhub: { system: { getInfo(): Promise<unknown> } } }).termhub.system.getInfo(),
  );
  expect(info).toMatchObject({ ok: true, data: { socketName: tmux.socket, tmux: { available: true } } });

  // Invalid input is rejected by Main-side validation, not executed.
  const bad = await page.evaluate(() =>
    (
      globalThis as unknown as {
        termhub: { terminal: { attach(r: unknown): Promise<unknown> } };
      }
    ).termhub.terminal.attach({ sessionName: 'not-managed; rm -rf /', cols: 80, rows: 24 }),
  );
  expect(bad).toMatchObject({ ok: false });
});

test('interactive terminal: typed command output reaches xterm and tmux', async () => {
  current = await launchApp(tmux.socket);
  const { page } = current;
  await waitForReady(page);

  const session = await createSessionViaUi(page, tmux);
  await expect(sessionItem(page, session)).toBeVisible();
  await waitForShell(tmux, session);
  expect(await tmux.clientCount(session)).toBe(1);

  await runInTerminal(page, 'echo TERMHUB_$((40+2))');
  // The literal command line does not contain TERMHUB_42: only real shell output does.
  await expect(terminalRows(page)).toContainText('TERMHUB_42');
  await expect.poll(async () => tmux.capturePane(session)).toContain('TERMHUB_42');
  await expectNoErrorBanner(page);
});

test('detach keeps the tmux session and its processes; re-attach works', async () => {
  current = await launchApp(tmux.socket);
  const { page } = current;
  await waitForReady(page);

  const session = await createSessionViaUi(page, tmux);
  await waitForShell(tmux, session);
  const shellPid = await tmux.panePid(session);
  const ticker = await startTicker(page, session, 'detach');

  await page.getByTestId('detach-btn').click();

  // The client is gone, the session and everything inside it is not.
  await expect.poll(() => tmux.clientCount(session), { message: 'client should detach' }).toBe(0);
  expect(await tmux.hasSession(session)).toBe(true);
  expect(isPidAlive(shellPid)).toBe(true);
  await expectTickerAlive(ticker);
  await expect(sessionItem(page, session)).toBeVisible();

  // Re-attach from the list and prove the shell is the same, live one.
  await sessionItem(page, session).click();
  await expect.poll(() => tmux.clientCount(session), { message: 'client should re-attach' }).toBe(1);
  expect(await tmux.panePid(session)).toBe(shellPid);
  await waitForShell(tmux, session);
  await runInTerminal(page, 'echo REATTACH_$((6*7))');
  await expect(terminalRows(page)).toContainText('REATTACH_42');
  await expect.poll(async () => tmux.capturePane(session)).toContain('REATTACH_42');
  await expectTickerAlive(ticker);
  await expectNoErrorBanner(page);
});

test('founding test: sessions and processes survive a full app quit and re-attach after relaunch', async () => {
  current = await launchApp(tmux.socket);
  let { page } = current;
  await waitForReady(page);

  // Two independent sessions, each with its own running process.
  const sessionA = await createSessionViaUi(page, tmux);
  await waitForShell(tmux, sessionA);
  const tickerA = await startTicker(page, sessionA, 'quitA');
  await runInTerminal(page, 'echo BEFORE_QUIT_A');
  await expect.poll(async () => tmux.capturePane(sessionA)).toContain('BEFORE_QUIT_A');

  const sessionB = await createSessionViaUi(page, tmux);
  await waitForShell(tmux, sessionB);
  const tickerB = await startTicker(page, sessionB, 'quitB');
  const shellA = await tmux.panePid(sessionA);
  const shellB = await tmux.panePid(sessionB);

  // Full quit of TermHub (main process exits).
  const mainProc = current.app.process();
  await closeApp(current);
  current = undefined;
  await expect.poll(() => mainProc.exitCode !== null || mainProc.signalCode !== null).toBe(true);

  // tmux and the work inside it are untouched; no stale clients remain.
  for (const [session, shell, ticker] of [
    [sessionA, shellA, tickerA],
    [sessionB, shellB, tickerB],
  ] as const) {
    expect(await tmux.hasSession(session), `${session} should survive app quit`).toBe(true);
    expect(isPidAlive(shell)).toBe(true);
    await expectTickerAlive(ticker);
    await expect.poll(() => tmux.clientCount(session)).toBe(0);
  }

  // Relaunch with the same socket: sessions are discovered at startup.
  current = await launchApp(tmux.socket);
  page = current.page;
  await waitForReady(page);
  await expect(sessionItem(page, sessionA)).toBeVisible({ timeout: 15_000 });
  await expect(sessionItem(page, sessionB)).toBeVisible();

  await sessionItem(page, sessionA).click();
  await expect.poll(() => tmux.clientCount(sessionA)).toBe(1);
  expect(await tmux.panePid(sessionA)).toBe(shellA);
  // Scrollback from before the quit is still there.
  await expect(terminalRows(page)).toContainText('BEFORE_QUIT_A');
  await waitForShell(tmux, sessionA);
  await runInTerminal(page, 'echo AFTER_RELAUNCH_$((40+2))');
  await expect(terminalRows(page)).toContainText('AFTER_RELAUNCH_42');
  await expect.poll(async () => tmux.capturePane(sessionA)).toContain('AFTER_RELAUNCH_42');
  await expectTickerAlive(tickerA);
  await expectTickerAlive(tickerB);
  await expectNoErrorBanner(page);
});
