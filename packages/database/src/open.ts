import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { createAgentSessionsRepository } from './agent-sessions';
import { createAppearanceOverridesRepository } from './appearance-overrides';
import { createProjectsRepository } from './projects';
import { createPreferencesRepository, createWorkspaceStateRepository, type Db } from './repositories';
import { createSessionsRepository } from './sessions';
import * as schema from './schema';
import {
  DatabaseMigrationError,
  DatabaseOpenError,
  type DatabaseFailureKind,
  type DatabaseInfo,
  type OpenDatabaseOptions,
  type TermHubDatabase,
} from './types';

const MEMORY_PATH = ':memory:';
/** Drizzle's default bookkeeping table (hash + created_at = journal `when`). */
export const MIGRATIONS_TABLE = '__drizzle_migrations';

export interface JournalEntry {
  tag: string;
  when: number;
}

/**
 * SQLite result codes meaning "the file's content is not a usable database"
 * (a new file would fix it). Every other code (CANTOPEN, PERM, READONLY,
 * IOERR, FULL, BUSY, LOCKED, NOMEM, ...) is an environment failure.
 */
const CONTENT_ERROR_CODES = new Set(['SQLITE_NOTADB', 'SQLITE_CORRUPT', 'SQLITE_CORRUPT_INDEX', 'SQLITE_CORRUPT_SEQUENCE', 'SQLITE_CORRUPT_VTAB']);
/**
 * During migrations, an SQL error on the existing schema/data (e.g. a
 * conflicting table, a constraint failing on existing rows) is also content.
 */
const MIGRATION_CONTENT_ERROR_CODES = new Set([
  ...CONTENT_ERROR_CODES,
  'SQLITE_ERROR',
  'SQLITE_CONSTRAINT',
  'SQLITE_CONSTRAINT_CHECK',
  'SQLITE_CONSTRAINT_FOREIGNKEY',
  'SQLITE_CONSTRAINT_NOTNULL',
  'SQLITE_CONSTRAINT_PRIMARYKEY',
  'SQLITE_CONSTRAINT_UNIQUE',
  'SQLITE_MISMATCH',
]);

/** Walks the cause chain looking for a better-sqlite3 error code. */
function sqliteErrorCode(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && typeof current === 'object' && current !== null; depth++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string' && code.startsWith('SQLITE_')) return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

function failureKind(error: unknown, contentCodes: ReadonlySet<string>): DatabaseFailureKind {
  const code = sqliteErrorCode(error);
  return code !== undefined && contentCodes.has(code) ? 'content' : 'environment';
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Reads the bundled Drizzle journal (also used by the Phase 10 import snapshot). */
export function readJournal(migrationsFolder: string): JournalEntry[] {
  const raw: unknown = JSON.parse(fs.readFileSync(path.join(migrationsFolder, 'meta', '_journal.json'), 'utf8'));
  const entries = (raw as { entries?: unknown }).entries;
  if (!Array.isArray(entries)) throw new Error('meta/_journal.json has no "entries" array');
  return entries.map((entry: unknown, i) => {
    const e = entry as { tag?: unknown; when?: unknown };
    if (typeof e.tag !== 'string' || typeof e.when !== 'number') {
      throw new Error(`meta/_journal.json entry #${i} is missing "tag" or "when"`);
    }
    return { tag: e.tag, when: e.when };
  });
}

/** Creates the parent directory (0700) and an empty database file (0600) if missing. */
function prepareFile(filePath: string): void {
  if (!path.isAbsolute(filePath)) {
    throw new DatabaseOpenError(`Database path must be absolute or ':memory:' (got "${filePath}")`);
  }
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
    // 'wx' fails if the file exists: an existing file is never truncated.
    const fd = fs.openSync(filePath, 'wx', 0o600);
    fs.closeSync(fd);
    fs.chmodSync(filePath, 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return;
    throw new DatabaseOpenError(`Cannot create database file "${filePath}": ${errorMessage(error)}`, {
      cause: error,
    });
  }
}

/**
 * Opens (creating if needed) the TermHub database, verifies its integrity,
 * applies pending migrations and returns the repositories. Synchronous.
 *
 * Never deletes, truncates or overwrites an existing file: an unreadable or
 * corrupted database raises DatabaseOpenError and is left untouched.
 */
export function openDatabase(options: OpenDatabaseOptions): TermHubDatabase {
  const { filePath, migrationsFolder } = options;
  const inMemory = filePath === MEMORY_PATH;
  let integrityVerified = false;
  if (!inMemory) {
    prepareFile(filePath);
    integrityVerified = probeReadOnly(filePath);
  }

  let sqlite: Database.Database;
  try {
    sqlite = new Database(filePath);
  } catch (error) {
    throw new DatabaseOpenError(`Cannot open database "${filePath}": ${errorMessage(error)}`, { cause: error });
  }

  try {
    // Integrity check first: it is read-only and fails on non-SQLite files
    // (SQLITE_NOTADB). Skipped only when the read-only probe has just run it
    // successfully on this same file (one quick_check per normal startup).
    if (!integrityVerified) {
      let integrity: unknown;
      try {
        integrity = sqlite.pragma('quick_check');
      } catch (error) {
        throw new DatabaseOpenError(`"${filePath}" is not a readable SQLite database: ${errorMessage(error)}`, {
          cause: error,
          kind: failureKind(error, CONTENT_ERROR_CODES),
        });
      }
      if (!integrityAcceptable(integrity)) {
        // The check itself ran: the content is damaged. (Its report is not echoed: it may quote data.)
        throw new DatabaseOpenError(`Integrity check failed for "${filePath}"`, { kind: 'content' });
      }
    }

    try {
      sqlite.pragma('busy_timeout = 5000');
      if (!inMemory) {
        const mode: unknown = sqlite.pragma('journal_mode = WAL', { simple: true });
        if (mode !== 'wal') throw new Error(`journal_mode is "${String(mode)}" instead of "wal"`);
      }
      sqlite.pragma('foreign_keys = ON');
      sqlite.pragma('synchronous = NORMAL');
    } catch (error) {
      throw new DatabaseOpenError(`Cannot configure database "${filePath}": ${errorMessage(error)}`, {
        cause: error,
        kind: failureKind(error, CONTENT_ERROR_CODES),
      });
    }

    const db = drizzle(sqlite, { schema });
    let journal: JournalEntry[];
    try {
      journal = readJournal(migrationsFolder);
    } catch (error) {
      // Bundled migrations missing/unreadable: a new database file would not help.
      throw new DatabaseMigrationError(`Database migrations are unreadable (${migrationsFolder}): ${errorMessage(error)}`, {
        cause: error,
        kind: 'environment',
      });
    }
    try {
      // Drizzle runs all pending migrations inside a single BEGIN/COMMIT and
      // rolls back on failure, so the schema stays at the previous version.
      migrate(db, { migrationsFolder });
    } catch (error) {
      // Only an SQLite error on the existing content is `content`: a missing
      // migration file (fs error, no SQLite code) is `environment`, and so is
      // a bundled migration that also fails on an empty database (a new file
      // would not fix it).
      const kind =
        failureKind(error, MIGRATION_CONTENT_ERROR_CODES) === 'content' && migrationsApplyOnEmpty(migrationsFolder)
          ? 'content'
          : 'environment';
      throw new DatabaseMigrationError(`Database migration failed (${migrationsFolder}): ${errorMessage(error)}`, {
        cause: error,
        kind,
      });
    }

    return createHandle(sqlite, db, filePath, journal);
  } catch (error) {
    sqlite.close();
    throw error;
  }
}

/**
 * Phase 8: integrity check of an existing file on a READ-ONLY connection
 * first. A read-write connection that fails on a corrupted file deletes its
 * -wal/-shm when it closes (verified with SQLite 3.x); a read-only one never
 * writes, so the damaged file AND its side files stay byte-identical for the
 * user's backup. Only a `content` verdict is acted upon here; any other
 * problem is left to the normal read-write path (same errors as before).
 *
 * Returns true when the check ran and passed (the read-write connection then
 * does not repeat it); false when it was skipped (empty/new file, stat or
 * non-content open failure), so that the read-write path runs it.
 */
function probeReadOnly(filePath: string): boolean {
  let size: number;
  try {
    size = fs.statSync(filePath).size;
  } catch {
    return false;
  }
  if (size === 0) return false;
  let probe: Database.Database | null = null;
  let integrity: unknown;
  try {
    probe = new Database(filePath, { readonly: true, fileMustExist: true });
    integrity = probe.pragma('quick_check');
  } catch (error) {
    if (failureKind(error, CONTENT_ERROR_CODES) === 'content') {
      throw new DatabaseOpenError(`"${filePath}" is not a readable SQLite database: ${errorMessage(error)}`, {
        cause: error,
        kind: 'content',
      });
    }
    return false;
  } finally {
    probe?.close();
  }
  if (!integrityAcceptable(integrity)) {
    throw new DatabaseOpenError(`Integrity check failed for "${filePath}"`, { kind: 'content' });
  }
  return true;
}

/**
 * Row-level constraint reports of `PRAGMA quick_check` ("CHECK constraint
 * failed in <table>", "NULL value in <table>.<column>"): the FILE is sound,
 * some rows hold values the schema forbids. Those rows are hidden and counted
 * by the per-row validation of the repositories (Phase 8), so they must not
 * make the whole database "unreadable". Any other report (page/index/b-tree
 * damage…) is real content corruption.
 */
const ROW_LEVEL_REPORT = /^(CHECK constraint failed in \S+|NULL value in \S+)$/;

/** True when quick_check found nothing, or only row-level constraint violations. */
export function integrityAcceptable(result: unknown): boolean {
  if (!Array.isArray(result) || result.length === 0) return false;
  const messages = result.map((row: unknown) =>
    row !== null && typeof row === 'object' ? Object.values(row as Record<string, unknown>)[0] : row,
  );
  if (messages.length === 1 && messages[0] === 'ok') return true;
  return messages.every((m) => typeof m === 'string' && ROW_LEVEL_REPORT.test(m));
}

/** true when the migrations apply cleanly to an empty in-memory database. */
function migrationsApplyOnEmpty(migrationsFolder: string): boolean {
  let probe: Database.Database | null = null;
  try {
    probe = new Database(MEMORY_PATH);
    probe.pragma('foreign_keys = ON');
    migrate(drizzle(probe, { schema }), { migrationsFolder });
    return true;
  } catch {
    return false;
  } finally {
    probe?.close();
  }
}

function createHandle(sqlite: Database.Database, db: Db, filePath: string, journal: JournalEntry[]): TermHubDatabase {
  let closed = false;
  const getDb = (): Db => {
    if (closed) throw new Error('TermHub database is closed');
    return db;
  };

  return {
    info(): DatabaseInfo {
      getDb();
      const sqliteVersion = sqlite.prepare('SELECT sqlite_version() AS v').pluck().get() as string;
      const appliedMigrations = sqlite.prepare(`SELECT count(*) FROM "${MIGRATIONS_TABLE}"`).pluck().get() as number;
      // Drizzle decides what is applied by comparing created_at with the journal `when`;
      // the latest applied tag is the journal entry with that `when`.
      const lastCreatedAt = sqlite
        .prepare(`SELECT created_at FROM "${MIGRATIONS_TABLE}" ORDER BY created_at DESC LIMIT 1`)
        .pluck()
        .get() as number | string | undefined;
      const latest =
        lastCreatedAt === undefined ? undefined : journal.find((e) => e.when === Number(lastCreatedAt));
      return {
        path: filePath,
        sqliteVersion,
        appliedMigrations,
        // null if nothing is applied, or if the DB was migrated by a newer build whose
        // migration is unknown to this journal.
        latestMigration: latest?.tag ?? null,
      };
    },
    preferences: createPreferencesRepository(getDb),
    workspaceState: createWorkspaceStateRepository(getDb),
    projects: createProjectsRepository(getDb),
    sessions: createSessionsRepository(getDb),
    agentSessions: createAgentSessionsRepository(getDb),
    appearanceOverrides: createAppearanceOverridesRepository(getDb),
    transaction<T>(fn: () => T): T {
      getDb();
      return sqlite.transaction(fn)();
    },
    rowCounts() {
      getDb();
      return {
        projects: sqlite.prepare('SELECT count(*) FROM "projects"').pluck().get() as number,
        sessions: sqlite.prepare('SELECT count(*) FROM "sessions"').pluck().get() as number,
      };
    },
    close(): void {
      if (closed) return;
      closed = true;
      sqlite.close();
    },
  };
}
