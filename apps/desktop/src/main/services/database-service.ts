import { chmodSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseStatus } from '@termhub/shared';
import type { OpenDatabaseOptions, TermHubDatabase } from '@termhub/database';
import { describeError, type Logger } from '../logger';

/** File name of the metadata store inside Electron's userData directory. */
export const DATABASE_FILE_NAME = 'termhub.db';
/** Owner read/write only: the DB holds project paths and workspace state. */
export const DATABASE_FILE_MODE = 0o600;

/** SQLite side files that must get the same restrictive mode. */
const SIDE_FILE_SUFFIXES = ['', '-wal', '-shm', '-journal'];

export const DATABASE_MESSAGES = {
  open: 'The TermHub database could not be opened. The file was left untouched; terminal features remain available.',
  migration:
    'The TermHub database could not be upgraded to the current schema. The file was left untouched; terminal features remain available.',
  migrationsMissing: 'The database migrations bundled with TermHub are missing. Terminal features remain available.',
  unexpected: 'The TermHub database could not be initialized. Terminal features remain available.',
  notOpened: 'The TermHub database has not been initialized yet.',
} as const;

export interface DatabaseServiceOptions {
  /** Absolute path of the SQLite file. */
  filePath: string;
  /** Absolute path of the Drizzle migrations folder (contains meta/_journal.json). */
  migrationsFolder: string;
  /** `openDatabase` from @termhub/database (injected for tests). */
  openDatabase: (options: OpenDatabaseOptions) => TermHubDatabase;
  logger: Logger;
}

/**
 * Owns the lifetime of the SQLite metadata store.
 *
 * Failure policy: opening or migrating the database never crashes the app
 * and never deletes, recreates or overwrites the file. The failure is kept as
 * a user-safe `DatabaseStatus` (details are logged in Main only) so that the
 * terminal features keep working without persistence.
 */
export class DatabaseService {
  private db: TermHubDatabase | null = null;
  private currentStatus: DatabaseStatus;

  constructor(private readonly options: DatabaseServiceOptions) {
    this.currentStatus = { status: 'error', path: options.filePath, message: DATABASE_MESSAGES.notOpened };
  }

  /** Opens the database and applies pending migrations. Never throws. */
  open(): DatabaseStatus {
    if (this.db) return this.currentStatus;
    const { filePath, migrationsFolder, logger } = this.options;

    if (!existsSync(join(migrationsFolder, 'meta', '_journal.json'))) {
      logger.error('database migrations folder is missing', { migrationsFolder });
      return this.setError(DATABASE_MESSAGES.migrationsMissing);
    }

    let db: TermHubDatabase;
    try {
      db = this.options.openDatabase({ filePath, migrationsFolder });
    } catch (err) {
      logger.error('database open failed', { path: filePath, error: describeError(err) });
      return this.setError(messageForOpenError(err));
    }

    try {
      restrictPermissions(filePath);
      const info = db.info();
      this.db = db;
      this.currentStatus = {
        status: 'ready',
        path: info.path,
        sqliteVersion: info.sqliteVersion,
        appliedMigrations: info.appliedMigrations,
        latestMigration: info.latestMigration,
      };
      logger.info('database ready', {
        path: info.path,
        sqliteVersion: info.sqliteVersion,
        appliedMigrations: info.appliedMigrations,
        latestMigration: info.latestMigration,
      });
      return this.currentStatus;
    } catch (err) {
      logger.error('database post-open checks failed', { path: filePath, error: describeError(err) });
      safeClose(db, logger);
      return this.setError(DATABASE_MESSAGES.unexpected);
    }
  }

  status(): DatabaseStatus {
    return this.currentStatus;
  }

  /** The open database, or null when unavailable (callers must handle it). */
  get database(): TermHubDatabase | null {
    return this.db;
  }

  /** Idempotent. */
  close(): void {
    const db = this.db;
    if (!db) return;
    this.db = null;
    safeClose(db, this.options.logger);
    this.currentStatus = { status: 'error', path: this.options.filePath, message: DATABASE_MESSAGES.notOpened };
    this.options.logger.info('database closed');
  }

  private setError(message: string): DatabaseStatus {
    this.currentStatus = { status: 'error', path: this.options.filePath, message };
    return this.currentStatus;
  }
}

/** Maps open errors to user-safe messages (duck-typed on `name`: no SQL, no stack). */
export function messageForOpenError(err: unknown): string {
  const name = err instanceof Error ? err.name : '';
  if (name === 'DatabaseMigrationError') return DATABASE_MESSAGES.migration;
  if (name === 'DatabaseOpenError') return DATABASE_MESSAGES.open;
  return DATABASE_MESSAGES.unexpected;
}

/**
 * Enforces 0600 on the database file and its existing side files.
 * @termhub/database creates new files with 0600; this also tightens files
 * left by an older build or created under a permissive umask.
 */
function restrictPermissions(filePath: string): void {
  if (filePath === ':memory:') return;
  for (const suffix of SIDE_FILE_SUFFIXES) {
    const path = filePath + suffix;
    if (existsSync(path)) chmodSync(path, DATABASE_FILE_MODE);
  }
}

function safeClose(db: TermHubDatabase, logger: Logger): void {
  try {
    db.close();
  } catch (err) {
    logger.warn('database close failed', { error: describeError(err) });
  }
}
