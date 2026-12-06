import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { createAgentSessionsRepository } from './agent-sessions';
import { createProjectsRepository } from './projects';
import { createPreferencesRepository, createWorkspaceStateRepository, type Db } from './repositories';
import { createSessionsRepository } from './sessions';
import * as schema from './schema';
import {
  DatabaseMigrationError,
  DatabaseOpenError,
  type DatabaseInfo,
  type OpenDatabaseOptions,
  type TermHubDatabase,
} from './types';

const MEMORY_PATH = ':memory:';
/** Drizzle's default bookkeeping table (hash + created_at = journal `when`). */
const MIGRATIONS_TABLE = '__drizzle_migrations';

interface JournalEntry {
  tag: string;
  when: number;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function readJournal(migrationsFolder: string): JournalEntry[] {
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
  if (!inMemory) prepareFile(filePath);

  let sqlite: Database.Database;
  try {
    sqlite = new Database(filePath);
  } catch (error) {
    throw new DatabaseOpenError(`Cannot open database "${filePath}": ${errorMessage(error)}`, { cause: error });
  }

  try {
    // Integrity check first: it is read-only and fails on non-SQLite files (SQLITE_NOTADB).
    let integrity: unknown;
    try {
      integrity = sqlite.pragma('quick_check', { simple: true });
    } catch (error) {
      throw new DatabaseOpenError(`"${filePath}" is not a readable SQLite database: ${errorMessage(error)}`, {
        cause: error,
      });
    }
    if (integrity !== 'ok') {
      throw new DatabaseOpenError(`Integrity check failed for "${filePath}": ${String(integrity)}`);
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
      });
    }

    const db = drizzle(sqlite, { schema });
    let journal: JournalEntry[];
    try {
      journal = readJournal(migrationsFolder);
      // Drizzle runs all pending migrations inside a single BEGIN/COMMIT and
      // rolls back on failure, so the schema stays at the previous version.
      migrate(db, { migrationsFolder });
    } catch (error) {
      throw new DatabaseMigrationError(`Database migration failed (${migrationsFolder}): ${errorMessage(error)}`, {
        cause: error,
      });
    }

    return createHandle(sqlite, db, filePath, journal);
  } catch (error) {
    sqlite.close();
    throw error;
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
    transaction<T>(fn: () => T): T {
      getDb();
      return sqlite.transaction(fn)();
    },
    close(): void {
      if (closed) return;
      closed = true;
      sqlite.close();
    },
  };
}
