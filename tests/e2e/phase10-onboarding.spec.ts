/**
 * Phase 10 acceptance tests: onboarding of the shareable app
 * (IMPLEMENTATION_PLAN.md §13, user decisions 2 and 4).
 *
 * 1. tmux prerequisite: with tmux missing (TERMHUB_TMUX_PATH test hook pointing
 *    to a path that does not exist yet) the onboarding screen shows the two
 *    copyable commands; projects stay manageable; sessions are refused
 *    cleanly; "Check again" while still missing says so; once a symlink to the
 *    real tmux appears at that path, "Check again" finds it WITHOUT a relaunch
 *    and a shell session works.
 * 2. Import of the development build's data (TERMHUB_IMPORT_SOURCE test hook):
 *    a real "dev" instance (own userData, 2 projects, 2 shell sessions running
 *    a ticker on the test socket) is quit; a fresh instance on the SAME socket
 *    is offered the import (skip, relaunch, confirm); the sessions re-attach
 *    to the same live panes; the source files stay byte-identical; the empty
 *    previous database is set aside.
 * 3. No offer when the database is not empty or without a source; the API
 *    refuses with IMPORT_NOT_AVAILABLE.
 * 4. A source migrated by a newer build is never offered nor imported.
 *
 * Isolation: one tmux socket per file (TmuxHelper, never `termhub`), one temp
 * userData per instance, temp project folders. The system clipboard is saved
 * and restored around the copy-button checks.
 */
import { expect, test, type Page } from '@playwright/test';
import Database from 'better-sqlite3';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ImportCandidate, ImportDevDataResult, SystemInfo, TermHubSession } from '../../packages/shared/src/ipc';
import { DB_FILE_NAME, launchApp, waitForReady, type LaunchedApp } from '../helpers/app';
import {
  createProjectViaUi,
  dbFileOf,
  expectErrorCode,
  listProjects,
  projectItem,
  quitAndWait,
  readRows,
  unwrap,
  type Project,
} from '../helpers/projects';
import {
  apiStatus,
  callApi,
  createSessionViaUi,
  ensureProject,
  listing,
  openNewSessionDialog,
  refreshSessions,
  sessionItemById,
  sessionsApi,
} from '../helpers/sessions';
import { settle, sha256 } from '../helpers/restore';
import { TmuxHelper, uniqueSocketName } from '../helpers/tmux';
import { paneBySession, paneRows, typeInPane } from '../helpers/workspace';

const tmux = new TmuxHelper(uniqueSocketName('termhub_e2e10'));
let tmpRoot: string;
const running: LaunchedApp[] = [];

const SIZE = { cols: 100, rows: 30 } as const;
const LIVE = /^(running|detached)$/;
/** Official one-liner from https://brew.sh, verbatim. */
const HOMEBREW_COMMAND =
  '/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"';
const DB_SIDE_SUFFIXES = ['', '-wal', '-shm', '-journal'] as const;

test.beforeAll(async () => {
  tmpRoot = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'termhub-e2e10-')));
  await tmux.killServer();
});

test.beforeEach(async () => {
  await tmux.killServer();
});

test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) {
    for (const [i, launched] of running.entries()) {
      await testInfo.attach(`app-logs-${i}.txt`, { body: launched.logs.join(''), contentType: 'text/plain' });
    }
    const sessions = await tmux.listSessions();
    await testInfo.attach('tmux-state.txt', {
      body: `socket=${tmux.socket}\nsessions=${sessions.join(',')}`,
      contentType: 'text/plain',
    });
  }
  for (const launched of running.splice(0)) await quitAndWait(launched).catch(() => undefined);
  await tmux.killServer();
});

test.afterAll(async () => {
  await tmux.killServer();
  if (tmpRoot) rmSync(tmpRoot, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Helpers local to this spec
// ---------------------------------------------------------------------------

function tempDir(prefix: string): string {
  return realpathSync(mkdtempSync(path.join(tmpRoot, prefix)));
}

async function launch(userDataDir: string, env: Record<string, string> = {}): Promise<LaunchedApp> {
  const launched = await launchApp(tmux.socket, { userDataDir, env });
  running.push(launched);
  return launched;
}

async function quit(launched: LaunchedApp): Promise<void> {
  const i = running.indexOf(launched);
  if (i >= 0) running.splice(i, 1);
  await quitAndWait(launched);
}

function projectDir(name: string): string {
  const dir = path.join(tmpRoot, 'projects', `${name}-${Date.now().toString(36)}`);
  mkdirSync(dir, { recursive: true });
  return realpathSync(dir);
}

async function systemInfo(page: Page): Promise<SystemInfo> {
  return unwrap(await callApi<SystemInfo>(page, 'system', 'getInfo'), 'system.getInfo');
}

async function importCandidate(page: Page): Promise<ImportCandidate> {
  return unwrap(await callApi<ImportCandidate>(page, 'system', 'getImportCandidate'), 'system.getImportCandidate');
}

/** sha256 of every SQLite file of a database that exists (missing files are recorded as absent). */
function dbFileHashes(dbFile: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const suffix of DB_SIDE_SUFFIXES) {
    const f = dbFile + suffix;
    out[path.basename(f)] = existsSync(f) ? sha256(f) : 'absent';
  }
  return out;
}

function dirListing(dir: string): string[] {
  return readdirSync(dir).sort();
}

/** Shell session running a ticker (TICK_<tag>_<n> every 0.5 s), created through the real IPC. */
async function tickerSession(page: Page, projectId: string, tag: string): Promise<TermHubSession> {
  const command = `i=0; while true; do i=$((i+1)); echo "TICK_${tag}_$i"; sleep 0.5; done`;
  const s = unwrap(
    await sessionsApi.create(page, {
      projectId,
      name: `ticker ${tag}`,
      agentType: 'shell',
      startup: { mode: 'command', command },
      ...SIZE,
    }),
    `sessions.create(ticker ${tag})`,
  );
  await refreshSessions(page);
  await expect(sessionItemById(page, s.id)).toBeVisible();
  await expect
    .poll(() => tmux.capturePane(s.tmuxSessionName), { message: `ticker ${tag} should print`, timeout: 15_000 })
    .toMatch(new RegExp(`^TICK_${tag}_\\d+`, 'm'));
  return s;
}

/** Highest ticker number currently visible in a tmux pane. */
async function lastTick(session: string, tag: string): Promise<number> {
  const text = await tmux.capturePane(session);
  const nums = [...text.matchAll(new RegExp(`^TICK_${tag}_(\\d+)`, 'gm'))].map((m) => Number(m[1]));
  return nums.length ? Math.max(...nums) : 0;
}

interface DevInstance {
  userDataDir: string;
  dbFile: string;
  projects: Project[];
  sessions: TermHubSession[];
  panePids: Record<string, number>;
}

/**
 * The "development build": its own userData, `projectCount` projects created
 * through the UI and `tickers` ticker sessions (one per project, round robin)
 * on the test socket. Quit at the end: the tmux sessions stay alive.
 */
async function makeDevInstance(projectCount: number, tickers: string[]): Promise<DevInstance> {
  const userDataDir = tempDir('ud-dev-');
  const dev = await launch(userDataDir);
  await waitForReady(dev.page);
  const projects: Project[] = [];
  for (let i = 0; i < projectCount; i += 1) {
    projects.push(await createProjectViaUi(dev.page, dev.app, projectDir(`dev-project-${i + 1}`)));
  }
  const sessions: TermHubSession[] = [];
  for (const [i, tag] of tickers.entries()) {
    const project = projects[i % projects.length] as Project;
    await ensureProject(dev, project.id);
    sessions.push(await tickerSession(dev.page, project.id, tag));
  }
  const panePids: Record<string, number> = {};
  for (const s of sessions) panePids[s.tmuxSessionName] = await tmux.panePid(s.tmuxSessionName);
  await quit(dev);
  expect((await tmux.listSessions()).sort(), 'quitting the dev instance keeps its tmux sessions').toEqual(
    sessions.map((s) => s.tmuxSessionName).sort(),
  );
  return { userDataDir, dbFile: dbFileOf(userDataDir), projects, sessions, panePids };
}

// ---------------------------------------------------------------------------
// 1. tmux prerequisite onboarding
// ---------------------------------------------------------------------------

test('tmux missing: onboarding screen with copyable commands, projects usable, sessions refused; Check again finds tmux without a relaunch', async () => {
  test.setTimeout(120_000);
  const binDir = tempDir('bin-');
  const tmuxPath = path.join(binDir, 'tmux');
  const userDataDir = tempDir('ud-notmux-');
  const launched = await launch(userDataDir, { TERMHUB_TMUX_PATH: tmuxPath });
  const { page, app } = launched;
  const mainPid = app.process().pid;
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  // The screen, with its explanation and both commands verbatim.
  const screen = page.getByTestId('tmux-missing-screen');
  await expect(screen).toBeVisible({ timeout: 15_000 });
  await expect(screen).toContainText('TermHub needs tmux');
  await expect(screen).toContainText('Only if Homebrew is not installed');
  const homebrew = HOMEBREW_COMMAND;
  await expect(screen.locator('code', { hasText: homebrew })).toHaveText(homebrew);
  await expect(screen.locator('code', { hasText: 'brew install tmux' })).toHaveText('brew install tmux');
  await expect(page.getByTestId('status-pill')).toHaveAttribute('data-status', 'error');
  expect((await systemInfo(page)).tmux.available).toBe(false);

  // The sidebar stays usable: create a project through the UI.
  const project = await createProjectViaUi(page, app, projectDir('notmux'));
  await ensureProject(launched, project.id);
  await expect(screen).toBeVisible();

  // Session creation is refused cleanly (UI dialog + API), nothing reaches tmux.
  await openNewSessionDialog(page);
  await page.getByTestId('new-session-submit').click();
  await expect(page.getByTestId('new-session-error')).toHaveAttribute('data-error-code', 'TMUX_NOT_FOUND');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('new-session-dialog')).toBeHidden();
  expectErrorCode(
    await sessionsApi.create(page, { projectId: project.id, agentType: 'shell', startup: { mode: 'shell' }, ...SIZE }),
    'TMUX_NOT_FOUND',
    'sessions.create without tmux',
  );
  expect((await listing(page)).sessions).toEqual([]);
  expect(await tmux.listSessions()).toEqual([]);

  // Check again while still missing.
  await page.getByTestId('tmux-recheck-btn').click();
  const result = screen.getByTestId('tmux-recheck-result');
  await expect(result).toHaveAttribute('data-available', 'false');
  await expect(result).not.toHaveAttribute('data-error-code', /.*/);
  await expect(result).toContainText('tmux is still not available');
  await expect(screen).toBeVisible();

  // "brew install tmux" happens: the executable appears at the same path.
  const realTmux = realpathSync(tmux.bin);
  symlinkSync(realTmux, tmuxPath);
  await page.getByTestId('tmux-recheck-btn').click();
  await expect(screen).toBeHidden({ timeout: 15_000 });
  const notice = page.getByTestId('tmux-recheck-result');
  await expect(notice).toHaveAttribute('data-available', 'true');
  await expect(notice).toContainText(/tmux \d+\.\d+.* found/);
  await waitForReady(page);
  expect((await systemInfo(page)).tmux.available).toBe(true);
  expect(app.process().pid, 'no relaunch').toBe(mainPid);
  expect(app.process().exitCode).toBeNull();
  await page.getByTestId('tmux-recheck-result-dismiss').click();
  await expect(page.getByTestId('tmux-recheck-result')).toHaveCount(0);

  // The project created meanwhile is still there; a shell session works.
  await expect(projectItem(page, project.id)).toBeVisible();
  const created = await createSessionViaUi(launched, tmux, { project: project.id, name: 'after recheck' });
  const pane = paneBySession(page, created.id);
  await expect(pane).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
  await expect
    .poll(async () => (await tmux.capturePane(created.tmuxName)).trim().length, { timeout: 15_000 })
    .toBeGreaterThan(0);
  await settle(500);
  await typeInPane(page, pane, 'echo RECHECK_$((40+2))');
  await expect.poll(() => tmux.capturePane(created.tmuxName), { timeout: 10_000 }).toContain('RECHECK_42');
  await expect(paneRows(pane)).toContainText('RECHECK_42');
  expect(pageErrors).toEqual([]);
  expect(launched.logs.join('')).not.toContain(binDir);
});

test('tmux missing: the copy buttons put the exact commands on the system clipboard', async () => {
  const userDataDir = tempDir('ud-notmux-copy-');
  const { page, app } = await launch(userDataDir, { TERMHUB_TMUX_PATH: path.join(tempDir('bin-copy-'), 'tmux') });
  const screen = page.getByTestId('tmux-missing-screen');
  await expect(screen).toBeVisible({ timeout: 15_000 });
  const homebrew = HOMEBREW_COMMAND;
  // Copy buttons put the exact text on the system clipboard (read in Main).
  const savedClipboard = await app.evaluate(({ clipboard }) => clipboard.readText());
  try {
    for (const [testId, expected] of [
      ['homebrew-install-copy-btn', homebrew],
      ['tmux-install-copy-btn', 'brew install tmux'],
    ] as const) {
      await app.evaluate(({ clipboard }) => clipboard.writeText('termhub-e2e-clipboard-sentinel'));
      await page.getByTestId(testId).click();
      await expect(page.getByTestId(testId)).toHaveAttribute('data-copied', 'true');
      await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe(expected);
    }
  } finally {
    await app.evaluate(({ clipboard }, text) => clipboard.writeText(text), savedClipboard);
  }
  await expect(screen.getByText('Copy failed')).toHaveCount(0);
});

// ---------------------------------------------------------------------------
// 2. Import of the development build's data
// ---------------------------------------------------------------------------

test('import from the development build: offered with counts, skip is per launch, confirm copies, sessions re-attach live, source untouched, previous database set aside', async () => {
  test.setTimeout(240_000);
  const dev = await makeDevInstance(2, ['DEVA', 'DEVB']);
  const sourceDir = dev.userDataDir;
  const sourceListing = dirListing(sourceDir).filter((f) => f.startsWith(DB_FILE_NAME));
  const sourceHashes = dbFileHashes(dev.dbFile);
  const env = { TERMHUB_IMPORT_SOURCE: dev.dbFile };

  // Fresh installed-like instance on the SAME socket.
  const userDataB = tempDir('ud-installed-');
  let b = await launch(userDataB, env);
  await waitForReady(b.page);
  let dialog = b.page.getByTestId('import-dev-data-dialog');
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  await expect(dialog).toContainText('Import your projects and sessions from the development version?');
  await expect(dialog).toContainText('2 projects and 2 sessions');
  expect(await importCandidate(b.page)).toEqual({ available: true, projects: 2, sessions: 2 });
  // The dev sessions are not this instance's: nothing was imported yet.
  expect(await listProjects(b.page)).toEqual([]);

  // Skip: gone for this launch.
  await b.page.getByTestId('import-dev-data-skip').click();
  await expect(dialog).toHaveCount(0);
  await settle(1000);
  await expect(dialog).toHaveCount(0);
  expect(await listProjects(b.page)).toEqual([]);
  expect(dbFileHashes(dev.dbFile), 'computing the candidate leaves the source untouched').toEqual(sourceHashes);

  // Relaunch: offered again; confirm.
  await quit(b);
  expect(readdirSync(userDataB).filter((f) => f.includes('pre-import')), 'skip changed nothing').toEqual([]);
  b = await launch(userDataB, env);
  await waitForReady(b.page);
  const page = b.page;
  dialog = page.getByTestId('import-dev-data-dialog');
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  await expect(dialog).toContainText('2 projects and 2 sessions');
  await page.getByTestId('import-dev-data-confirm').click();
  const result = page.getByTestId('import-dev-data-result');
  await expect(result).toBeVisible({ timeout: 20_000 });
  await expect(result).toHaveAttribute('data-projects', '2');
  await expect(result).toHaveAttribute('data-sessions', '2');
  await expect(result).toContainText('Imported 2 projects and 2 sessions');
  await page.getByTestId('import-dev-data-close').click();
  await expect(dialog).toHaveCount(0);

  // Projects listed with the same identities.
  const projects = await listProjects(page);
  expect(projects.map((p) => p.id).sort()).toEqual(dev.projects.map((p) => p.id).sort());
  for (const p of dev.projects) await expect(projectItem(page, p.id)).toBeVisible();

  // Sessions: live, same tmux sessions, same pane processes, ticker still running, re-attached.
  for (const s of dev.sessions) {
    await expect.poll(() => apiStatus(page, s.id), { timeout: 15_000 }).toMatch(LIVE);
  }
  expect((await tmux.listSessions()).sort()).toEqual(dev.sessions.map((s) => s.tmuxSessionName).sort());
  for (const [i, s] of dev.sessions.entries()) {
    const tag = i === 0 ? 'DEVA' : 'DEVB';
    expect(await tmux.panePid(s.tmuxSessionName), `${s.tmuxSessionName}: same pane process`).toBe(
      dev.panePids[s.tmuxSessionName],
    );
    const project = dev.projects.find((p) => p.id === s.projectId) as Project;
    await ensureProject(b, project.id);
    await sessionItemById(page, s.id).click();
    const pane = paneBySession(page, s.id);
    await expect(pane).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
    await expect.poll(() => tmux.clientCount(s.tmuxSessionName), { timeout: 15_000 }).toBe(1);
    const before = await lastTick(s.tmuxSessionName, tag);
    await expect
      .poll(() => lastTick(s.tmuxSessionName, tag), { message: `ticker ${tag} still running`, timeout: 10_000 })
      .toBeGreaterThan(before);
    await expect(paneRows(pane)).toContainText(new RegExp(`TICK_${tag}_\\d+`), { timeout: 10_000 });
  }

  // Source byte-identical (and no file appeared/disappeared next to it).
  expect(dbFileHashes(dev.dbFile)).toEqual(sourceHashes);
  expect(dirListing(sourceDir).filter((f) => f.startsWith(DB_FILE_NAME))).toEqual(sourceListing);

  // B's previous (empty) database set aside, no temporary leftovers, imported file is private.
  const filesB = readdirSync(userDataB);
  const setAside = filesB.filter((f) => f.startsWith(`${DB_FILE_NAME}.pre-import-`));
  expect(setAside.length, `set-aside database in ${filesB.join(',')}`).toBeGreaterThanOrEqual(1);
  expect(filesB.filter((f) => f.includes('.import-') || f.startsWith('.termhub-snapshot-'))).toEqual([]);
  await quit(b);
  const asideMain = setAside.find((f) => !/-(wal|shm|journal)$/.test(f));
  expect(asideMain).toBeTruthy();
  const asideRows = readRows<{ n: number }>(
    userDataB,
    `SELECT (SELECT COUNT(*) FROM projects) + (SELECT COUNT(*) FROM sessions) AS n`,
  );
  expect(asideRows[0]?.n, 'imported database holds the data').toBeGreaterThan(0);
  const aside = new Database(path.join(userDataB, asideMain as string), { readonly: true, fileMustExist: true });
  try {
    const n = aside.prepare('SELECT (SELECT COUNT(*) FROM projects) + (SELECT COUNT(*) FROM sessions) AS n').get() as {
      n: number;
    };
    expect(n.n, 'the set-aside database is the previous (empty) one').toBe(0);
  } finally {
    aside.close();
  }
  // Still nothing changed in the source after B closed.
  expect(dbFileHashes(dev.dbFile)).toEqual(sourceHashes);
  // The dev sessions are still alive after B quit.
  expect((await tmux.listSessions()).sort()).toEqual(dev.sessions.map((s) => s.tmuxSessionName).sort());
});

// ---------------------------------------------------------------------------
// 3. No offer: database not empty, no source
// ---------------------------------------------------------------------------

test('no import offer when this database already has a project or without a source; the API refuses with IMPORT_NOT_AVAILABLE', async () => {
  test.setTimeout(150_000);
  const dev = await makeDevInstance(1, []);
  const sourceHashes = dbFileHashes(dev.dbFile);
  const env = { TERMHUB_IMPORT_SOURCE: dev.dbFile };

  // (a) This database already has a project (created before the hook is set).
  const userDataB = tempDir('ud-nonempty-');
  let b = await launch(userDataB);
  await waitForReady(b.page);
  const own = await createProjectViaUi(b.page, b.app, projectDir('own'));
  await quit(b);
  b = await launch(userDataB, env);
  await waitForReady(b.page);
  await expect(projectItem(b.page, own.id)).toBeVisible();
  await settle(2000);
  await expect(b.page.getByTestId('import-dev-data-dialog')).toHaveCount(0);
  expect(await importCandidate(b.page)).toEqual({ available: false });
  const refused = await callApi<ImportDevDataResult>(b.page, 'system', 'importDevData', { confirm: true });
  expectErrorCode(refused, 'IMPORT_NOT_AVAILABLE', 'importDevData into a non-empty database');
  if (!refused.ok) expect(refused.error.message).toMatch(/already has projects or sessions/);
  expect((await listProjects(b.page)).map((p) => p.id)).toEqual([own.id]);
  await quit(b);
  expect(readdirSync(userDataB).filter((f) => f.includes('pre-import'))).toEqual([]);

  // (b) Empty database, no hook: no source at all.
  const userDataC = tempDir('ud-nohook-');
  const c = await launch(userDataC);
  await waitForReady(c.page);
  await settle(2000);
  await expect(c.page.getByTestId('import-dev-data-dialog')).toHaveCount(0);
  expect(await importCandidate(c.page)).toEqual({ available: false });
  const noSource = await callApi<ImportDevDataResult>(c.page, 'system', 'importDevData', { confirm: true });
  expectErrorCode(noSource, 'IMPORT_NOT_AVAILABLE', 'importDevData without a source');
  // Invalid payloads are rejected by validation before anything else.
  expectErrorCode(await callApi(c.page, 'system', 'importDevData', {}), 'VALIDATION_ERROR', 'importDevData({})');
  expectErrorCode(
    await callApi(c.page, 'system', 'importDevData', { confirm: true, source: dev.dbFile }),
    'VALIDATION_ERROR',
    'importDevData with an extra source key',
  );
  expect(await listProjects(c.page)).toEqual([]);
  await quit(c);
  expect(readdirSync(userDataC).filter((f) => f.includes('pre-import'))).toEqual([]);
  expect(dbFileHashes(dev.dbFile)).toEqual(sourceHashes);
});

// ---------------------------------------------------------------------------
// 4. Source migrated by a newer build
// ---------------------------------------------------------------------------

test('a source migrated by a newer TermHub is neither offered nor imported; nothing changes', async () => {
  test.setTimeout(150_000);
  const dev = await makeDevInstance(1, []);
  // A copy of the dev database carrying an extra, unknown (future) migration.
  const newerDir = tempDir('newer-source-');
  const newer = path.join(newerDir, DB_FILE_NAME);
  for (const suffix of DB_SIDE_SUFFIXES) {
    if (existsSync(dev.dbFile + suffix)) copyFileSync(dev.dbFile + suffix, newer + suffix);
  }
  const db = new Database(newer, { fileMustExist: true });
  try {
    const last = db.prepare('SELECT MAX(created_at) AS m FROM __drizzle_migrations').get() as { m: number };
    db.prepare('INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)').run(
      'e2e-future-migration',
      Number(last.m) + 86_400_000,
    );
  } finally {
    db.close();
  }
  const newerHashes = dbFileHashes(newer);
  const newerListing = dirListing(newerDir);

  const userDataB = tempDir('ud-newer-');
  const b = await launch(userDataB, { TERMHUB_IMPORT_SOURCE: newer });
  await waitForReady(b.page);
  await settle(2000);
  await expect(b.page.getByTestId('import-dev-data-dialog')).toHaveCount(0);
  expect(await importCandidate(b.page)).toEqual({ available: false });
  const refused = await callApi<ImportDevDataResult>(b.page, 'system', 'importDevData', { confirm: true });
  expectErrorCode(refused, 'IMPORT_NOT_AVAILABLE', 'importDevData from a newer source');
  if (!refused.ok) expect(refused.error.message).toMatch(/newer version of TermHub.*Nothing was changed/);
  expect(await listProjects(b.page)).toEqual([]);
  const filesB = readdirSync(userDataB);
  expect(filesB.filter((f) => f.includes('pre-import') || f.includes('.import-') || f.startsWith('.termhub-snapshot-'))).toEqual([]);
  await quit(b);
  expect(dbFileHashes(newer)).toEqual(newerHashes);
  expect(dirListing(newerDir)).toEqual(newerListing);
  expect(b.logs.join('')).not.toContain(newerDir);
});

// ---------------------------------------------------------------------------
// Windows (W1): the WSL guide and the guided installation, simulated with the
// TERMHUB_WSL_SETUP_FAKE hook. On macOS wsl.exe / powershell.exe do not exist,
// so confirming the installation can only fail cleanly: nothing is changed.
// ---------------------------------------------------------------------------

test('Windows guide: WSL missing shows the commands and an explicit, confirmed "Install for me"', async () => {
  const userDataDir = tempDir('ud-wslguide-');
  const { page } = await launch(userDataDir, { TERMHUB_WSL_SETUP_FAKE: 'wsl-missing' });

  const screen = page.getByTestId('tmux-missing-screen');
  await expect(screen).toBeVisible({ timeout: 15_000 });
  await expect(screen).toContainText('TermHub needs WSL and tmux');
  await expect(screen).toContainText('WSL is not installed');
  await expect(screen.locator('code', { hasText: 'wsl --install -d Ubuntu' })).toBeVisible();
  // The macOS steps are not shown.
  await expect(screen).not.toContainText('Homebrew');

  // Nothing starts before the confirmation.
  await page.getByTestId('wsl-install-btn').click();
  const confirm = page.getByTestId('wsl-install-confirm');
  await expect(confirm).toContainText('Nothing starts until you confirm');
  await expect(confirm).toContainText('administrator approval');
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toBeHidden();
  await expect(page.getByTestId('wsl-install-progress')).toBeHidden();

  // Confirming runs it; here (no Windows) it fails cleanly and says so.
  await page.getByTestId('wsl-install-btn').click();
  await page.getByTestId('wsl-install-confirm-btn').click();
  const result = page.getByTestId('wsl-install-result');
  await expect(result).toHaveAttribute('data-phase', /failed|needs-restart/, { timeout: 30_000 });
  await expect(page.getByTestId('wsl-install-btn')).toBeVisible();
});

test('Windows guide: tmux missing in Ubuntu offers the apt commands; an unstartable distribution offers no installer', async () => {
  const missing = await launch(tempDir('ud-wsltmux-'), { TERMHUB_WSL_SETUP_FAKE: 'tmux-missing' });
  const screen = missing.page.getByTestId('tmux-missing-screen');
  await expect(screen).toContainText('tmux is missing in the WSL distribution', { timeout: 15_000 });
  await expect(screen.locator('code', { hasText: 'apt-get install -y tmux' })).toBeVisible();
  await expect(missing.page.getByTestId('wsl-install-btn')).toBeVisible();
  await quit(missing);

  const unavailable = await launch(tempDir('ud-wslunavail-'), { TERMHUB_WSL_SETUP_FAKE: 'distro-unavailable' });
  await expect(unavailable.page.getByTestId('tmux-missing-screen')).toContainText('could not be started', { timeout: 15_000 });
  await expect(unavailable.page.getByTestId('wsl-install-btn')).toHaveCount(0);
});
