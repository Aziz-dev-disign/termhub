/**
 * Public contract of @termhub/database. Owned by the Tech Lead: implementers
 * must not change these signatures without coordination.
 *
 * The package runs in the Electron Main process (and plain Node for tests).
 * It never imports Electron. better-sqlite3 is synchronous by design.
 */

export interface OpenDatabaseOptions {
  /** Absolute path of the SQLite file (parent dir is created if missing), or ':memory:'. */
  filePath: string;
  /** Absolute path of the Drizzle migrations folder (contains meta/_journal.json). */
  migrationsFolder: string;
}

export interface DatabaseInfo {
  path: string;
  sqliteVersion: string;
  appliedMigrations: number;
  latestMigration: string | null;
}

/** JSON-serializable value stored in preferences / json columns. */
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

export interface PreferenceEntry {
  key: string;
  value: JsonValue;
  /** Epoch milliseconds. */
  updatedAt: number;
}

export interface PreferencesRepository {
  get(key: string): PreferenceEntry | undefined;
  list(): PreferenceEntry[];
  /** Insert or replace. */
  set(key: string, value: JsonValue): PreferenceEntry;
  /** Returns true if a row was deleted. */
  delete(key: string): boolean;
}

export interface WorkspaceState {
  selectedProjectId: string | null;
  activeSessionId: string | null;
  layoutConfig: JsonValue | null;
  /** Epoch milliseconds; 0 when the singleton row has never been persisted. */
  updatedAt: number;
}

export type WorkspaceStatePatch = Partial<Omit<WorkspaceState, 'updatedAt'>>;

/** workspace_state is a singleton row (id = 1). */
export interface WorkspaceStateRepository {
  /** Returns the row, or a default (all null) if it does not exist yet. */
  get(): WorkspaceState;
  update(patch: WorkspaceStatePatch): WorkspaceState;
}

export interface TermHubDatabase {
  info(): DatabaseInfo;
  readonly preferences: PreferencesRepository;
  readonly workspaceState: WorkspaceStateRepository;
  /** Runs fn inside a SQLite transaction (rolled back if fn throws). */
  transaction<T>(fn: () => T): T;
  /** Idempotent. */
  close(): void;
}

/** File could not be opened / is not a SQLite database / failed integrity check. */
export class DatabaseOpenError extends Error {
  override readonly name = 'DatabaseOpenError';
}
/** A migration failed; the database was left at the previous schema version. */
export class DatabaseMigrationError extends Error {
  override readonly name = 'DatabaseMigrationError';
}
