/**
 * Phase 3 acceptance tests: Terminal Engine (IMPLEMENTATION_PLAN.md §6,
 * critical scenarios A/B/C of §6.5, CLAUDE.md §5 and §12).
 *
 * Real, non-simulated: the built Electron app, real tmux control-mode clients, real tmux on a
 * unique test socket. Every test gets its own user-data dir and starts from an
 * empty tmux server (afterEach kills the TEST socket's server only).
 */
import { expect, test, type Page } from '@playwright/test';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  closeApp,
  launchApp,
  runInTerminal,
  inShownTab,
  shownTerminal,
  terminalRows,
  waitForReady,
  waitForShell,
  type LaunchedApp,
  type LaunchOptions,
} from '../helpers/app';
import {
  activeSessionItem,
  createSessionViaUi as createTermHubSessionViaUi,
  listing,
  refreshSessions,
  sessionItemByTmux,
  unlinkedItem,
} from '../helpers/sessions';
import { TmuxHelper, isPidAlive, parentPid, uniqueSocketName } from '../helpers/tmux';

const execFileAsync = promisify(execFile);

const tmux = new TmuxHelper(uniqueSocketName('termhub_e2e3'));
let tmpRoot: string;
let userDataDir: string;
let current: LaunchedApp | undefined;
/** Extra tmux helpers (other sockets) used by a test, cleaned in afterEach. */
const extraSockets: TmuxHelper[] = [];
/** PIDs of background loops started by the tests, killed in afterEach. */
const spawnedPids: number[] = [];

test.beforeAll(async () => {
  tmpRoot = mkdtempSync(path.join(os.tmpdir(), 'termhub-e2e3-'));
  await tmux.killServer();
});

test.beforeEach(async ({}, testInfo) => {
  userDataDir = mkdtempSync(path.join(tmpRoot, `ud-${testInfo.testId.slice(0, 8)}-`));
});

test.afterEach(async ({}, testInfo) => {
  if (current && testInfo.status !== testInfo.expectedStatus) {
    await testInfo.attach('app-logs.txt', { body: current.logs.join(''), contentType: 'text/plain' });
  }
  if (testInfo.status !== testInfo.expectedStatus) {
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
  await closeApp(current);
  current = undefined;
  for (const pid of spawnedPids.splice(0)) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // already gone
    }
  }
  await tmux.killServer();
  for (const extra of extraSockets.splice(0)) await extra.killServer();
});

test.afterAll(async () => {
  await tmux.killServer();
  if (tmpRoot) rmSync(tmpRoot, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Helpers local to this spec
// ---------------------------------------------------------------------------

type Res<T = unknown> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };

async function launch(options: LaunchOptions = {}): Promise<LaunchedApp> {
  current = await launchApp(options.env?.TERMHUB_TMUX_SOCKET ?? tmux.socket, { userDataDir, ...options });
  await waitForReady(current.page);
  return current;
}

/** Call `window.termhub.terminal.<method>(arg)` from the renderer. */
async function terminalApi<T = unknown>(page: Page, method: string, arg?: unknown): Promise<Res<T>> {
  return (await page.evaluate(
    ([m, a]) => {
      const api = (globalThis as unknown as { termhub: { terminal: Record<string, (x?: unknown) => unknown> } })
        .termhub.terminal;
      const fn = api[m as string];
      if (typeof fn !== 'function') return { ok: false, error: { code: 'NO_SUCH_METHOD', message: String(m) } };
      return fn(a);
    },
    [method, arg] as const,
  )) as Res<T>;
}

function expectCode(res: Res, code: string, what: string): void {
  expect(res.ok, `${what}: expected ${code}, got ${JSON.stringify(res)}`).toBe(false);
  if (!res.ok) expect(res.error.code, `${what}: ${res.error.message}`).toBe(code);
}

function sessionItem(page: Page, name: string) {
  return sessionItemByTmux(page, name);
}

/**
 * Phase 4: sessions belong to a project and are created through the
 * new-session dialog (on the socket the running app uses). Returns the tmux
 * session name.
 */
async function createSessionViaUi(_page: Page, t: TmuxHelper): Promise<string> {
  if (!current) throw new Error('app not launched');
  return (await createTermHubSessionViaUi(current, t)).tmuxName;
}

/** Tmux name of the session shown in the workspace (aria-current item). */
async function activeTmuxName(page: Page): Promise<string | null> {
  return activeSessionItem(page).getAttribute('data-tmux-name');
}

/**
 * The shown session ended: a transient Phase 3 `terminal-ended` with
 * sessionAlive=false is accepted, but the final state (asserted separately)
 * is the Phase 4 `session-ended-panel[data-status=process_exited]`.
 */
function sessionEndedIndicator(page: Page) {
  return page.locator(
    '[data-testid="terminal-ended"][data-session-alive="false"], [data-testid="session-ended-panel"][data-status="process_exited"]',
  );
}

/** Visible xterm rows (DOM renderer), nbsp-normalized and trimmed. */
async function visibleLines(page: Page): Promise<string[]> {
  const raw = await terminalRows(page).locator(':scope > div').allTextContents();
  return raw.map((l) => l.replace(/ /g, ' ').trim());
}

async function waitAttached(page: Page, session: string): Promise<void> {
  await expect(sessionItem(page, session)).toHaveAttribute('aria-current', 'true', { timeout: 15_000 });
  await expect(page.getByTestId('terminal-status')).toHaveAttribute('data-status', 'attached');
  await expect.poll(() => tmux.clientCount(session), { message: `${session} should have 1 client` }).toBe(1);
  await expect(shownTerminal(page)).toBeVisible();
}

async function detachViaUi(page: Page, session: string): Promise<void> {
  await page.getByTestId('detach-btn').click();
  await expect.poll(() => tmux.clientCount(session), { message: `${session} client should detach` }).toBe(0);
  await expect(page.getByTestId('terminal-status')).toHaveAttribute('data-status', 'detached');
}

/** All clients on the test socket: `<pid> <session>` lines. */
async function allClients(t: TmuxHelper = tmux): Promise<string[]> {
  const r = await t.run(['list-clients', '-F', '#{client_pid} #{session_name}']);
  if (r.code !== 0) return [];
  return r.stdout.split('\n').map((l) => l.trim()).filter(Boolean);
}

interface PsRow {
  pid: number;
  ppid: number;
  command: string;
}

async function psRows(): Promise<PsRow[]> {
  const { stdout } = await execFileAsync('/bin/ps', ['-axww', '-o', 'pid=,ppid=,command=']);
  return stdout
    .split('\n')
    .map((l) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), command: m[3] ?? '' }));
}

/** Lingering `tmux -L <socket> ... attach-session` client processes. */
async function attachProcesses(t: TmuxHelper = tmux): Promise<PsRow[]> {
  return (await psRows()).filter(
    (r) => r.command.includes(`-L ${t.socket}`) && /\battach(-session)?\b/.test(r.command),
  );
}

async function tmuxOption(name: string, t: TmuxHelper = tmux): Promise<string> {
  const r = await t.run(['show-options', '-gv', name]);
  return r.stdout.trim();
}

async function paneFormat(session: string, format: string): Promise<string> {
  const r = await tmux.run(['display-message', '-p', '-t', `=${session}:`, format]);
  return r.stdout.trim();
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

/**
 * Scroll the xterm viewport to the top: a few mouse-wheel steps first (proves
 * wheel scrolling is local to xterm and moves up), then Cmd+Up (scroll to top;
 * the wheel alone moves ~10 lines per event, too slow for 3000 lines).
 * Returns whether `line` is visible afterwards.
 */
async function scrollToTop(page: Page, line: string, opts: { requireWheelMove?: boolean } = {}): Promise<boolean> {
  const box = await shownTerminal(page).boundingBox();
  if (!box) throw new Error('terminal-container has no box');
  const before = (await visibleLines(page))[0];
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 3; i++) {
    await page.mouse.wheel(0, -4000);
    await page.waitForTimeout(60);
  }
  if (opts.requireWheelMove) {
    await expect
      .poll(async () => (await visibleLines(page))[0], { message: 'mouse wheel scrolls the xterm viewport' })
      .not.toBe(before);
  }
  await shownTerminal(page).click();
  await page.keyboard.press('Meta+ArrowUp');
  await page.waitForTimeout(200);
  return (await visibleLines(page)).includes(line);
}

function note(type: string, description: string): void {
  test.info().annotations.push({ type, description });
  console.log(`[phase3] ${type}: ${description}`);
}

const MB = 1024 * 1024;

// ---------------------------------------------------------------------------
// Critical scenarios (§6.5)
// ---------------------------------------------------------------------------

test('Scenario A — detach: process keeps running, re-attach to the same live session', async () => {
  const { page } = await launch();
  const session = await createSessionViaUi(page, tmux);
  await waitAttached(page, session);
  await waitForShell(tmux, session);
  const shellPid = await tmux.panePid(session);
  const ticker = await startTicker(page, session, 'scenA');
  const cmd = (await psRows()).find((r) => r.pid === ticker.pid)?.command ?? '';
  expect(cmd, 'the long-running process is identifiable').toContain('sh -c');
  await runInTerminal(page, 'echo A_BEFORE_$((40+2))');
  await expect(terminalRows(page)).toContainText('A_BEFORE_42');

  await detachViaUi(page, session);
  expect(await tmux.hasSession(session)).toBe(true);
  expect(isPidAlive(shellPid)).toBe(true);
  const s0 = sizeOf(ticker.tickFile);
  await page.waitForTimeout(1500);
  expect(sizeOf(ticker.tickFile), 'ticks keep growing while detached').toBeGreaterThan(s0);
  await expectTickerAlive(ticker);
  await expect(sessionItem(page, session)).toBeVisible();

  await page.getByTestId('reattach-btn').click();
  await waitAttached(page, session);
  expect(await tmux.panePid(session)).toBe(shellPid);
  await expect(terminalRows(page)).toContainText('A_BEFORE_42');
  await expectTickerAlive(ticker);
  await runInTerminal(page, 'echo A_AFTER_$((40+2))');
  await expect(terminalRows(page)).toContainText('A_AFTER_42');
  await expect.poll(() => tmux.capturePane(session)).toContain('A_AFTER_42');
  await expect(page.getByTestId('error-banner')).toHaveCount(0);
});

test('Scenario B — full quit: tmux keeps session + process, relaunch and re-attach', async () => {
  let { page } = await launch();
  const session = await createSessionViaUi(page, tmux);
  await waitAttached(page, session);
  await waitForShell(tmux, session);
  const shellPid = await tmux.panePid(session);
  const ticker = await startTicker(page, session, 'scenB');
  await runInTerminal(page, 'echo B_BEFORE_$((40+2))');
  await expect(terminalRows(page)).toContainText('B_BEFORE_42');

  const mainProc = current!.app.process();
  await closeApp(current);
  current = undefined;
  await expect.poll(() => mainProc.exitCode !== null || mainProc.signalCode !== null).toBe(true);

  expect(await tmux.hasSession(session), 'tmux server keeps the session').toBe(true);
  expect(isPidAlive(shellPid)).toBe(true);
  await expectTickerAlive(ticker);
  await expect.poll(() => allClients(), { message: 'no stale clients after quit' }).toEqual([]);
  await expect.poll(async () => (await attachProcesses()).length).toBe(0);

  ({ page } = await launch());
  await expect(sessionItem(page, session)).toBeVisible({ timeout: 15_000 });
  await sessionItem(page, session).click();
  await waitAttached(page, session);
  expect(await tmux.panePid(session)).toBe(shellPid);
  await expect(terminalRows(page)).toContainText('B_BEFORE_42');
  await expectTickerAlive(ticker);
  await runInTerminal(page, 'echo B_AFTER_$((40+2))');
  await expect(terminalRows(page)).toContainText('B_AFTER_42');
  await expect.poll(() => tmux.capturePane(session)).toContain('B_AFTER_42');
});

test('Scenario B — SIGTERM to the main process: app exits, session + process survive', async () => {
  let { page } = await launch();
  const session = await createSessionViaUi(page, tmux);
  await waitAttached(page, session);
  await waitForShell(tmux, session);
  const shellPid = await tmux.panePid(session);
  const ticker = await startTicker(page, session, 'sigterm');

  const mainProc = current!.app.process();
  const t0 = Date.now();
  mainProc.kill('SIGTERM');
  await expect
    .poll(() => mainProc.exitCode !== null || mainProc.signalCode !== null, {
      message: 'main process should exit on SIGTERM',
      timeout: 15_000,
    })
    .toBe(true);
  note('sigterm-exit', `exitCode=${mainProc.exitCode} signal=${mainProc.signalCode} after ${Date.now() - t0} ms`);
  current = undefined;

  expect(await tmux.hasSession(session), 'session survives SIGTERM').toBe(true);
  expect(isPidAlive(shellPid)).toBe(true);
  await expectTickerAlive(ticker);
  await expect
    .poll(() => allClients(), { message: 'PTY clients must not outlive the app', timeout: 10_000 })
    .toEqual([]);
  await expect.poll(async () => (await attachProcesses()).length, { timeout: 10_000 }).toBe(0);

  ({ page } = await launch());
  await sessionItem(page, session).click();
  await waitAttached(page, session);
  expect(await tmux.panePid(session)).toBe(shellPid);
  await waitForShell(tmux, session);
  await runInTerminal(page, 'echo SIGTERM_OK_$((40+2))');
  await expect(terminalRows(page)).toContainText('SIGTERM_OK_42');
  await expectTickerAlive(ticker);
});

// Live tabs: each session created from the dialog opens in its own tab and the
// (<= 6) live tabs keep their client, so the "one client" guarantee is now "one
// client PER session, never a duplicate"; the shown terminal still only shows
// its own session and input never leaks.
test('Scenario C — three independent sessions, sidebar navigation, no cross-talk, one client per session', async () => {
  test.setTimeout(240_000);
  const { page } = await launch();
  const names = ['A', 'B', 'C'] as const;
  const sessions: Record<string, string> = {};
  const tickers: Record<string, Ticker> = {};
  // A different command per session, each producing a unique marker.
  const commands: Record<string, [string, string]> = {
    A: ['echo MARK_A_$((1+1))', 'MARK_A_2'],
    B: ["printf 'MARK_B_%s\\n' $((2+2))", 'MARK_B_4'],
    C: ["expr 3 + 3 | sed 's/^/MARK_C_/'", 'MARK_C_6'],
  };
  for (const n of names) {
    const s = await createSessionViaUi(page, tmux);
    sessions[n] = s;
    await waitAttached(page, s);
    await waitForShell(tmux, s);
    tickers[n] = await startTicker(page, s, `scenC${n}`);
    await runInTerminal(page, commands[n]![0]);
    await expect(terminalRows(page)).toContainText(commands[n]![1]);
  }
  const byName = Object.fromEntries(names.map((n) => [sessions[n]!, n]));

  let maxClients = 0;
  let maxPerSession = 0;
  const sampleClients = async (): Promise<string[]> => {
    const c = await allClients();
    maxClients = Math.max(maxClients, c.length);
    const per: Record<string, number> = {};
    for (const l of c) per[l.split(' ')[1]!] = (per[l.split(' ')[1]!] ?? 0) + 1;
    maxPerSession = Math.max(maxPerSession, ...Object.values(per), 0);
    return c;
  };

  /** Checks the attached session's terminal shows only its own markers. */
  const checkIsolation = async (n: string): Promise<void> => {
    await expect(terminalRows(page)).toContainText(commands[n]![1]);
    const text = (await visibleLines(page)).join('\n');
    for (const other of names.filter((x) => x !== n)) {
      expect(text, `terminal of ${n} must not show ${other}'s output`).not.toContain(`MARK_${other}_`);
      expect(text).not.toMatch(new RegExp(`R\\d+_${other}_`));
    }
    const clients = await sampleClients();
    expect(
      clients.map((l) => l.split(' ')[1]).sort(),
      'exactly one TermHub client per session (live tabs), the shown one included',
    ).toEqual(names.map((x) => sessions[x]!).sort());
  };

  // Deliberate navigation rounds: each switch + a command typed in the target.
  let round = 0;
  for (const order of [
    ['A', 'B', 'C'],
    ['C', 'A', 'B'],
    ['B', 'C', 'A'],
  ]) {
    for (const n of order) {
      round++;
      await sessionItem(page, sessions[n]!).click();
      await sampleClients();
      await waitAttached(page, sessions[n]!);
      await sampleClients();
      await checkIsolation(n);
      await waitForShell(tmux, sessions[n]!);
      await runInTerminal(page, `echo R${round}_${n}_$((2+3))`);
      await expect(terminalRows(page)).toContainText(`R${round}_${n}_5`);
      await expect.poll(() => tmux.capturePane(sessions[n]!)).toContain(`R${round}_${n}_5`);
      for (const other of names.filter((x) => x !== n)) {
        expect(await tmux.capturePane(sessions[other]!), `input must not leak into ${other}`).not.toContain(
          `R${round}_${n}_5`,
        );
      }
    }
  }

  // Rapid clicks (no waiting), sampling the client list concurrently.
  let sampling = true;
  const sampler = (async () => {
    while (sampling) {
      await sampleClients();
      await new Promise((r) => setTimeout(r, 30));
    }
  })();
  const rapid = ['B', 'C', 'A', 'C', 'B', 'A', 'B', 'C', 'A', 'B'];
  for (let burst = 0; burst < 3; burst++) {
    for (const n of rapid) {
      await sessionItem(page, sessions[n]!)
        .click({ force: true, noWaitAfter: true, timeout: 2_000 })
        .catch(() => undefined);
    }
    // Settle, then the shown session must be consistent with tmux.
    await expect(page.getByTestId('terminal-status')).toHaveAttribute('data-status', 'attached', {
      timeout: 15_000,
    });
    await page.waitForTimeout(1000);
    const active = await activeTmuxName(page);
    expect(active, 'one session is active after rapid clicks').toBeTruthy();
    const n = byName[active!]!;
    note('rapid-clicks', `burst ${burst}: last clicked ${rapid[rapid.length - 1]}, active ${n}`);
    await waitAttached(page, active!);
    await checkIsolation(n);
  }
  sampling = false;
  await sampler;
  note('scenario-c-max-clients', `${maxClients} (max per session ${maxPerSession})`);
  expect(maxPerSession, 'never two clients on one session').toBeLessThanOrEqual(1);
  expect(maxClients, 'never more clients than live tabs').toBeLessThanOrEqual(names.length);

  // Still interactive on the final session, every process alive.
  const finalActive = (await activeTmuxName(page))!;
  await waitForShell(tmux, finalActive);
  await runInTerminal(page, 'echo FINAL_$((7*6))');
  await expect.poll(() => tmux.capturePane(finalActive)).toContain('FINAL_42');
  for (const n of names) await expectTickerAlive(tickers[n]!);

  await detachViaUi(page, finalActive);
  const others = names.map((x) => sessions[x]!).filter((x) => x !== finalActive);
  await expect
    .poll(async () => (await allClients()).map((l) => l.split(' ')[1]).sort(), { message: 'only the other live tabs stay attached' })
    .toEqual(others.sort());
  // Full quit: no orphan client or attach process; every process alive.
  await closeApp(current);
  current = undefined;
  await expect.poll(() => allClients(), { message: 'no orphan clients after the rounds' }).toEqual([]);
  await expect.poll(async () => (await attachProcesses()).length).toBe(0);
  for (const n of names) await expectTickerAlive(tickers[n]!);
});

// ---------------------------------------------------------------------------
// tmux configuration owned by TermHub
// ---------------------------------------------------------------------------

test('tmux config: TermHub-owned file, status off, no status line', async () => {
  const { page } = await launch();
  const session = await createSessionViaUi(page, tmux);
  await waitAttached(page, session);
  await waitForShell(tmux, session);

  expect(await tmuxOption('status')).toBe('off');
  note('tmux-history-limit', await tmuxOption('history-limit'));
  note('tmux-mouse', await tmuxOption('mouse'));

  const conf = path.join(userDataDir, 'tmux.conf');
  expect(existsSync(conf), `${conf} should exist`).toBe(true);
  expect((statSync(conf).mode & 0o777).toString(8)).toBe('600');

  // The tmux server was started with the TermHub file.
  const server = (await psRows()).find(
    (r) => r.command.includes(`-L ${tmux.socket}`) && r.command.includes('-f') && !/\battach/.test(r.command),
  );
  note('tmux-server-cmd', server?.command ?? '(not found)');

  // No status line: the window height equals the pane height and equals xterm's rows.
  // (A control-mode client reports no `client_height`; its size, set with
  // `refresh-client -C`, is the window size under `window-size latest`.)
  const windowHeight = await paneFormat(session, '#{window_height}');
  const paneHeight = await paneFormat(session, '#{pane_height}');
  expect(paneHeight).toBe(windowHeight);
  await expect.poll(async () => String((await visibleLines(page)).length)).toBe(paneHeight);
  const lines = (await tmux.run(['capture-pane', '-p', '-t', `=${session}:`])).stdout.split('\n');
  const last = lines.filter((l) => l.trim()).pop() ?? '';
  expect(last, 'last pane line is not a tmux status line').not.toMatch(/\[termhub_[^\]]*\]|\d+:[^ ]+\*/);
});

test('tmux config: the user ~/.tmux.conf is ignored (HOME override)', async () => {
  const socket2 = new TmuxHelper(uniqueSocketName('termhub_e2e3h'));
  extraSockets.push(socket2);
  const home = mkdtempSync(path.join(tmpRoot, 'home-'));
  const userConf = 'set -g status on\nset -g status-left USERCONF\nset -g prefix C-a\n';
  writeFileSync(path.join(home, '.tmux.conf'), userConf);
  mkdirSync(path.join(home, '.config', 'tmux'), { recursive: true });
  writeFileSync(path.join(home, '.config', 'tmux', 'tmux.conf'), userConf);

  current = await launchApp(socket2.socket, { userDataDir, env: { HOME: home } });
  const { page } = current;
  await waitForReady(page);
  const session = await createSessionViaUi(page, socket2);
  await expect(sessionItem(page, session)).toHaveAttribute('aria-current', 'true', { timeout: 15_000 });
  await waitForShell(socket2, session);

  expect(await tmuxOption('status', socket2)).toBe('off');
  expect(await tmuxOption('status-left', socket2)).not.toContain('USERCONF');
  const all = (await socket2.run(['show-options', '-g'])).stdout;
  expect(all).not.toContain('USERCONF');
  expect(existsSync(path.join(userDataDir, 'tmux.conf'))).toBe(true);
  expect(await socket2.capturePane(session)).not.toContain('USERCONF');

  await runInTerminal(page, 'echo HOME_OK_$((40+2))');
  await expect(terminalRows(page)).toContainText('HOME_OK_42');
});

test('tmux prefix is disabled: Ctrl+B reaches the program', async () => {
  const { page } = await launch();
  const session = await createSessionViaUi(page, tmux);
  await waitAttached(page, session);
  await waitForShell(tmux, session);
  note('tmux-prefix', `${await tmuxOption('prefix')} / prefix2=${await tmuxOption('prefix2')}`);

  await runInTerminal(page, 'cat -v');
  await expect.poll(() => paneFormat(session, '#{pane_current_command}')).toBe('cat');
  await page.keyboard.press('Control+b');
  await page.keyboard.type('X');
  await page.keyboard.press('Enter');
  await expect.poll(() => tmux.capturePane(session)).toMatch(/\^BX/);
  await expect(terminalRows(page)).toContainText('^BX');
  await page.keyboard.press('Control+c');
  await expect.poll(() => paneFormat(session, '#{pane_current_command}')).not.toBe('cat');
  expect(await tmux.clientCount(session), 'Ctrl+B did not detach the client').toBe(1);
});

// ---------------------------------------------------------------------------
// TerminalView: native scrollback, search, clear
// ---------------------------------------------------------------------------

test('native xterm scrollback, scroll-to-bottom button, history prefilled after re-attach', async () => {
  test.setTimeout(120_000);
  const { page } = await launch();
  const session = await createSessionViaUi(page, tmux);
  await waitAttached(page, session);
  await waitForShell(tmux, session);

  await runInTerminal(page, 'seq 1 3000');
  await expect.poll(async () => (await visibleLines(page)).includes('3000'), { timeout: 20_000 }).toBe(true);
  await page.waitForTimeout(500);

  expect(await scrollToTop(page, '1', { requireWheelMove: true }), 'line "1" reachable by scrolling').toBe(true);
  const top = await visibleLines(page);
  expect(top).toContain('10');
  expect(top).not.toContain('3000');
  await expect(page.getByTestId('terminal-scroll-bottom')).toBeVisible();
  await page.getByTestId('terminal-scroll-bottom').click();
  await expect.poll(async () => (await visibleLines(page)).includes('3000')).toBe(true);
  await expect(page.getByTestId('terminal-scroll-bottom')).toBeHidden();

  // Typing still goes to the shell after scrolling.
  await runInTerminal(page, 'echo SCROLL_$((40+2))');
  await expect(terminalRows(page)).toContainText('SCROLL_42');

  await detachViaUi(page, session);
  await page.getByTestId('reattach-btn').click();
  await waitAttached(page, session);
  await expect(terminalRows(page)).toContainText('SCROLL_42');
  const reached = await scrollToTop(page, '1', { requireWheelMove: true });
  if (!reached) note('prefill-history-limit', await tmuxOption('history-limit'));
  expect(reached, 'early history reachable after re-attach (prefill)').toBe(true);
  expect(await visibleLines(page)).toContain('10');
  await page.getByTestId('terminal-scroll-bottom').click();
  await expect(terminalRows(page)).toContainText('SCROLL_42');
});

/**
 * Lossless live output (control-mode engine): every line of a fast burst must
 * land in xterm's buffer, live and after detach + re-attach. Lines are checked
 * with the search overlay (regex, whole line) so the full scrollback is
 * covered, not only the visible rows. DEPENDS ON the control-mode rewrite.
 */
async function expectEachLineOnce(page: Page, numbers: number[], phase: string): Promise<void> {
  await shownTerminal(page).click();
  await page.keyboard.press('Meta+f');
  await expect(page.getByTestId('terminal-search')).toBeVisible();
  const regex = page.getByTestId('terminal-search-regex');
  if ((await regex.getAttribute('aria-pressed')) !== 'true') await regex.click();
  await expect(regex).toHaveAttribute('aria-pressed', 'true');
  const missing: string[] = [];
  for (const n of numbers) {
    await page.getByTestId('terminal-search-input').fill(`^${n}$`);
    try {
      await expect(page.getByTestId('terminal-search-count')).toHaveText('1 of 1', { timeout: 3_000 });
    } catch {
      missing.push(`${n}: "${(await page.getByTestId('terminal-search-count').textContent())?.trim()}"`);
    }
  }
  await page.getByTestId('terminal-search-close').click();
  await expect(page.getByTestId('terminal-search')).toBeHidden();
  if (missing.length) note('lossless-missing', `${phase}: ${missing.join(', ')}`);
  expect(missing, `${phase}: each line of seq 1 3000 exactly once in xterm`).toEqual([]);
}

test('lossless output: a fast burst keeps every line, live and after re-attach', async () => {
  test.setTimeout(180_000);
  const { page } = await launch();
  const session = await createSessionViaUi(page, tmux);
  await waitAttached(page, session);
  await waitForShell(tmux, session);

  await runInTerminal(page, 'seq 1 3000');
  await expect.poll(async () => (await visibleLines(page)).includes('3000'), { timeout: 20_000 }).toBe(true);
  await page.waitForTimeout(500);
  const sample = [
    1, 2, 3, 10, 99, 100, 250, 500, 750, 1000, 1250, 1500, 1509, 1750, 1917, 2000, 2250, 2500, 2750, 2998, 2999, 3000,
  ];
  for (let i = 0; i < 12; i++) sample.push(1 + Math.floor(Math.random() * 3000));
  const uniq = [...new Set(sample)];
  note('lossless-sample', uniq.join(','));

  await expectEachLineOnce(page, uniq, 'live');

  await detachViaUi(page, session);
  await page.getByTestId('reattach-btn').click();
  await waitAttached(page, session);
  await expect.poll(async () => (await visibleLines(page)).includes('3000'), { timeout: 20_000 }).toBe(true);
  await expectEachLineOnce(page, uniq, 'after re-attach');
});

test('search overlay (Cmd+F), next/prev, Esc returns focus; Cmd+Shift+K clears the local viewport (Cmd+K does not)', async () => {
  test.setTimeout(120_000);
  const { page } = await launch();
  const session = await createSessionViaUi(page, tmux);
  await waitAttached(page, session);
  await waitForShell(tmux, session);

  await runInTerminal(page, 'seq 1 3000');
  await expect.poll(async () => (await visibleLines(page)).includes('3000'), { timeout: 20_000 }).toBe(true);
  await runInTerminal(page, 'for i in 1 2 3; do echo NEEDLE_$((2000+500))_$i; done');
  await expect(terminalRows(page)).toContainText('NEEDLE_2500_3');
  await waitForShell(tmux, session);

  // Half-typed command, then Cmd+F: nothing (no "f") must reach the pane.
  await page.keyboard.type('echo SRCH_A', { delay: 5 });
  await page.keyboard.press('Meta+f');
  await expect(page.getByTestId('terminal-search')).toBeVisible();
  await expect(page.getByTestId('terminal-search-input')).toBeFocused();
  await page.getByTestId('terminal-search-input').fill('2500');

  const count = page.getByTestId('terminal-search-count');
  const numbers = async () => ((await count.textContent()) ?? '').match(/\d+/g)?.map(Number) ?? [];
  await expect.poll(async () => Math.max(0, ...(await numbers())), { message: 'search count >= 1' }).toBeGreaterThanOrEqual(1);
  const initial = (await count.textContent()) ?? '';
  note('search-count', initial);
  if (Math.max(...(await numbers())) > 1) {
    await page.getByTestId('terminal-search-next').click();
    await expect(count).not.toHaveText(initial);
    await page.getByTestId('terminal-search-prev').click();
    await expect(count).toHaveText(initial);
  } else {
    await page.getByTestId('terminal-search-next').click();
    await page.getByTestId('terminal-search-prev').click();
  }
  // Enter / Shift+Enter in the field also navigate.
  await page.getByTestId('terminal-search-input').press('Enter');
  await expect(count).not.toHaveText(initial);
  await page.getByTestId('terminal-search-input').press('Shift+Enter');
  await expect(count).toHaveText(initial);

  // Esc from the field (see the dedicated test below for Esc after a button click).
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('terminal-search')).toBeHidden();
  // Focus is back in the terminal: keep typing without clicking.
  await page.keyboard.type('B', { delay: 5 });
  await page.keyboard.press('Enter');
  await expect.poll(() => tmux.capturePane(session)).toMatch(/^SRCH_AB$/m);
  expect(await tmux.capturePane(session)).not.toContain('SRCH_Af');

  // Close button path.
  await page.keyboard.press('Meta+f');
  await expect(page.getByTestId('terminal-search')).toBeVisible();
  await page.getByTestId('terminal-search-close').click();
  await expect(page.getByTestId('terminal-search')).toBeHidden();

  // Phase 6: Cmd+K is the global search palette (it must NOT clear); clearing moved to Cmd+Shift+K.
  await shownTerminal(page).click();
  const rowsBeforeK = await visibleLines(page);
  expect(rowsBeforeK.join('').length).toBeGreaterThan(0);
  await page.keyboard.press('Meta+k');
  await expect(page.getByTestId('command-palette')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('command-palette')).toBeHidden();
  expect(await visibleLines(page), 'Cmd+K must not clear the viewport').toEqual(rowsBeforeK);
  expect(await scrollToTop(page, '1'), 'nor the local scrollback').toBe(true);
  // Cmd+Shift+K: local viewport cleared, tmux pane untouched, still interactive.
  await shownTerminal(page).click();
  await page.keyboard.press('Meta+Shift+k');
  await expect(terminalRows(page)).not.toContainText('NEEDLE_2500_3');
  expect(await tmux.capturePane(session)).toContain('NEEDLE_2500_3');
  expect(await scrollToTop(page, '1'), 'Cmd+Shift+K also clears local scrollback').toBe(false);
  await runInTerminal(page, 'echo CLEARED_$((40+2))');
  await expect(terminalRows(page)).toContainText('CLEARED_42');
});

test('search: Esc closes the overlay after clicking next/prev, focus back in the terminal', async () => {
  const { page } = await launch();
  const session = await createSessionViaUi(page, tmux);
  await waitAttached(page, session);
  await waitForShell(tmux, session);
  await runInTerminal(page, 'for i in 1 2 3; do echo ESCNEEDLE_$i; done');
  await expect(terminalRows(page)).toContainText('ESCNEEDLE_3');
  await waitForShell(tmux, session);
  await page.keyboard.type('echo ESC_A', { delay: 5 });
  await page.keyboard.press('Meta+f');
  await page.getByTestId('terminal-search-input').fill('ESCNEEDLE');
  await expect(page.getByTestId('terminal-search-count')).toContainText(/\d/);
  await page.getByTestId('terminal-search-next').click();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('terminal-search'), 'Esc must close the overlay whatever has focus in it').toBeHidden({
    timeout: 3_000,
  });
  await page.keyboard.type('B', { delay: 5 });
  await page.keyboard.press('Enter');
  await expect.poll(() => tmux.capturePane(session)).toMatch(/^ESC_AB$/m);
});

test('large output: flood completes, UI stays responsive, main memory bounded', async () => {
  test.setTimeout(180_000);
  const { app, page } = await launch();
  const session = await createSessionViaUi(page, tmux);
  await waitAttached(page, session);
  await waitForShell(tmux, session);

  const rss = () => app.evaluate(() => process.memoryUsage().rss);
  const rss0 = await rss();
  let peak = rss0;
  let sampling = true;
  const sampler = (async () => {
    while (sampling) {
      peak = Math.max(peak, await rss().catch(() => 0));
      await new Promise((r) => setTimeout(r, 250));
    }
  })();

  const t0 = Date.now();
  await runInTerminal(page, 'yes TERMHUB_FLOOD | head -n 300000; echo FLOOD_DONE_$((40+2))');
  await page.waitForTimeout(300);

  // Responsiveness during the flood.
  const paneDoneBefore = (await tmux.capturePane(session)).includes('FLOOD_DONE_42');
  const r0 = Date.now();
  await page.getByTestId('nav-settings').click({ timeout: 5_000 });
  await expect(page.getByTestId('view-settings')).toBeVisible({ timeout: 5_000 });
  await page.getByTestId('nav-workspace').click({ timeout: 5_000 });
  await expect(page.getByTestId('view-workspace')).toBeVisible({ timeout: 5_000 });
  const roundTrip = Date.now() - r0;
  const xtermDoneAtNav = (await visibleLines(page)).includes('FLOOD_DONE_42');

  await expect(terminalRows(page)).toContainText('FLOOD_DONE_42', { timeout: 60_000 });
  const floodMs = Date.now() - t0;
  sampling = false;
  await sampler;
  await page.waitForTimeout(1000);
  const rss1 = await rss();
  const rendererHeap = await page.evaluate(
    () => (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? -1,
  );
  note(
    'flood',
    `300000 lines in ${floodMs} ms; nav round-trip ${roundTrip} ms (pane done before nav: ${paneDoneBefore}, xterm done at nav: ${xtermDoneAtNav})`,
  );
  note(
    'memory',
    `main rss before ${(rss0 / MB).toFixed(1)} MB, peak ${(peak / MB).toFixed(1)} MB, after ${(rss1 / MB).toFixed(1)} MB; renderer heap ${(rendererHeap / MB).toFixed(1)} MB`,
  );
  expect(roundTrip, 'UI responsive during the flood').toBeLessThan(5_000);
  expect(peak - rss0, 'main rss growth < 500 MB').toBeLessThan(500 * MB);
  expect(rss1 - rss0).toBeLessThan(500 * MB);

  await runInTerminal(page, 'echo AFTER_FLOOD_$((40+2))');
  await expect(terminalRows(page)).toContainText('AFTER_FLOOD_42', { timeout: 15_000 });
  expect(await tmux.clientCount(session)).toBe(1);
});

// ---------------------------------------------------------------------------
// Explicit stop, shell exit, session info, leaks
// ---------------------------------------------------------------------------

test('explicit stop: confirm required, kills only the target, never a foreign session', async () => {
  const { page } = await launch();
  const keep = await createSessionViaUi(page, tmux);
  await waitAttached(page, keep);
  await waitForShell(tmux, keep);
  const keepShell = await tmux.panePid(keep);
  const keepTicker = await startTicker(page, keep, 'keep');

  const victim = await createSessionViaUi(page, tmux);
  await waitAttached(page, victim);
  await waitForShell(tmux, victim);
  const victimTicker = await startTicker(page, victim, 'victim');

  // Without explicit confirmation: refused, nothing killed.
  expectCode(await terminalApi(page, 'killSession', { sessionName: victim }), 'VALIDATION_ERROR', 'no confirm');
  expectCode(
    await terminalApi(page, 'killSession', { sessionName: victim, confirm: false }),
    'VALIDATION_ERROR',
    'confirm:false',
  );
  expect(await tmux.hasSession(victim)).toBe(true);

  // Through the UI with confirmation.
  await page.getByTestId('stop-session-btn').click();
  await expect(page.getByTestId('stop-session-dialog')).toBeVisible();
  await page.getByTestId('stop-session-confirm').click();
  await expect.poll(() => tmux.hasSession(victim), { message: 'stopped session is gone' }).toBe(false);
  await expect(sessionEndedIndicator(page)).toBeVisible();
  // Phase 4: the metadata is kept, the record is marked process_exited.
  await expect(sessionItem(page, victim)).toHaveAttribute('data-status', 'process_exited', { timeout: 10_000 });
  await expect(inShownTab(page, 'session-ended-panel')).toHaveAttribute('data-status', 'process_exited', {
    timeout: 10_000,
  });
  await expect.poll(() => isPidAlive(victimTicker.pid), { timeout: 10_000 }).toBe(false);

  // The other session is unaffected.
  expect(await tmux.hasSession(keep)).toBe(true);
  expect(isPidAlive(keepShell)).toBe(true);
  await expectTickerAlive(keepTicker);
  await expect(sessionItem(page, keep)).toBeVisible();

  // Foreign (non-managed) session on the same socket: never killed, never listed.
  const created = await tmux.run(['new-session', '-d', '-s', 'foreign_x']);
  expect(created.code, created.stderr).toBe(0);
  expectCode(
    await terminalApi(page, 'killSession', { sessionName: 'foreign_x', confirm: true }),
    'VALIDATION_ERROR',
    'foreign session',
  );
  expect(await tmux.hasSession('foreign_x')).toBe(true);
  const listed = await listing(page);
  expect(listed.sessions.map((s) => s.tmuxSessionName)).not.toContain('foreign_x');
  expect(listed.unlinked.map((s) => s.name)).not.toContain('foreign_x');
  await refreshSessions(page);
  await expect(sessionItem(page, 'foreign_x')).toHaveCount(0);
  await expect(unlinkedItem(page, 'foreign_x')).toHaveCount(0);
  await expect(page.locator('[data-tmux-name="foreign_x"]')).toHaveCount(0);
  expect(await tmux.hasSession('foreign_x')).toBe(true);
});

test('shell exit: ended indicator, record marked process_exited', async () => {
  const { page } = await launch();
  const other = await createSessionViaUi(page, tmux);
  await waitAttached(page, other);
  await waitForShell(tmux, other);
  const otherShell = await tmux.panePid(other);

  const session = await createSessionViaUi(page, tmux);
  await waitAttached(page, session);
  await waitForShell(tmux, session);
  await runInTerminal(page, 'exit');

  await expect(sessionEndedIndicator(page)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('terminal-exited')).toHaveCount(0);
  await expect.poll(() => tmux.hasSession(session)).toBe(false);
  // Phase 4: the record stays, marked process_exited (no refresh needed).
  await expect(sessionItem(page, session)).toHaveAttribute('data-status', 'process_exited', { timeout: 15_000 });
  await expect(inShownTab(page, 'session-ended-panel')).toHaveAttribute('data-status', 'process_exited', {
    timeout: 15_000,
  });
  expect(await tmux.hasSession(other)).toBe(true);
  expect(isPidAlive(otherShell)).toBe(true);
});

test('session info: foreground command, cwd and pane pid', async () => {
  const { page } = await launch();
  const session = await createSessionViaUi(page, tmux);
  await waitAttached(page, session);
  await waitForShell(tmux, session);
  const dir = realpathSync(mkdtempSync(path.join(tmpRoot, 'cwd-')));
  const panePid = await tmux.panePid(session);

  await runInTerminal(page, `cd '${dir}' && sleep 30`);
  await expect.poll(() => paneFormat(session, '#{pane_current_command}')).toBe('sleep');
  await expect(page.getByTestId('session-info-command')).toContainText('sleep', { timeout: 15_000 });
  const panePath = await paneFormat(session, '#{pane_current_path}');
  expect(panePath).toBe(dir);
  await expect(page.getByTestId('session-info-cwd')).toContainText(path.basename(dir), { timeout: 15_000 });
  const cwdText = (await page.getByTestId('session-info-cwd').textContent())?.trim() ?? '';
  const titleAttr = (await page.getByTestId('session-info-cwd').getAttribute('title')) ?? '';
  expect([cwdText, titleAttr].some((t) => t === dir || t.endsWith(dir.replace(/^\/private/, ''))), `cwd shown: ${cwdText} / ${titleAttr}`).toBe(true);
  await expect(page.getByTestId('session-info-pid')).toContainText(new RegExp(`\\b${panePid}\\b`));

  const info = await terminalApi<{ panePid: number; paneCurrentCommand: string; paneCurrentPath: string }>(
    page,
    'getSessionInfo',
    { sessionName: session },
  );
  expect(info).toMatchObject({ ok: true, data: { panePid, paneCurrentCommand: 'sleep', paneCurrentPath: dir } });
  expectCode(await terminalApi(page, 'getSessionInfo', { sessionName: 'foreign_x' }), 'VALIDATION_ERROR', 'info foreign');

  await shownTerminal(page).click();
  await page.keyboard.press('Control+c');
  await expect(page.getByTestId('session-info-command')).not.toContainText('sleep', { timeout: 15_000 });
});

test('no leaks: 15 attach/detach cycles leave no client and no attach process', async () => {
  test.setTimeout(180_000);
  const { app, page } = await launch();
  const session = await createSessionViaUi(page, tmux);
  await waitAttached(page, session);
  await waitForShell(tmux, session);
  const t0 = Date.now();
  for (let i = 0; i < 15; i++) {
    await detachViaUi(page, session);
    if (i % 2 === 0) await page.getByTestId('reattach-btn').click();
    else await sessionItem(page, session).click();
    await waitAttached(page, session);
    expect(await page.locator('.xterm').count(), 'a single xterm instance').toBe(1);
    expect((await allClients()).length).toBe(1);
  }
  await waitForShell(tmux, session);
  await runInTerminal(page, 'echo CYCLES_$((40+2))');
  await expect(terminalRows(page)).toContainText('CYCLES_42');
  await detachViaUi(page, session);
  note('cycles', `15 cycles in ${Date.now() - t0} ms`);

  await expect.poll(() => allClients(), { message: 'no client after final detach' }).toEqual([]);
  await expect
    .poll(async () => (await attachProcesses()).map((p) => p.command), { message: 'no lingering attach process' })
    .toEqual([]);
  const mainPid = app.process().pid!;
  // Polled: since Phase 4 the renderer re-lists sessions periodically, so a
  // short-lived `tmux list-sessions` child may exist (or be exiting, shown as
  // "(tmux)" until Node reaps it) at any instant. A real leak never goes away.
  await expect
    .poll(
      async () => (await psRows()).filter((r) => r.ppid === mainPid && r.command.includes('tmux')).map((r) => r.command),
      { message: 'no lingering tmux child of the main process', timeout: 10_000 },
    )
    .toEqual([]);
  expect(await tmux.hasSession(session)).toBe(true);
});
