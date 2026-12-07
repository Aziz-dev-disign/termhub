/**
 * Phase 9 resilience tests (IMPLEMENTATION_PLAN.md §12, CLAUDE.md §5 / §12).
 *
 * Real, non-simulated: the built Electron app, real SQLite, real tmux on a
 * unique test socket, real login shells and processes.
 *
 * - Renderer crash: `webContents.forcefullyCrashRenderer()` from the Electron
 *   main context (a real renderer process crash). The only stub is the native
 *   "Reload / Quit" message box (`dialog.showMessageBox` in Main), which
 *   Playwright cannot drive; it records its calls.
 * - Main crash: SIGKILL of the Electron main process (no quit sequence).
 * - Inaccessible working directory (chmod 000) and a 50 MB output burst.
 *
 * Parallel-safe isolation: every test has its own tmux socket, its own
 * user-data dir (own termhub.db, own single-instance lock) and its own temp
 * folders; afterEach kills only that test's tmux server and, after a crash
 * test, only the processes of that test's Electron instance (found by its
 * unique --user-data-dir). The real `termhub` socket and the user's data are
 * never touched.
 *
 * Already covered elsewhere (not duplicated here):
 * - process ended: phase3-terminal-engine.spec.ts:893, phase4-session-manager.spec.ts:616,
 *   phase6-workspace.spec.ts:833;
 * - agent absent: phase5-agent-manager.spec.ts:624 (real Codex missing), phase8-restore.spec.ts:576;
 * - inaccessible PROJECT folder (chmod 000): phase2-projects.spec.ts:546;
 * - SIGTERM to Main (clean quit path): phase3-terminal-engine.spec.ts:347;
 * - 4.8 MB flood in a single pane (nav round-trip, main RSS): phase3-terminal-engine.spec.ts:771.
 */
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SessionsListing, TermHubSession } from '../../packages/shared/src/ipc';
import type { IpcResult } from '../../packages/shared/src/result';
import { launchApp, waitForReady, waitForShell, type LaunchedApp } from '../helpers/app';
import { createProjectViaUi, dbFileOf, expectErrorCode, listProjects, quitAndWait, type Project } from '../helpers/projects';
import { apiStatus, dbSessions, ensureProject, listing, refreshSessions, sessionItemById, sessionsApi } from '../helpers/sessions';
import { recoveryBadge, recoveryPanel, settle } from '../helpers/restore';
import {
  crashRenderer,
  instanceProcesses,
  killInstance,
  loadCount,
  messageBoxCalls,
  rendererClick,
  rendererEval,
  rendererPane,
  rendererStatusPill,
  rendererTypeLine,
  stubMessageBox,
  waitForExit,
  waitForLoads,
  watchLoads,
} from '../helpers/resilience';
import { TmuxHelper, isPidAlive, uniqueSocketName } from '../helpers/tmux';
import {
  activePane,
  attachProcesses,
  createShellApi,
  expectClientCounts,
  focusPane,
  paneBySession,
  paneRows,
  panes,
  pickInPicker,
  typeInPane,
} from '../helpers/workspace';

const MB = 1024 * 1024;
/** 50 MiB burst: FLOOD_LINES numbered lines of FLOOD_WIDTH + 1 bytes (narrower than a split pane: no wrap). */
const FLOOD_LINES = 1_310_720;
const FLOOD_WIDTH = 39;

let tmux: TmuxHelper;
let tmpRoot: string;
let userDataDir: string;
let current: LaunchedApp | undefined;
/** Folders chmod'ed by a test: permissions restored in afterEach so cleanup works. */
const lockedDirs = new Set<string>();

test.beforeAll(() => {
  tmpRoot = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'termhub-e2e9-')));
});

test.beforeEach(async ({}, testInfo) => {
  tmux = new TmuxHelper(uniqueSocketName('termhub_e2e9'));
  userDataDir = realpathSync(mkdtempSync(path.join(tmpRoot, `ud-${testInfo.testId.slice(0, 8)}-`)));
});

test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) {
    if (current) await testInfo.attach('app-logs.txt', { body: current.logs.join(''), contentType: 'text/plain' });
    const sessions = await tmux.listSessions();
    await testInfo.attach('tmux-state.txt', {
      body: `socket=${tmux.socket}\nsessions=${sessions.join(',')}`,
      contentType: 'text/plain',
    });
  }
  // Parents may be locked too: restore the most recently locked first.
  for (const d of [...lockedDirs].reverse()) {
    try {
      chmodSync(d, 0o755);
    } catch {
      // already removed
    }
  }
  lockedDirs.clear();
  await quitAndWait(current).catch(() => undefined);
  current = undefined;
  // Crash tests: nothing of THIS instance may survive (helpers of a killed main).
  await killInstance(userDataDir);
  await tmux.killServer();
});

test.afterAll(async () => {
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

async function quit(): Promise<void> {
  await quitAndWait(current);
  current = undefined;
}

function app(): LaunchedApp {
  if (!current) throw new Error('app not launched');
  return current;
}

function makeDir(rel: string): string {
  const dir = path.join(tmpRoot, 'projects', `${rel}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`);
  mkdirSync(dir, { recursive: true });
  return realpathSync(dir);
}

async function newProject(rel: string): Promise<Project> {
  const p = await createProjectViaUi(app().page, app().app, makeDir(rel));
  await ensureProject(app(), p.id);
  return p;
}

/** Open a session from the sidebar (shown in the active pane) and wait until attached. */
async function openFromSidebar(page: Page, x: TermHubSession): Promise<Locator> {
  await sessionItemById(page, x.id).click();
  const pane = paneBySession(page, x.id);
  await expect(pane).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
  return pane;
}

/** Split the active pane (Cmd+D) and show `x` in the new pane. */
async function splitWith(page: Page, x: TermHubSession): Promise<Locator> {
  const before = await panes(page).count();
  await page.keyboard.press('Meta+d');
  await expect(panes(page)).toHaveCount(before + 1);
  await expect(activePane(page)).toHaveAttribute('data-pane-state', 'empty');
  await pickInPicker(page, x.id);
  return paneBySession(page, x.id);
}

/** Two shell sessions shown side by side (split view), each printing a marker. */
async function splitOfTwo(tag: string): Promise<{ page: Page; s: TermHubSession[]; pids: number[] }> {
  const { page } = await launch();
  const project = await newProject(tag);
  const s = [
    await createShellApi(page, project.id, `${tag} A`, tmux),
    await createShellApi(page, project.id, `${tag} B`, tmux),
  ];
  for (const x of s) await waitForShell(tmux, x.tmuxSessionName);
  const paneA = await openFromSidebar(page, s[0]!);
  const paneB = await splitWith(page, s[1]!);
  for (const [i, pane] of [paneA, paneB].entries()) {
    await typeInPane(page, pane, `echo ${tag.toUpperCase()}_${i}_$((40+2))`);
    await expect(paneRows(pane)).toContainText(`${tag.toUpperCase()}_${i}_42`);
  }
  await expectClientCounts(tmux, { [s[0]!.tmuxSessionName]: 1, [s[1]!.tmuxSessionName]: 1 });
  const pids = [await tmux.panePid(s[0]!.tmuxSessionName), await tmux.panePid(s[1]!.tmuxSessionName)];
  // Let the workspace layout persist (debounced) before any crash.
  await settle(1000);
  return { page, s, pids };
}

/** `window.termhub.<ns>.<method>(arg)` in the CURRENT renderer (usable after a crash, see helpers/resilience.ts). */
async function rendererApi<T>(electronApp: ElectronApplication, ns: string, method: string, arg?: unknown): Promise<T> {
  const res = await rendererEval<IpcResult<T>>(
    electronApp,
    `window.termhub[${JSON.stringify(ns)}][${JSON.stringify(method)}](${arg === undefined ? '' : JSON.stringify(arg)})`,
  );
  if (!res.ok) throw new Error(`${ns}.${method} failed: ${res.error.code}`);
  return res.data;
}

async function rendererPaneState(electronApp: ElectronApplication, id: string): Promise<string> {
  return (await rendererPane(electronApp, id).catch(() => null))?.state ?? 'absent';
}

async function rendererPaneText(electronApp: ElectronApplication, id: string): Promise<string> {
  return (await rendererPane(electronApp, id).catch(() => null))?.text ?? '';
}

/** Click a pane's terminal (activates + focuses it) then type a line, with real input events. */
async function rendererTypeInPane(electronApp: ElectronApplication, id: string, line: string): Promise<void> {
  const info = await rendererPane(electronApp, id);
  if (!info?.center) throw new Error(`pane ${id} is not rendered`);
  await rendererClick(electronApp, info.center.x, info.center.y);
  await expect.poll(async () => (await rendererPane(electronApp, id))?.active, { message: 'pane activated' }).toBe(true);
  await rendererTypeLine(electronApp, line);
}

/**
 * After a reload: both panes are re-attached to the SAME tmux sessions (same
 * pane PID), their earlier output is intact, input works, and exactly one
 * control client per session remains (the dead renderer's were released).
 */
async function expectReattached(
  electronApp: ElectronApplication,
  tag: string,
  s: TermHubSession[],
  pids: number[],
  round: number,
): Promise<void> {
  await expect
    .poll(() => rendererStatusPill(electronApp).catch(() => ''), { message: 'reloaded UI ready', timeout: 15_000 })
    .toMatch(/tmux \d+\.\d+/);
  for (const [i, x] of s.entries()) {
    await expect
      .poll(() => rendererPaneState(electronApp, x.id), { message: `pane ${i} re-attached after reload ${round}`, timeout: 15_000 })
      .toBe('attached');
    expect(await tmux.panePid(x.tmuxSessionName), 'same tmux pane process').toBe(pids[i]);
    await expect
      .poll(() => rendererPaneText(electronApp, x.id), { message: 'earlier output intact' })
      .toContain(`${tag.toUpperCase()}_${i}_42`);
  }
  for (const [i, x] of s.entries()) {
    await rendererTypeInPane(electronApp, x.id, `echo R${round}_${i}_$((10+11))`);
    await expect
      .poll(() => rendererPaneText(electronApp, x.id), { message: 'input works after reload' })
      .toContain(`R${round}_${i}_21`);
  }
  await settle(500);
  await expectClientCounts(tmux, { [s[0]!.tmuxSessionName]: 1, [s[1]!.tmuxSessionName]: 1 }, 'no duplicate clients');
  expect(await attachProcesses(tmux), 'one control-client process per visible pane').toHaveLength(2);
  expect(
    await rendererEval<number>(electronApp, `document.querySelectorAll('[data-testid="recovery-panel"]').length`),
    'no recovery panel',
  ).toBe(0);
}

/** A background ticker in the session's shell: appends to a file every 200 ms. */
async function startTicker(page: Page, pane: Locator, label: string): Promise<string> {
  const file = path.join(tmpRoot, `tick-${label}-${Date.now().toString(36)}.txt`);
  await typeInPane(page, pane, `while :; do echo t >> ${file}; sleep 0.2; done &`);
  await expect.poll(() => lineCount(file), { message: `${label} ticker should run` }).toBeGreaterThan(0);
  return file;
}

function lineCount(file: string): number {
  return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).length : 0;
}

/**
 * Searches each flood line number (regex, whole line) in a pane's xterm
 * buffer with the real search overlay (Cmd+F) and returns the result summary
 * per number ('1 of 1', 'No results'...). Covers the whole scrollback.
 */
async function searchLines(page: Page, pane: Locator, numbers: number[]): Promise<Record<number, string>> {
  await focusPane(pane);
  await page.keyboard.press('Meta+f');
  const overlay = pane.getByTestId('terminal-search');
  await expect(overlay).toBeVisible();
  const regex = overlay.getByTestId('terminal-search-regex');
  if ((await regex.getAttribute('aria-pressed')) !== 'true') await regex.click();
  await expect(regex).toHaveAttribute('aria-pressed', 'true');
  const out: Record<number, string> = {};
  const count = overlay.getByTestId('terminal-search-count');
  for (const n of numbers) {
    // Exact padded line: with `^0*N$` the addon matches once per leading-zero offset.
    await overlay.getByTestId('terminal-search-input').fill(`^${String(n).padStart(FLOOD_WIDTH, '0')}$`);
    await expect(count).toHaveText(/^(\d+ of \d+|\d+\+ matches|No results)$/, { timeout: 5_000 });
    await page.waitForTimeout(200); // let an incremental search settle
    out[n] = ((await count.textContent()) ?? '').trim();
  }
  await overlay.getByTestId('terminal-search-close').click();
  await expect(overlay).toBeHidden();
  return out;
}

async function expectTicking(file: string, message: string): Promise<void> {
  const n = lineCount(file);
  await expect.poll(() => lineCount(file), { message, timeout: 5_000 }).toBeGreaterThan(n);
}

// ---------------------------------------------------------------------------
// 1. Renderer crash -> bounded automatic reload
// ---------------------------------------------------------------------------

test('renderer crash: the window reloads and re-attaches the visible panes to the same tmux sessions; no dialog', async () => {
  test.setTimeout(120_000);
  const { s, pids } = await splitOfTwo('crash1');
  const { app: electronApp } = app();
  await stubMessageBox(electronApp, 0);
  await watchLoads(electronApp);

  await crashRenderer(electronApp);
  await waitForLoads(electronApp, 1);
  await expectReattached(electronApp, 'crash1', s, pids, 1);
  expect(await messageBoxCalls(electronApp), 'a single crash never prompts').toEqual([]);
  expect(app().logs.join('')).toContain('renderer process gone');

  // The reloaded renderer is fully functional through the real preload + IPC.
  const projects = await rendererApi<Project[]>(electronApp, 'projects', 'list');
  const c = await rendererApi<TermHubSession>(electronApp, 'sessions', 'create', {
    projectId: projects[0]!.id,
    name: 'after crash',
    agentType: 'shell',
    startup: { mode: 'shell' },
    cols: 80,
    rows: 24,
  });
  expect(await tmux.hasSession(c.tmuxSessionName)).toBe(true);
  const after = await rendererApi<SessionsListing>(electronApp, 'sessions', 'list');
  for (const x of s) expect(after.sessions.find((y) => y.id === x.id)?.status).toBe('running');
});

test('3 renderer crashes within 60 s: automatic reload stops, Reload / Quit dialog; "Reload" reloads and re-attaches', async () => {
  test.setTimeout(150_000);
  const { s, pids } = await splitOfTwo('crash3');
  const { app: electronApp } = app();
  await stubMessageBox(electronApp, 0); // "Reload"
  await watchLoads(electronApp);

  for (let round = 1; round <= 2; round += 1) {
    await crashRenderer(electronApp);
    await waitForLoads(electronApp, round);
    await expectReattached(electronApp, 'crash3', s, pids, round);
    expect(await messageBoxCalls(electronApp), `crash ${round}: reloaded without prompting`).toEqual([]);
  }

  await crashRenderer(electronApp);
  await expect.poll(async () => (await messageBoxCalls(electronApp)).length, { message: 'dialog shown on the 3rd crash' }).toBe(1);
  const [call] = await messageBoxCalls(electronApp);
  expect(call?.buttons).toEqual(['Reload', 'Quit']);
  expect(call?.type).toBe('warning');
  // "Reload" chosen: one more load, everything re-attached.
  await waitForLoads(electronApp, 3);
  await expectReattached(electronApp, 'crash3', s, pids, 3);
  expect(await messageBoxCalls(electronApp)).toHaveLength(1);
});

test('3 renderer crashes, "Quit": the app quits normally, tmux sessions and processes survive, relaunch re-attaches', async () => {
  test.setTimeout(150_000);
  const { page, s, pids } = await splitOfTwo('crashq');
  const { app: electronApp } = app();
  const ticker = await startTicker(page, paneBySession(page, s[0]!.id), 'crashq');
  await stubMessageBox(electronApp, 1); // "Quit"
  await watchLoads(electronApp);

  await crashRenderer(electronApp);
  await waitForLoads(electronApp, 1);
  await expectReattached(electronApp, 'crashq', s, pids, 1);
  await crashRenderer(electronApp);
  await waitForLoads(electronApp, 2);
  await expectReattached(electronApp, 'crashq', s, pids, 2);

  const proc = electronApp.process();
  const logs = app().logs;
  await crashRenderer(electronApp);
  await expect
    .poll(() => proc.exitCode !== null || proc.signalCode !== null, { message: 'main process should exit after "Quit"', timeout: 20_000 })
    .toBe(true);
  current = undefined;
  expect(proc.exitCode, 'normal quit (exit code 0)').toBe(0);
  const out = logs.join('');
  expect(out).toContain('renderer crashed repeatedly');
  expect(out).toContain('user chose to quit');
  expect(out, 'ordered quit sequence ran').toContain('shutdown complete');

  // tmux preserved: same sessions, same processes, no client left behind.
  for (const [i, x] of s.entries()) {
    expect(await tmux.hasSession(x.tmuxSessionName)).toBe(true);
    expect(await tmux.panePid(x.tmuxSessionName)).toBe(pids[i]);
  }
  await expectTicking(ticker, 'the background process keeps running after the quit');
  await expectClientCounts(tmux, {});

  // Relaunch: re-attached to the same sessions, no recovery panel.
  const relaunched = await launch();
  for (const [i, x] of s.entries()) {
    const pane = paneBySession(relaunched.page, x.id);
    await expect(pane).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
    await expect(paneRows(pane)).toContainText(`CRASHQ_${i}_42`);
  }
  await expect(recoveryPanel(relaunched.page)).toHaveCount(0);
  expect(await loadCount(relaunched.app).catch(() => -1), 'fresh instance (no test globals)').toBe(-1);
});

// ---------------------------------------------------------------------------
// 2. Main process crash (SIGKILL)
// ---------------------------------------------------------------------------

test('main process SIGKILL: tmux sessions and processes survive; relaunch opens the DB, re-attaches, no duplicate, no recovery panel', async () => {
  test.setTimeout(150_000);
  const { page, s, pids } = await splitOfTwo('kill');
  const tickers = [
    await startTicker(page, paneBySession(page, s[0]!.id), 'kill-a'),
    await startTicker(page, paneBySession(page, s[1]!.id), 'kill-b'),
  ];
  const before = await listing(page);
  const mainPid = app().app.process().pid;
  if (!mainPid) throw new Error('no main pid');
  expect((await instanceProcesses(userDataDir)).length, 'instance processes are identifiable').toBeGreaterThan(0);

  process.kill(mainPid, 'SIGKILL');
  await waitForExit(() => isPidAlive(mainPid), 'main process should be gone');
  current = undefined;

  // Nothing of the instance survives the main crash (no orphan helper / control client).
  await expect
    .poll(async () => (await instanceProcesses(userDataDir)).map((r) => r.command.slice(0, 120)), {
      message: 'Electron helper processes of the killed instance should exit',
      timeout: 15_000,
    })
    .toEqual([]);
  await expect
    .poll(async () => (await attachProcesses(tmux)).length, { message: 'orphan control clients should exit', timeout: 15_000 })
    .toBe(0);
  await expectClientCounts(tmux, {});

  for (const [i, x] of s.entries()) {
    expect(await tmux.hasSession(x.tmuxSessionName)).toBe(true);
    expect(await tmux.panePid(x.tmuxSessionName)).toBe(pids[i]);
    await expectTicking(tickers[i]!, `${x.name}: background process keeps running after the main crash`);
  }
  // The kill left the WAL behind (no clean close): the next open must recover it.
  const walExisted = existsSync(`${dbFileOf(userDataDir)}-wal`);

  const relaunched = await launch();
  const after = await listing(relaunched.page);
  expect(after.databaseAvailable, 'database opens after the crash').toBe(true);
  expect(after.sessions.map((x) => x.id).sort()).toEqual(before.sessions.map((x) => x.id).sort());
  // Live (tmux alive): 'detached' until the restored workspace re-attaches, then 'running'.
  for (const x of s) expect(after.sessions.find((y) => y.id === x.id)?.status).toMatch(/^(running|detached)$/);
  for (const [i, x] of s.entries()) {
    const pane = paneBySession(relaunched.page, x.id);
    await expect(pane).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
    await expect(paneRows(pane)).toContainText(`KILL_${i}_42`);
    await typeInPane(relaunched.page, pane, `echo AFTER_KILL_${i}_$((40+2))`);
    await expect(paneRows(pane)).toContainText(`AFTER_KILL_${i}_42`);
  }
  await settle(500);
  await expect(recoveryPanel(relaunched.page)).toHaveCount(0);
  await expect(recoveryBadge(relaunched.page)).toHaveCount(0);
  await expectClientCounts(tmux, { [s[0]!.tmuxSessionName]: 1, [s[1]!.tmuxSessionName]: 1 });

  await quit();
  const rows = dbSessions(userDataDir);
  expect(rows.map((r) => r.id).sort(), 'no duplicate / lost record').toEqual(before.sessions.map((x) => x.id).sort());
  expect(new Set(rows.map((r) => r.tmux_session_name)).size).toBe(rows.length);
  test.info().annotations.push({ type: 'wal', description: `-wal present after SIGKILL: ${walExisted}` });
});

// ---------------------------------------------------------------------------
// 3. Inaccessible working directory (chmod 000)
// ---------------------------------------------------------------------------

test('inaccessible working directory (chmod 000): creation refused, nothing started; a live session survives its folder becoming inaccessible', async () => {
  test.setTimeout(90_000);
  const { page } = await launch();
  const project = await newProject('perm');
  const live = await createShellApi(page, project.id, 'perm live', tmux);
  await waitForShell(tmux, live.tmuxSessionName);
  const pane = await openFromSidebar(page, live);
  const livePid = await tmux.panePid(live.tmuxSessionName);

  // 1. A chmod 000 sub-folder as working directory: refused, nothing created.
  const locked = path.join(project.path, 'locked');
  mkdirSync(locked);
  lockedDirs.add(locked);
  chmodSync(locked, 0o000);
  const tmuxBefore = (await tmux.listSessions()).sort();
  const idsBefore = (await listing(page)).sessions.map((x) => x.id).sort();
  const base = { projectId: project.id, agentType: 'shell', startup: { mode: 'shell' }, cols: 80, rows: 24 };
  expectErrorCode(
    await sessionsApi.create(page, { ...base, name: 'locked', workingDirectory: locked }),
    'WORKING_DIRECTORY_INVALID',
    'chmod 000 working directory',
  );

  // 2. The PROJECT folder itself becomes inaccessible while a session runs in it.
  lockedDirs.add(project.path);
  chmodSync(project.path, 0o000);
  expectErrorCode(
    await sessionsApi.create(page, { ...base, name: 'in locked project' }),
    'WORKING_DIRECTORY_INVALID',
    'default working directory = inaccessible project folder',
  );
  expect((await tmux.listSessions()).sort(), 'no tmux session started').toEqual(tmuxBefore);
  expect((await listing(page)).sessions.map((x) => x.id).sort(), 'no record created').toEqual(idsBefore);
  expect((await listProjects(page)).find((p) => p.id === project.id)?.availability).toBe('inaccessible');

  // The live session is unaffected: same process, input works, still attached.
  expect(await apiStatus(page, live.id)).toBe('running');
  expect(await tmux.panePid(live.tmuxSessionName)).toBe(livePid);
  await typeInPane(page, pane, 'echo STILL_ALIVE_$((40+2))');
  await expect(paneRows(pane)).toContainText('STILL_ALIVE_42');
  await refreshSessions(page);
  await expect(pane).toHaveAttribute('data-pane-state', 'attached');
  await expectClientCounts(tmux, { [live.tmuxSessionName]: 1 });
});

// ---------------------------------------------------------------------------
// 4. 50 MB output burst
// ---------------------------------------------------------------------------

test('50 MB output burst: another pane stays responsive, scrollback and memory bounded, no renderer crash', async () => {
  test.setTimeout(300_000);
  const { page, s } = await splitOfTwo('flood');
  const { app: electronApp } = app();
  let crashed = false;
  page.on('crash', () => {
    crashed = true;
  });
  const paneA = paneBySession(page, s[0]!.id);
  const paneB = paneBySession(page, s[1]!.id);

  const rss = () => electronApp.evaluate(() => process.memoryUsage().rss);
  const rss0 = await rss();
  let peak = rss0;
  let sampling = true;
  const sampler = (async () => {
    while (sampling) {
      peak = Math.max(peak, await rss().catch(() => 0));
      await new Promise((r) => setTimeout(r, 250));
    }
  })();

  // 50 MiB: 1 310 720 numbered lines of 40 bytes, then a marker.
  const t0 = Date.now();
  await typeInPane(page, paneA, `seq -f '%0${FLOOD_WIDTH}.0f' 1 ${FLOOD_LINES}; echo FLOOD_DONE_$((40+2))`);
  await page.waitForTimeout(300);
  const floodRunning = !(await tmux.capturePane(s[0]!.tmuxSessionName, 0)).includes('FLOOD_DONE_42');

  // Responsiveness of ANOTHER pane during the burst: click it, type, see the echo.
  const latencies: number[] = [];
  for (let i = 0; i < 3; i += 1) {
    const r0 = Date.now();
    await focusPane(paneB);
    await page.keyboard.type(`echo PING_${i}_$((40+2))`);
    await page.keyboard.press('Enter');
    await expect(paneRows(paneB)).toContainText(`PING_${i}_42`, { timeout: 10_000 });
    latencies.push(Date.now() - r0);
  }

  await expect(paneRows(paneA)).toContainText('FLOOD_DONE_42', { timeout: 240_000 });
  const floodMs = Date.now() - t0;
  sampling = false;
  await sampler;
  await page.waitForTimeout(1000);
  const rss1 = await rss();

  // Scrollback bounded (xterm scrollback = 10 000 lines): the recent lines
  // are in the buffer, lines older than 10 000 + screen are gone.
  // Random samples of the kept range also prove nothing was dropped under backpressure.
  const kept = [FLOOD_LINES, FLOOD_LINES - 1, FLOOD_LINES - 5_000, FLOOD_LINES - 9_500];
  for (let i = 0; i < 8; i += 1) kept.push(FLOOD_LINES - 9_500 + Math.floor(Math.random() * 9_500));
  const evicted = [FLOOD_LINES - 10_500, FLOOD_LINES - 100_000, 1];
  const found = await searchLines(page, paneA, [...kept, ...evicted]);
  const rendererHeap = await page.evaluate(
    () => (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? -1,
  );
  test.info().annotations.push({
    type: 'flood',
    description:
      `50 MiB in ${floodMs} ms (still running when pinging: ${floodRunning}); other-pane latencies ${latencies.join('/')} ms; ` +
      `main rss ${(rss0 / MB).toFixed(0)} -> peak ${(peak / MB).toFixed(0)} -> ${(rss1 / MB).toFixed(0)} MB; ` +
      `renderer heap ${(rendererHeap / MB).toFixed(0)} MB; search ${JSON.stringify(found)}`,
  });

  expect(floodRunning, 'the pings must happen DURING the burst').toBe(true);
  for (const l of latencies) expect(l, 'another pane handles a click + keypress within 5 s').toBeLessThan(5_000);
  expect(crashed, 'no renderer crash').toBe(false);
  for (const n of kept) expect(found[n], `line ${n} kept exactly once in the scrollback`).toBe('1 of 1');
  for (const n of evicted) expect(found[n], `line ${n} evicted: scrollback bounded`).toBe('No results');
  expect(peak - rss0, 'main rss growth < 500 MB').toBeLessThan(500 * MB);
  expect(rss1 - rss0).toBeLessThan(500 * MB);
  if (rendererHeap > 0) expect(rendererHeap, 'renderer JS heap < 500 MB').toBeLessThan(500 * MB);

  // Both panes still work, one client each.
  await typeInPane(page, paneA, 'echo AFTER_FLOOD_$((40+2))');
  await expect(paneRows(paneA)).toContainText('AFTER_FLOOD_42', { timeout: 15_000 });
  await expectClientCounts(tmux, { [s[0]!.tmuxSessionName]: 1, [s[1]!.tmuxSessionName]: 1 });
});
