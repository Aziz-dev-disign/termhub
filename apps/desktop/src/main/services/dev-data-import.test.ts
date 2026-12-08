import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase, snapshotDatabase, type SnapshotDatabaseOptions } from '@termhub/database';
import type { Logger } from '../logger';
import { DatabaseService, PRE_IMPORT_BACKUP_INFIX } from './database-service';
import { DevDataImportService } from './dev-data-import';
import { IMPORT_NOT_AVAILABLE_MESSAGES, ImportNotAvailableError } from './errors';

const MIGRATIONS = resolve(__dirname, '../../../../../packages/database/drizzle');

const logger = (): Logger => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });

function dirState(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of readdirSync(dir).sort()) {
    out[name] = createHash('sha256').update(readFileSync(join(dir, name))).digest('hex');
  }
  return out;
}

function insertProject(file: string, id: string): void {
  const raw = new Database(file);
  const now = Date.now();
  raw
    .prepare('INSERT INTO projects (id, name, path, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(id, `Project ${id}`, `/tmp/projects/${id}`, now, now);
  raw.close();
}

function insertSession(file: string, id: string, projectId: string): void {
  const raw = new Database(file);
  const now = Date.now();
  raw
    .prepare(
      `INSERT INTO sessions (id, project_id, name, agent_type, working_directory, tmux_session_name, status,
         startup_config, created_at, updated_at) VALUES (?, ?, ?, 'shell', '/tmp', ?, 'running', '{}', ?, ?)`,
    )
    .run(id, projectId, `Session ${id}`, `termhub_${id}`, now, now);
  raw.close();
}

describe('DevDataImportService (Phase 10)', () => {
  let root: string;
  let sourceDir: string;
  let userData: string;
  let source: string;
  let database: DatabaseService;
  let sessions: {
    runExclusive: <T>(fn: () => T | Promise<T>) => Promise<T>;
    reconcile: ReturnType<typeof vi.fn<() => Promise<unknown>>>;
    notifyChanged: ReturnType<typeof vi.fn<(sessionIds?: string[]) => void>>;
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'termhub-import-'));
    sourceDir = join(root, '@termhub', 'desktop');
    userData = join(root, 'TermHub');
    source = join(sourceDir, 'termhub.db');
    // Source: a real dev database (2 projects, 1 session), closed cleanly.
    openDatabase({ filePath: source, migrationsFolder: MIGRATIONS }).close();
    insertProject(source, 'p1');
    insertProject(source, 'p2');
    insertSession(source, 's1', 'p1');
    database = new DatabaseService({
      filePath: join(userData, 'termhub.db'),
      migrationsFolder: MIGRATIONS,
      openDatabase,
      logger: logger(),
    });
    database.open();
    sessions = {
      runExclusive: (fn) => Promise.resolve().then(fn),
      reconcile: vi.fn<() => Promise<unknown>>(async () => undefined),
      notifyChanged: vi.fn<(sessionIds?: string[]) => void>(),
    };
  });

  afterEach(() => {
    database.close();
    rmSync(root, { recursive: true, force: true });
  });

  const service = (
    sourcePath: string | null = source,
    snapshot?: (options: SnapshotDatabaseOptions) => Promise<{ projects: number; sessions: number }>,
  ) =>
    new DevDataImportService({
      sourcePath,
      database,
      migrationsFolder: MIGRATIONS,
      sessions,
      logger: logger(),
      ...(snapshot ? { snapshot } : {}),
    });

  /** userData entries other than the live database and its side files. */
  const leftovers = () => readdirSync(userData).filter((n) => !/^termhub\.db(-wal|-shm)?$/.test(n));

  it('offers the counts of the source when the own database is empty; the source is untouched', async () => {
    const before = dirState(sourceDir);
    await expect(service().getCandidate()).resolves.toEqual({ available: true, projects: 2, sessions: 1 });
    expect(dirState(sourceDir)).toEqual(before);
    expect(leftovers()).toEqual([]);
  });

  it('imports: consistent copy swapped in, empty database set aside, reconcile + broadcast, source byte-identical', async () => {
    const before = dirState(sourceDir);
    const result = await service().importDevData();

    expect(result.imported).toEqual({ projects: 2, sessions: 1 });
    expect(result.database.status).toBe('ready');
    expect(database.database?.projects.list().map((p) => p.id).sort()).toEqual(['p1', 'p2']);
    expect(database.database?.sessions.getById('s1')?.tmuxSessionName).toBe('termhub_s1');
    expect(statSync(database.filePath).mode & 0o777).toBe(0o600);
    expect(dirState(sourceDir)).toEqual(before);
    const rest = leftovers();
    expect(rest).toHaveLength(1);
    expect(rest[0]).toContain(`termhub.db${PRE_IMPORT_BACKUP_INFIX}`);
    expect(sessions.reconcile).toHaveBeenCalledTimes(1);
    expect(sessions.notifyChanged).toHaveBeenCalledTimes(1);

    // Not offered any more, and a second import is refused (own database no longer empty).
    await expect(service().getCandidate()).resolves.toEqual({ available: false });
    await expect(service().importDevData()).rejects.toThrow(IMPORT_NOT_AVAILABLE_MESSAGES.notEmpty);
  });

  it('concurrent imports share one run', async () => {
    const svc = service();
    const [a, b] = await Promise.all([svc.importDevData(), svc.importDevData()]);
    expect(a).toBe(b);
  });

  it('no source / missing source / own file as source -> not available', async () => {
    await expect(service(null).getCandidate()).resolves.toEqual({ available: false });
    await expect(service(null).importDevData()).rejects.toThrow(IMPORT_NOT_AVAILABLE_MESSAGES.noSource);
    await expect(service(join(root, 'none.db')).getCandidate()).resolves.toEqual({ available: false });
    await expect(service(database.filePath).getCandidate()).resolves.toEqual({ available: false });
    await expect(service(database.filePath).importDevData()).rejects.toBeInstanceOf(ImportNotAvailableError);
  });

  it('own database not empty (even one unreadable row counts) -> not available, nothing changed', async () => {
    const raw = new Database(database.filePath);
    const now = Date.now();
    // Unreadable row (empty name): hidden by the repositories but still a row.
    raw.pragma('ignore_check_constraints = ON');
    raw.prepare('INSERT INTO projects (id, name, path, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run('x', '', '/tmp/x', now, now);
    raw.close();
    expect(database.database?.rowCounts().projects).toBe(1);
    await expect(service().getCandidate()).resolves.toEqual({ available: false });
    await expect(service().importDevData()).rejects.toThrow(IMPORT_NOT_AVAILABLE_MESSAGES.notEmpty);
    expect(database.database?.rowCounts().projects).toBe(1);
    expect(leftovers()).toEqual([]);
  });

  it('own database unavailable -> not available', async () => {
    database.close();
    await expect(service().getCandidate()).resolves.toEqual({ available: false });
    await expect(service().importDevData()).rejects.toThrow(IMPORT_NOT_AVAILABLE_MESSAGES.databaseUnavailable);
  });

  it('an empty source is not offered', async () => {
    const emptyDir = join(root, 'empty');
    const empty = join(emptyDir, 'termhub.db');
    openDatabase({ filePath: empty, migrationsFolder: MIGRATIONS }).close();
    await expect(service(empty).getCandidate()).resolves.toEqual({ available: false });
    await expect(service(empty).importDevData()).rejects.toThrow(IMPORT_NOT_AVAILABLE_MESSAGES.empty);
    expect(leftovers()).toEqual([]);
  });

  it('a source migrated by a newer build is refused with a clear message; own database unchanged', async () => {
    const raw = new Database(source);
    raw.prepare('INSERT INTO "__drizzle_migrations" (hash, created_at) VALUES (?, ?)').run('future', 9_999_999_999_999);
    raw.close();
    await expect(service().getCandidate()).resolves.toEqual({ available: false });
    await expect(service().importDevData()).rejects.toThrow(IMPORT_NOT_AVAILABLE_MESSAGES.newerSchema);
    expect(database.status().status).toBe('ready');
    expect(database.database?.rowCounts()).toEqual({ projects: 0, sessions: 0 });
    expect(leftovers()).toEqual([]);
  });

  it('a project created while the snapshot is prepared -> refused at the swap, the new project is kept', async () => {
    const svc = service(source, async (options) => {
      const counts = await snapshotDatabase(options);
      insertProject(database.filePath, 'mine');
      return counts;
    });
    await expect(svc.importDevData()).rejects.toThrow(IMPORT_NOT_AVAILABLE_MESSAGES.notEmpty);
    expect(database.database?.projects.list().map((p) => p.id)).toEqual(['mine']);
    expect(leftovers()).toEqual([]);
  });

  it('the imported file cannot be opened -> previous database restored and open, nothing left behind', async () => {
    database.database?.preferences.set('marker', 'own');
    const svc = service(source, async (options) => {
      writeFileSync(options.targetPath, 'not a database'.repeat(500), { mode: 0o600 });
      return { projects: 1, sessions: 0 };
    });
    await expect(svc.importDevData()).rejects.toThrow(IMPORT_NOT_AVAILABLE_MESSAGES.failed);
    expect(database.status().status).toBe('ready');
    expect(database.database?.preferences.get('marker')?.value).toBe('own');
    expect(leftovers()).toEqual([]);
    expect(sessions.reconcile).not.toHaveBeenCalled();
  });
});
