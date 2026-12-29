/**
 * Phase 1 acceptance tests (IMPLEMENTATION_PLAN.md §4): the app starts,
 * navigation works, the database is initialized, migrations work (and are
 * idempotent), the base design is coherent, the renderer has no Node access.
 *
 * Real, non-simulated: the built Electron app, real SQLite file on disk, real
 * tmux control-mode client and a real tmux server on a unique test socket. Every test gets its
 * own Electron user-data dir (hence its own `termhub.db`), so database state
 * never leaks between tests or into the Phase 0 spec.
 */
import { expect, test, type Page } from '@playwright/test';
import Database from 'better-sqlite3';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DB_FILE_NAME,
  closeApp,
  launchApp,
  runInTerminal,
  terminalRows,
  waitForReady,
  waitForShell,
  type LaunchedApp,
} from '../helpers/app';
import { expectErrorCode } from '../helpers/projects';
import { createSessionViaUi as createTermHubSessionViaUi, listing, sessionsApi, unlinkedItem } from '../helpers/sessions';
import { TmuxHelper, uniqueSocketName } from '../helpers/tmux';

// Browser globals used inside page.evaluate callbacks (tests compile without the DOM lib).
declare const document: { body: unknown };
declare function getComputedStyle(el: unknown): { backgroundColor: string; fontFamily: string };

const tmux = new TmuxHelper(uniqueSocketName('termhub_e2e_p1'));
let tmpRoot: string;
let current: LaunchedApp | undefined;

/** The 7 Phase 1 tables (IMPLEMENTATION_PLAN.md §4 "Base de données"). */
const EXPECTED_TABLES = [
  'agent_sessions',
  'preferences',
  'projects',
  'session_events',
  'sessions',
  'terminal_views',
  'workspace_state',
];
const MIGRATIONS_TABLE = '__drizzle_migrations';

test.beforeAll(async () => {
  tmpRoot = mkdtempSync(path.join(os.tmpdir(), 'termhub-e2e-p1-'));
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
  await tmux.killServer();
  if (tmpRoot) rmSync(tmpRoot, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Helpers local to this spec
// ---------------------------------------------------------------------------

/**
 * Fresh user-data dir for one test. Resolved through realpath (macOS tmp is a
 * /var -> /private/var symlink) so path comparisons with what Electron reports
 * are exact.
 */
function newUserDataDir(label: string): string {
  return realpathSync(mkdtempSync(path.join(tmpRoot, `${label}-`)));
}

/** Phase 4: sessions belong to a project, created through the new-session dialog. Returns the tmux name. */
async function createSessionViaUi(_page: Page, _tmux: TmuxHelper): Promise<string> {
  if (!current) throw new Error('app not launched');
  return (await createTermHubSessionViaUi(current, tmux)).tmuxName;
}

function dbPathOf(userDataDir: string): string {
  return path.join(userDataDir, DB_FILE_NAME);
}

/** Full quit, and wait until the main process is really gone (WAL closed). */
async function quitApp(): Promise<void> {
  if (!current) return;
  const proc = current.app.process();
  await closeApp(current);
  current = undefined;
  await expect
    .poll(() => proc.exitCode !== null || proc.signalCode !== null, { message: 'main process should exit' })
    .toBe(true);
}

interface DbStatusProbe {
  status: string;
  path?: string;
  message?: string;
  appliedMigrations?: number;
  latestMigration?: string | null;
  sqliteVersion?: string;
}

interface SystemInfoProbe {
  appVersion: string;
  database: DbStatusProbe;
}

async function getSystemInfo(page: Page): Promise<SystemInfoProbe> {
  const res = (await page.evaluate(() =>
    (globalThis as unknown as { termhub: { system: { getInfo(): Promise<unknown> } } }).termhub.system.getInfo(),
  )) as { ok: boolean; data?: SystemInfoProbe; error?: unknown };
  expect(res.ok, `system.getInfo failed: ${JSON.stringify(res.error)}`).toBe(true);
  return res.data as SystemInfoProbe;
}

async function openSettings(page: Page): Promise<void> {
  await page.getByTestId('nav-settings').click();
  await expect(page.getByTestId('view-settings')).toBeVisible();
  await expect(page.getByTestId('view-workspace')).toBeHidden();
}

async function openWorkspace(page: Page): Promise<void> {
  await page.getByTestId('nav-workspace').click();
  await expect(page.getByTestId('view-workspace')).toBeVisible();
  await expect(page.getByTestId('view-settings')).toBeHidden();
}

async function computedStyle(page: Page, testId: string, prop: 'backgroundColor' | 'fontFamily'): Promise<string> {
  return page.getByTestId(testId).evaluate((el, p) => getComputedStyle(el)[p], prop);
}

function sha256(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function fileMode(file: string): number {
  return statSync(file).mode & 0o777;
}

interface DbSnapshot {
  tables: string[];
  migrationRows: number;
}

/** Read the schema of a database file from the test process, read-only. */
function inspectDb(file: string): DbSnapshot {
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try {
    const tables = (
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]
    ).map((r) => r.name);
    const migrationRows = tables.includes(MIGRATIONS_TABLE)
      ? (db.prepare(`SELECT COUNT(*) AS n FROM "${MIGRATIONS_TABLE}"`).get() as { n: number }).n
      : 0;
    return { tables, migrationRows };
  } finally {
    db.close();
  }
}

interface ColumnInfo {
  name: string;
  type: string;
  notnull: number;
  dflt_value: unknown;
  pk: number;
}

/**
 * Insert one preferences row directly into the file (app closed), without
 * hard-coding the exact schema: `key`/`value` columns are used when present,
 * any other NOT NULL column without default gets a type-appropriate value.
 * Text values are JSON strings so a `json_valid` CHECK would also pass.
 * Returns the stored row for later comparison.
 */
function insertPreference(file: string, marker: string): Record<string, unknown> {
  const db = new Database(file, { fileMustExist: true });
  try {
    const cols = db.prepare("PRAGMA table_info('preferences')").all() as ColumnInfo[];
    expect(cols.length, 'preferences table should have columns').toBeGreaterThan(0);
    const values: Record<string, unknown> = {};
    for (const c of cols) {
      const type = c.type.toUpperCase();
      const isInt = type.includes('INT');
      if (c.name === 'key') values[c.name] = marker;
      else if (c.name === 'value') values[c.name] = JSON.stringify({ e2e: marker });
      else if (c.notnull && c.dflt_value === null && !(c.pk && isInt)) {
        values[c.name] = isInt || type.includes('REAL') || type.includes('NUM') ? Date.now() : JSON.stringify(marker);
      }
    }
    const names = Object.keys(values);
    const sql = `INSERT INTO preferences (${names.map((n) => `"${n}"`).join(', ')}) VALUES (${names
      .map(() => '?')
      .join(', ')})`;
    const info = db.prepare(sql).run(...names.map((n) => values[n]));
    return db.prepare('SELECT * FROM preferences WHERE rowid = ?').get(info.lastInsertRowid) as Record<
      string,
      unknown
    >;
  } finally {
    db.close();
  }
}

function readPreference(file: string, row: Record<string, unknown>): Record<string, unknown> | undefined {
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try {
    const keyCol = 'key' in row ? 'key' : Object.keys(row)[0]!;
    return db.prepare(`SELECT * FROM preferences WHERE "${keyCol}" = ?`).get(row[keyCol]) as
      | Record<string, unknown>
      | undefined;
  } finally {
    db.close();
  }
}

/** Database is reported ready (UI + IPC) and the UI shows path and migration count. */
async function expectDbReady(page: Page, expectedDbPath: string): Promise<DbStatusProbe> {
  await expect(page.getByTestId('status-db')).toHaveAttribute('data-status', 'ready', { timeout: 15_000 });
  const info = await getSystemInfo(page);
  expect(info.database.status).toBe('ready');
  expect(realpathSync(info.database.path as string)).toBe(expectedDbPath);
  expect(info.database.appliedMigrations).toBeGreaterThanOrEqual(1);

  await openSettings(page);
  await page.getByTestId('settings-nav-diagnostics').click();
  await expect(page.getByTestId('settings-db-path')).toContainText(expectedDbPath);
  const migrationsText = (await page.getByTestId('settings-db-migrations').textContent()) ?? '';
  const numbers = (migrationsText.match(/\d+/g) ?? []).map(Number);
  expect(numbers, `settings-db-migrations="${migrationsText}"`).toContain(info.database.appliedMigrations);
  await openWorkspace(page);
  return info.database;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test('app starts with sidebar, status bar and workspace; base design is coherent', async () => {
  current = await launchApp(tmux.socket, { userDataDir: newUserDataDir('start') });
  const { page } = current;
  await waitForReady(page);

  await expect(page.getByTestId('sidebar')).toBeVisible();
  await expect(page.getByTestId('status-bar')).toBeVisible();
  await expect(page.getByTestId('view-workspace')).toBeVisible();
  await expect(page.getByTestId('view-settings')).toBeHidden();
  await expect(page.getByTestId('nav-workspace')).toBeVisible();
  await expect(page.getByTestId('nav-settings')).toBeVisible();
  await expect(page.getByTestId('status-sessions-count')).toBeVisible();
  await expect(page.getByTestId('error-banner')).toHaveCount(0);

  // Design tokens: background #171719, sidebar #202024, Inter UI font.
  const bodyBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(bodyBg).toBe('rgb(23, 23, 25)');
  expect(await computedStyle(page, 'sidebar', 'backgroundColor')).toBe('rgb(32, 32, 36)');
  const uiFont = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
  expect(uiFont).toMatch(/Inter/);
  expect(await computedStyle(page, 'sidebar', 'fontFamily')).toMatch(/Inter/);

  // Terminal font: JetBrains Mono once a session is attached.
  const session = await createSessionViaUi(page, tmux);
  await waitForShell(tmux, session);
  await expect(terminalRows(page)).toBeVisible();
  const termFont = await terminalRows(page).evaluate((el) => getComputedStyle(el).fontFamily);
  expect(termFont).toMatch(/JetBrains Mono/);

  // The status bar session counter reflects the tmux sessions on the socket.
  const count = (await tmux.listSessions()).length;
  // (Number and label are separate elements: textContent is e.g. "1session".)
  await expect(page.getByTestId('status-sessions-count')).toContainText(new RegExp(`(^|\\D)${count}(\\D|$)`));
});

test('navigation: sidebar and Cmd+, switch views; terminal client survives', async () => {
  current = await launchApp(tmux.socket, { userDataDir: newUserDataDir('nav') });
  const { page } = current;
  await waitForReady(page);

  // Plain navigation via the sidebar.
  await openSettings(page);
  await openWorkspace(page);

  // Attach a terminal and remember its client.
  const session = await createSessionViaUi(page, tmux);
  await waitForShell(tmux, session);
  const container = page.getByTestId('terminal-container');
  await expect(container).toHaveAttribute('data-client-id', /^[0-9a-f-]{36}$/);
  const clientId = (await container.getAttribute('data-client-id')) as string;

  // Type half a command, then Cmd+, while the terminal has focus.
  await page.getByTestId('terminal-container').click();
  await page.keyboard.type('echo START', { delay: 5 });
  await expect.poll(async () => tmux.capturePane(session)).toContain('echo START');
  await page.keyboard.press('Meta+Comma');
  await expect(page.getByTestId('view-settings')).toBeVisible();
  await expect(page.getByTestId('view-workspace')).toBeHidden();

  // Away from the workspace the client stays attached (not detached/unmounted).
  await new Promise((r) => setTimeout(r, 500));
  expect(await tmux.clientCount(session)).toBe(1);
  // No ',' (nor anything else) reached the pane.
  const pane = await tmux.capturePane(session);
  expect(pane).not.toContain('START,');

  // Back to the workspace: same client, still interactive.
  await openWorkspace(page);
  await expect(container).toHaveAttribute('data-client-id', clientId);
  expect(await tmux.clientCount(session)).toBe(1);
  await page.getByTestId('terminal-container').click();
  await page.keyboard.type('END', { delay: 5 });
  await page.keyboard.press('Enter');
  // If ',' had been sent the shell would print START,END.
  await expect.poll(async () => tmux.capturePane(session)).toMatch(/^STARTEND\s*$/m);
  await expect(terminalRows(page)).toContainText('STARTEND');
  expect(await tmux.capturePane(session)).not.toContain('START,END');

  // Same round trip once more with the sidebar, then a fresh command.
  await openSettings(page);
  await openWorkspace(page);
  await expect(container).toHaveAttribute('data-client-id', clientId);
  await runInTerminal(page, 'echo NAV_$((40+2))');
  await expect(terminalRows(page)).toContainText('NAV_42');
  await expect.poll(async () => tmux.capturePane(session)).toContain('NAV_42');
  await expect(page.getByTestId('error-banner')).toHaveCount(0);
});

test('database is initialized: ready, shown in settings, schema on disk, mode 0600', async () => {
  const userDataDir = newUserDataDir('db');
  const dbFile = dbPathOf(userDataDir);
  expect(existsSync(dbFile)).toBe(false);

  current = await launchApp(tmux.socket, { userDataDir });
  const { page } = current;
  await waitForReady(page);
  const db = await expectDbReady(page, dbFile);
  expect(db.latestMigration).toMatch(/\S/);
  expect(db.sqliteVersion).toMatch(/^3\.\d+/);

  // Settings also expose the app version reported by Main.
  const info = await getSystemInfo(page);
  expect(info.appVersion).toMatch(/\S/);
  await openSettings(page);
  await page.getByTestId('settings-nav-diagnostics').click();
  await expect(page.getByTestId('settings-app-version')).toContainText(info.appVersion);
  await openWorkspace(page);

  // The file and its live WAL/SHM side files are private to the user.
  expect(existsSync(dbFile)).toBe(true);
  expect(fileMode(dbFile).toString(8)).toBe('600');
  for (const side of [`${dbFile}-wal`, `${dbFile}-shm`, `${dbFile}-journal`]) {
    if (existsSync(side)) expect(fileMode(side).toString(8), side).toBe('600');
  }

  await quitApp();

  // Inspect the file from the test process once the app has released it.
  const snap = inspectDb(dbFile);
  for (const t of EXPECTED_TABLES) expect(snap.tables, `table ${t}`).toContain(t);
  expect(snap.tables).toContain(MIGRATIONS_TABLE);
  expect(snap.migrationRows).toBeGreaterThanOrEqual(1);
  expect(snap.migrationRows).toBe(db.appliedMigrations);
  expect(fileMode(dbFile).toString(8)).toBe('600');
});

test('migrations are idempotent: relaunch keeps schema, count and existing data', async () => {
  const userDataDir = newUserDataDir('migr');
  const dbFile = dbPathOf(userDataDir);

  current = await launchApp(tmux.socket, { userDataDir });
  await waitForReady(current.page);
  const first = await expectDbReady(current.page, dbFile);
  await quitApp();
  const snap1 = inspectDb(dbFile);

  // Data written between runs (app closed) must survive the next startup.
  const marker = `e2e_pref_${Date.now().toString(36)}`;
  const inserted = insertPreference(dbFile, marker);

  current = await launchApp(tmux.socket, { userDataDir });
  await waitForReady(current.page);
  const second = await expectDbReady(current.page, dbFile);
  expect(second.appliedMigrations).toBe(first.appliedMigrations);
  expect(second.latestMigration).toBe(first.latestMigration);
  await quitApp();

  const snap2 = inspectDb(dbFile);
  expect(snap2.tables).toEqual(snap1.tables);
  expect(snap2.migrationRows).toBe(snap1.migrationRows);
  expect(readPreference(dbFile, inserted)).toEqual(inserted);
  expect(fileMode(dbFile).toString(8)).toBe('600');
});

test('corrupted database: app still starts, reports the error, terminal works, file untouched', async () => {
  const userDataDir = newUserDataDir('corrupt');
  const dbFile = dbPathOf(userDataDir);
  // Not a SQLite header, deterministic prefix + random tail.
  const garbage = Buffer.concat([Buffer.from('THIS IS NOT A SQLITE DATABASE\n'.repeat(64)), randomBytes(8192)]);
  writeFileSync(dbFile, garbage, { mode: 0o600 });
  const hashBefore = sha256(dbFile);

  current = await launchApp(tmux.socket, { userDataDir });
  const { page } = current;
  await waitForReady(page);
  await expect(page.getByTestId('sidebar')).toBeVisible();
  await expect(page.getByTestId('status-db')).toHaveAttribute('data-status', 'error', { timeout: 15_000 });

  const info = await getSystemInfo(page);
  expect(info.database.status).toBe('error');
  expect(realpathSync(info.database.path as string)).toBe(dbFile);
  expect(info.database.message).toMatch(/\S/);
  // User-safe message: no stack trace.
  expect(info.database.message).not.toMatch(/\n\s+at /);

  // The terminal is independent of the database. Phase 4: creating a TermHub
  // session needs the database (refused), but a managed tmux session without
  // a record is listed as unlinked and can still be attached and used.
  await expect(page.getByTestId('new-session-btn')).toBeDisabled();
  const refused = await sessionsApi.create(page, {
    projectId: '00000000-0000-4000-8000-000000000000',
    agentType: 'shell',
    startup: { mode: 'shell' },
    cols: 80,
    rows: 24,
  });
  expectErrorCode(refused, 'DATABASE_UNAVAILABLE', 'sessions.create without database');
  const session = `termhub_corrupt_${Date.now().toString(36)}`;
  const made = await tmux.run(['new-session', '-d', '-s', session, '-x', '120', '-y', '30']);
  expect(made.code, made.stderr).toBe(0);
  await expect
    .poll(async () => {
      const l = await listing(page);
      return { db: l.databaseAvailable, sessions: l.sessions.length, unlinked: l.unlinked.some((u) => u.name === session) };
    })
    .toEqual({ db: false, sessions: 0, unlinked: true });
  if ((await unlinkedItem(page, session).count()) === 0) {
    await page.reload();
    await waitForReady(page);
  }
  await unlinkedItem(page, session).click();
  await expect.poll(() => tmux.clientCount(session), { message: 'unlinked session attached' }).toBe(1);
  await waitForShell(tmux, session);
  await runInTerminal(page, 'echo CORRUPT_OK_$((40+2))');
  await expect(terminalRows(page)).toContainText('CORRUPT_OK_42');
  await expect.poll(async () => tmux.capturePane(session)).toContain('CORRUPT_OK_42');

  await quitApp();

  // Never deleted, renamed or overwritten.
  expect(existsSync(dbFile)).toBe(true);
  expect(statSync(dbFile).size).toBe(garbage.length);
  expect(sha256(dbFile)).toBe(hashBefore);
});

test('renderer isolation still holds with the Phase 1 UI', async () => {
  current = await launchApp(tmux.socket, { userDataDir: newUserDataDir('iso') });
  const { page } = current;
  await waitForReady(page);
  // Probe on both views: the settings page must not reintroduce Node access.
  for (const view of ['workspace', 'settings'] as const) {
    if (view === 'settings') await openSettings(page);
    const probe = await page.evaluate(() => {
      const g = globalThis as Record<string, unknown>;
      const proc = g.process as { versions?: { node?: string } } | undefined;
      const api = g.termhub as Record<string, unknown> | undefined;
      return {
        requireType: typeof g.require,
        processType: typeof g.process,
        nodeVersion: proc?.versions?.node ?? null,
        bufferType: typeof g.Buffer,
        apiKeys: api ? Object.keys(api).sort() : null,
        systemKeys: api ? Object.keys(api.system as object).sort() : null,
      };
    });
    expect(probe.requireType, view).toBe('undefined');
    expect(probe.processType, view).toBe('undefined');
    expect(probe.nodeVersion, view).toBeNull();
    expect(probe.bufferType, view).toBe('undefined');
    // Phase 2 added the `projects` and `workspace` namespaces, Phase 4 `sessions`, Phase 5 `agents`,
    // Phase 6 `edit` (paste through Main) and `menu` (native menu commands), Phase 7 `git`.
    expect(probe.apiKeys, view).toEqual(['agents', 'appearance', 'changes', 'commands', 'edit', 'general', 'git', 'inspector', 'language', 'menu', 'projects', 'records', 'sessions', 'shellHistory', 'skills', 'system', 'terminal', 'terminalArt', 'uiAppearance', 'updates', 'workspace', 'workspacePreferences']);
    // Phase 8 added system.recoverDatabase.
    expect(probe.systemKeys, view).toEqual(['getImportCandidate', 'getInfo', 'getWslDistros', 'getWslInstall', 'importDevData', 'installWsl', 'onWslInstallChanged', 'recheckTmux', 'recoverDatabase', 'setWslDistro']);
  }
});
