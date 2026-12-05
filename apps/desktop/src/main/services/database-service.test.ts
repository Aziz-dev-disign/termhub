import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseMigrationError, DatabaseOpenError, openDatabase, type TermHubDatabase } from '@termhub/database';
import type { Logger } from '../logger';
import { DATABASE_MESSAGES, DatabaseService } from './database-service';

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
    expect(service.status()).toEqual({ status: 'error', path: filePath, message: DATABASE_MESSAGES.notOpened });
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
    expect(status).toEqual({ status: 'error', path: filePath, message: DATABASE_MESSAGES.open });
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
    expect(status).toEqual({ status: 'error', path: filePath, message });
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
