import { chmodSync, existsSync, lstatSync, renameSync, rmSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { DatabaseStatus, RecoverDatabaseResult } from '@termhub/shared';
import type { OpenDatabaseOptions, TermHubDatabase } from '@termhub/database';
import { describeError, type Logger } from '../logger';
import { DatabaseNotRecoverableError, IMPORT_NOT_AVAILABLE_MESSAGES, ImportNotAvailableError } from './errors';

/** File name of the metadata store inside Electron's userData directory. */
export const DATABASE_FILE_NAME = 'termhub.db';
/** Owner read/write only: the DB holds project paths and workspace state. */
export const DATABASE_FILE_MODE = 0o600;

/** The database file and its SQLite side files (same restrictive mode; set aside together). */
const SIDE_FILE_SUFFIXES = ['', '-wal', '-shm', '-journal'];

/** Infix of a set-aside database: `<file>.corrupt-<timestamp>` (+ `-1`, `-2`... if taken). */
export const CORRUPT_BACKUP_INFIX = '.corrupt-';
/** Phase 10: infix of the (empty) database set aside by an import: `<file>.pre-import-<timestamp>`. */
export const PRE_IMPORT_BACKUP_INFIX = '.pre-import-';

/** Phase 10: outcome of a successful database swap (import). */
export interface ReplaceDatabaseResult {
  database: DatabaseStatus;
  /** Where the previous (empty) database was set aside. */
  backupPath: string;
}

export const DATABASE_MESSAGES = {
  open: 'The TermHub database could not be opened. The file was left untouched; terminal features remain available.',
  unreadable:
    'The TermHub database file is damaged or is not a valid database. The file was left untouched; terminal features remain available.',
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
  /** Clock for backup names (tests). */
  now?: () => number;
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
    this.currentStatus = notOpenedStatus(options.filePath);
  }

  /** Opens the database and applies pending migrations. Never throws. */
  open(): DatabaseStatus {
    if (this.db) return this.currentStatus;
    const { filePath, migrationsFolder, logger } = this.options;

    if (!existsSync(join(migrationsFolder, 'meta', '_journal.json'))) {
      logger.error('database migrations folder is missing', { migrationsFolder: basename(migrationsFolder) });
      return this.setError(DATABASE_MESSAGES.migrationsMissing);
    }

    let db: TermHubDatabase;
    try {
      db = this.options.openDatabase({ filePath, migrationsFolder });
    } catch (err) {
      logger.error('database open failed', { file: basename(filePath), error: describeError(err) });
      const recoverable = isContentFailure(err) && isRegularFile(filePath);
      return this.setError(recoverable ? DATABASE_MESSAGES.unreadable : messageForOpenError(err), recoverable);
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
        file: basename(info.path),
        sqliteVersion: info.sqliteVersion,
        appliedMigrations: info.appliedMigrations,
        latestMigration: info.latestMigration,
      });
      return this.currentStatus;
    } catch (err) {
      logger.error('database post-open checks failed', { file: basename(filePath), error: describeError(err) });
      safeClose(db, logger);
      return this.setError(DATABASE_MESSAGES.unexpected);
    }
  }

  status(): DatabaseStatus {
    return this.currentStatus;
  }

  /** Absolute path of the database file (Main only; never sent to the renderer by this service). */
  get filePath(): string {
    return this.options.filePath;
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
    this.currentStatus = notOpenedStatus(this.options.filePath);
    this.options.logger.info('database closed');
  }

  /**
   * Phase 8 — explicit, confirmed recovery of an unreadable database.
   * Synchronous (atomic with respect to every other Main operation).
   *
   * Refused (DatabaseNotRecoverableError) unless the status is `error` with
   * `recoverable: true`. Renames the file and its existing -wal/-shm/-journal
   * to `<file>.corrupt-<timestamp>[-wal|-shm|-journal]` (NEVER deletes, never
   * overwrites an existing file), then opens a NEW database (migrations,
   * 0600). If a rename fails, the renames already done are rolled back and
   * nothing else changes. The returned status may be `error` if the new
   * database itself cannot be created (the backup is kept either way).
   */
  recover(): RecoverDatabaseResult {
    const { filePath, logger } = this.options;
    const status = this.currentStatus;
    if (this.db || status.status !== 'error' || !status.recoverable) throw new DatabaseNotRecoverableError();
    if (!isRegularFile(filePath)) {
      logger.warn('database recovery refused: the file is gone or not a regular file', { file: basename(filePath) });
      throw new DatabaseNotRecoverableError();
    }

    const backupPath = this.freeBackupPath();
    const done: Array<{ from: string; to: string }> = [];
    try {
      for (const suffix of SIDE_FILE_SUFFIXES) {
        const from = filePath + suffix;
        if (!pathExists(from)) continue;
        const to = backupPath + suffix;
        renameSync(from, to);
        done.push({ from, to });
      }
      // A leftover side file next to the new database would be replayed into it.
      if (SIDE_FILE_SUFFIXES.some((suffix) => pathExists(filePath + suffix))) {
        throw new Error('a database file reappeared while it was being set aside');
      }
    } catch (err) {
      logger.error('database recovery failed: files restored', { file: basename(filePath), error: describeError(err) });
      this.rollback(done);
      throw new DatabaseNotRecoverableError(
        'The database file could not be set aside (nothing was changed). Check the permissions of the TermHub data folder.',
      );
    }
    logger.warn('unreadable database set aside (explicit user request)', {
      file: basename(filePath),
      backup: basename(backupPath),
      files: done.length,
    });

    const database = this.open();
    logger.info('database recovery finished', { status: database.status });
    return { backupPath, database };
  }

  /**
   * Phase 10 — import: replaces the open, EMPTY database by `preparedPath`
   * (a migrated snapshot in the same directory, see snapshotDatabase).
   * Synchronous: atomic with respect to every other Main operation.
   *
   * Refused (ImportNotAvailableError, nothing changed) unless the database is
   * open and holds no project and no session row (readable or not). Then:
   * close -> rename the database and its side files to
   * `<file>.pre-import-<timestamp>[-wal|-shm|-journal]` (never deleted) ->
   * rename `preparedPath` into place -> open (migrations, 0600). Any failure
   * moves everything back and reopens the previous database: the prepared
   * file is back at `preparedPath` (the caller removes it), nothing is lost.
   */
  replaceWith(preparedPath: string): ReplaceDatabaseResult {
    const { filePath, logger } = this.options;
    const db = this.db;
    if (!db) throw new ImportNotAvailableError(IMPORT_NOT_AVAILABLE_MESSAGES.databaseUnavailable);
    const counts = db.rowCounts();
    if (counts.projects > 0 || counts.sessions > 0) throw new ImportNotAvailableError(IMPORT_NOT_AVAILABLE_MESSAGES.notEmpty);
    if (dirname(preparedPath) !== dirname(filePath) || preparedPath === filePath || !isRegularFile(preparedPath)) {
      throw new TypeError('replaceWith: the prepared database must be a regular file next to the database');
    }

    const backupPath = this.freeBackupPath(PRE_IMPORT_BACKUP_INFIX);
    this.close();
    const done: Array<{ from: string; to: string }> = [];
    try {
      for (const suffix of SIDE_FILE_SUFFIXES) {
        const from = filePath + suffix;
        if (!pathExists(from)) continue;
        renameSync(from, backupPath + suffix);
        done.push({ from, to: backupPath + suffix });
      }
      if (SIDE_FILE_SUFFIXES.some((suffix) => pathExists(filePath + suffix))) {
        throw new Error('a database file reappeared while it was being set aside');
      }
      renameSync(preparedPath, filePath);
      done.push({ from: preparedPath, to: filePath });
    } catch (err) {
      logger.error('database import swap failed: files restored', { file: basename(filePath), error: describeError(err) });
      this.rollback(done);
      this.open();
      throw new ImportNotAvailableError(IMPORT_NOT_AVAILABLE_MESSAGES.failed);
    }

    const database = this.open();
    if (database.status !== 'ready') {
      logger.error('imported database could not be opened: previous database restored', { file: basename(filePath) });
      this.close();
      // Side files left by the failed open belong to the imported copy (the
      // previous ones were all set aside above): they must not be replayed
      // into the restored database.
      for (const suffix of SIDE_FILE_SUFFIXES.slice(1)) {
        if (pathExists(filePath + suffix)) rmSync(filePath + suffix, { force: true });
      }
      this.rollback(done);
      this.open();
      throw new ImportNotAvailableError(IMPORT_NOT_AVAILABLE_MESSAGES.failed);
    }
    logger.info('database imported; previous empty database set aside', {
      file: basename(filePath),
      backup: basename(backupPath),
      files: done.length - 1,
    });
    return { database, backupPath };
  }

  /** `<file><infix><timestamp>` such that none of its side-file names exists either. */
  private freeBackupPath(infix: string = CORRUPT_BACKUP_INFIX): string {
    const stamp = new Date((this.options.now ?? Date.now)()).toISOString().replace(/[:.]/g, '-');
    const base = `${this.options.filePath}${infix}${stamp}`;
    for (let n = 0; n < 1000; n += 1) {
      const candidate = n === 0 ? base : `${base}-${n}`;
      if (!SIDE_FILE_SUFFIXES.some((suffix) => pathExists(candidate + suffix))) return candidate;
    }
    throw new DatabaseNotRecoverableError();
  }

  private rollback(done: ReadonlyArray<{ from: string; to: string }>): void {
    for (const { from, to } of [...done].reverse()) {
      try {
        if (!pathExists(from)) renameSync(to, from);
        else this.options.logger.error('database recovery rollback skipped: target exists', { from: basename(from), to: basename(to) });
      } catch (err) {
        this.options.logger.error('database recovery rollback failed', { from: basename(from), to: basename(to), error: describeError(err) });
      }
    }
  }

  private setError(message: string, recoverable = false): DatabaseStatus {
    this.currentStatus = { status: 'error', path: this.options.filePath, message, recoverable };
    return this.currentStatus;
  }
}

function notOpenedStatus(path: string): DatabaseStatus {
  return { status: 'error', path, message: DATABASE_MESSAGES.notOpened, recoverable: false };
}

/**
 * true when @termhub/database classified the failure as `content` (not a
 * database, corrupted, integrity or migration failure on the content).
 * Duck-typed on `name` + `kind`; anything else is not recoverable.
 */
export function isContentFailure(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (err.name !== 'DatabaseOpenError' && err.name !== 'DatabaseMigrationError') return false;
  return (err as { kind?: unknown }).kind === 'content';
}

/** Regular file (not a directory, not a symlink): only such a file is ever set aside. */
function isRegularFile(path: string): boolean {
  if (path === ':memory:') return false;
  try {
    return lstatSync(path).isFile();
  } catch {
    return false;
  }
}

/** Exists, including a dangling symlink (never overwritten by a rename). */
function pathExists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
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
