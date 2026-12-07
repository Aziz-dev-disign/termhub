import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseMigrationError, DatabaseOpenError, openDatabase, type TermHubDatabase } from '@termhub/database';
import type { Logger } from '../logger';
import { DATABASE_MESSAGES, DatabaseService } from './database-service';
import { DatabaseNotRecoverableError } from './errors';

const MIGRATIONS = resolve(__dirname, '../../../../../packages/database/drizzle');

const logger = (): Logger => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });

describe('DatabaseService', () => {
  let dir: string;
  let filePath: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'termhub-dbservice-'));
    filePath = join(dir, 'termhub.db');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('reports an error status before open()', () => {
    const service = new DatabaseService({ filePath, migrationsFolder: MIGRATIONS, openDatabase, logger: logger() });
    expect(service.status()).toEqual({
      status: 'error',
      path: filePath,
      message: DATABASE_MESSAGES.notOpened,
      recoverable: false,
    });
    expect(service.database).toBeNull();
  });

  it('opens and migrates a real database with mode 0600, then closes idempotently', () => {
    const service = new DatabaseService({ filePath, migrationsFolder: MIGRATIONS, openDatabase, logger: logger() });
    const status = service.open();
    expect(status).toMatchObject({ status: 'ready', path: filePath });
    if (status.status !== 'ready') throw new Error('unreachable');
    expect(status.appliedMigrations).toBeGreaterThanOrEqual(1);
    expect(status.latestMigration).not.toBeNull();
    expect(statSync(filePath).mode & 0o777).toBe(0o600);
    expect(service.open()).toBe(status);
    service.close();
    service.close();
    expect(service.status().status).toBe('error');
  });

  it('tightens the mode of an existing, permissive database file', () => {
    const first = new DatabaseService({ filePath, migrationsFolder: MIGRATIONS, openDatabase, logger: logger() });
    first.open();
    first.close();
    chmodSync(filePath, 0o644);
    const second = new DatabaseService({ filePath, migrationsFolder: MIGRATIONS, openDatabase, logger: logger() });
    expect(second.open().status).toBe('ready');
    expect(statSync(filePath).mode & 0o777).toBe(0o600);
    second.close();
  });

  it('keeps a corrupted file untouched and reports a user-safe error', () => {
    const garbage = 'this is not a sqlite database '.repeat(200);
    writeFileSync(filePath, garbage, { mode: 0o600 });
    const log = logger();
    const service = new DatabaseService({ filePath, migrationsFolder: MIGRATIONS, openDatabase, logger: log });
    const status = service.open();
    expect(status).toEqual({ status: 'error', path: filePath, message: DATABASE_MESSAGES.unreadable, recoverable: true });
    expect(readFileSync(filePath, 'utf8')).toBe(garbage);
    expect(log.error).toHaveBeenCalledWith('database open failed', expect.anything());
    expect(service.database).toBeNull();
  });

  it('reports missing migrations without calling openDatabase', () => {
    const open = vi.fn();
    const service = new DatabaseService({
      filePath,
      migrationsFolder: join(dir, 'nope'),
      openDatabase: open,
      logger: logger(),
    });
    expect(service.open()).toMatchObject({ status: 'error', message: DATABASE_MESSAGES.migrationsMissing });
    expect(open).not.toHaveBeenCalled();
  });

  it.each([
    [new DatabaseOpenError('Cannot open "/secret/path": SQLITE_CANTOPEN'), DATABASE_MESSAGES.open],
    [new DatabaseMigrationError('near "CREATE": syntax error'), DATABASE_MESSAGES.migration],
    [new Error('weird'), DATABASE_MESSAGES.unexpected],
  ])('maps %s to a message without SQL or paths', (err, message) => {
    const service = new DatabaseService({
      filePath,
      migrationsFolder: MIGRATIONS,
      openDatabase: () => {
        throw err;
      },
      logger: logger(),
    });
    const status = service.open();
    expect(status).toEqual({ status: 'error', path: filePath, message, recoverable: false });
    expect(JSON.stringify(status)).not.toMatch(/SQLITE|CREATE|secret/);
  });

  it('closes the handle if post-open checks fail', () => {
    const close = vi.fn();
    const fake = {
      info: () => {
        throw new Error('info failed');
      },
      close,
    } as unknown as TermHubDatabase;
    const service = new DatabaseService({
      filePath,
      migrationsFolder: MIGRATIONS,
      openDatabase: () => fake,
      logger: logger(),
    });
    expect(service.open()).toMatchObject({ status: 'error', message: DATABASE_MESSAGES.unexpected });
    expect(close).toHaveBeenCalledOnce();
  });
});

describe('DatabaseService.recover (Phase 8)', () => {
  const NOW = Date.UTC(2026, 11, 6, 10, 20, 30, 123);
  const STAMP = '2026-12-06T10-20-30-123Z';
  let dir: string;
  let filePath: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'termhub-dbrecover-'));
    filePath = join(dir, 'termhub.db');
  });
  afterEach(() => {
    chmodSync(dir, 0o700);
    rmSync(dir, { recursive: true, force: true });
  });

  const make = (migrationsFolder = MIGRATIONS) =>
    new DatabaseService({ filePath, migrationsFolder, openDatabase, logger: logger(), now: () => NOW });

  it('garbage file: recoverable; renamed (never deleted) and a new 0600 database is created', () => {
    const garbage = Buffer.from('not a database at all '.repeat(300));
    writeFileSync(filePath, garbage, { mode: 0o600 });
    const service = make();
    expect(service.open()).toMatchObject({ status: 'error', recoverable: true, message: DATABASE_MESSAGES.unreadable });

    const result = service.recover();
    const backupPath = `${filePath}.corrupt-${STAMP}`;
    expect(result.backupPath).toBe(backupPath);
    expect(result.database).toMatchObject({ status: 'ready', path: filePath });
    expect(readFileSync(backupPath).equals(garbage)).toBe(true);
    expect(statSync(filePath).mode & 0o777).toBe(0o600);
    expect(service.database?.projects.list()).toEqual([]);
    service.close();
  });

  it('truncated real SQLite file with -wal/-shm: all set aside together, bytes preserved', () => {
    const db = openDatabase({ filePath, migrationsFolder: MIGRATIONS });
    db.transaction(() => {
      for (let i = 0; i < 300; i++) db.preferences.set(`k${i}`, { i, pad: 'x'.repeat(300) });
    });
    db.close();
    const full = readFileSync(filePath);
    const truncated = full.subarray(0, Math.floor(full.length / 3));
    writeFileSync(filePath, truncated);
    writeFileSync(`${filePath}-wal`, 'wal bytes');
    writeFileSync(`${filePath}-shm`, 'shm bytes');

    const service = make();
    expect(service.open()).toMatchObject({ status: 'error', recoverable: true });
    const { backupPath, database } = service.recover();
    expect(database.status).toBe('ready');
    expect(readFileSync(backupPath).equals(truncated)).toBe(true);
    expect(readFileSync(`${backupPath}-wal`, 'utf8')).toBe('wal bytes');
    // -shm is SQLite's transient shared-memory index (rebuilt from the WAL): even a
    // read-only connection rewrites it, so only its presence is preserved.
    expect(existsSync(`${backupPath}-shm`)).toBe(true);
    service.close();
    expect(readdirSync(dir).filter((name) => name.includes('.corrupt-')).sort()).toEqual(
      [`termhub.db.corrupt-${STAMP}`, `termhub.db.corrupt-${STAMP}-shm`, `termhub.db.corrupt-${STAMP}-wal`],
    );
  });

  it('never overwrites an existing backup name: picks a free suffix', () => {
    writeFileSync(filePath, 'garbage '.repeat(500));
    writeFileSync(`${filePath}.corrupt-${STAMP}`, 'older backup');
    writeFileSync(`${filePath}.corrupt-${STAMP}-1-wal`, 'older wal');
    const service = make();
    service.open();
    const { backupPath } = service.recover();
    expect(backupPath).toBe(`${filePath}.corrupt-${STAMP}-2`);
    expect(readFileSync(`${filePath}.corrupt-${STAMP}`, 'utf8')).toBe('older backup');
    expect(readFileSync(`${filePath}.corrupt-${STAMP}-1-wal`, 'utf8')).toBe('older wal');
    service.close();
  });

  it('a second call (double click) is refused once the database is ready; nothing else renamed', () => {
    writeFileSync(filePath, 'garbage '.repeat(500));
    const service = make();
    service.open();
    service.recover();
    expect(() => service.recover()).toThrow(DatabaseNotRecoverableError);
    expect(readdirSync(dir).filter((name) => name.includes('.corrupt-'))).toHaveLength(1);
    service.close();
  });

  it('refused when the database is ready, not opened yet, or failed for a non-content reason', () => {
    const ready = make();
    ready.open();
    expect(() => ready.recover()).toThrow(DatabaseNotRecoverableError);
    ready.close();

    expect(() => make().recover()).toThrow(DatabaseNotRecoverableError);

    const noMigrations = make(join(dir, 'missing'));
    expect(noMigrations.open()).toMatchObject({ status: 'error', recoverable: false });
    expect(() => noMigrations.recover()).toThrow(DatabaseNotRecoverableError);
    expect(readdirSync(dir).some((name) => name.includes('.corrupt-'))).toBe(false);
  });

  it('a directory at the database path is not recoverable', () => {
    mkdirSync(filePath);
    const service = make();
    expect(service.open()).toMatchObject({ status: 'error', recoverable: false });
    expect(() => service.recover()).toThrow(DatabaseNotRecoverableError);
    expect(statSync(filePath).isDirectory()).toBe(true);
  });

  it('rename failure (read-only folder): refused, nothing changed, still recoverable', () => {
    if (process.getuid?.() === 0) return;
    const garbage = 'garbage '.repeat(500);
    writeFileSync(filePath, garbage);
    const service = make();
    service.open();
    chmodSync(dir, 0o500);
    expect(() => service.recover()).toThrow(DatabaseNotRecoverableError);
    chmodSync(dir, 0o700);
    expect(readFileSync(filePath, 'utf8')).toBe(garbage);
    expect(existsSync(`${filePath}.corrupt-${STAMP}`)).toBe(false);
    expect(service.status()).toMatchObject({ status: 'error', recoverable: true });
  });
});
