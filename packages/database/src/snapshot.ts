import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { integrityAcceptable, MIGRATIONS_TABLE, openDatabase, readJournal } from './open';

/**
 * Phase 10 — consistent snapshot of ANOTHER TermHub database (the
 * development build's), prepared as a new file that the caller may swap in.
 *
 * The source is only ever READ as plain bytes (`copyFile`): it is never
 * opened by SQLite. Even a read-only SQLite connection creates `-wal`/`-shm`
 * files next to a WAL database and leaves them there (verified with
 * better-sqlite3 13 / SQLite 3.5x), and it writes read marks into an existing
 * `-shm`: the source directory would not stay byte-identical.
 *
 * Consistency: the database file and its `-wal`/`-journal` are copied into a
 * private working directory; their identity (inode, size, mtime in ns) is
 * compared before and after the copy, and the copy is retried when the
 * source changed meanwhile (the development app is writing). The private
 * copy is then opened (its WAL is replayed there), checked (`quick_check`),
 * its migrations compared with the bundled journal, and `backup()` writes a
 * consistent single-file snapshot at `targetPath`. That snapshot is finally
 * opened with the bundled migrations (an older source is upgraded; a NEWER
 * source is refused before) and its readable rows are counted.
 */

export type SnapshotFailureReason =
  /** The source is missing or not a regular file. */
  | 'missing'
  /** The source kept changing while it was copied (the other app is writing). */
  | 'busy'
  /** Not a SQLite database, damaged, or unreadable. */
  | 'unreadable'
  /** The source has migrations this build does not know (created by a newer version). */
  | 'newer-schema'
  /** The bundled migrations could not be applied to the snapshot. */
  | 'migration';

export class DatabaseSnapshotError extends Error {
  override readonly name = 'DatabaseSnapshotError';
  constructor(
    readonly reason: SnapshotFailureReason,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

export interface SnapshotDatabaseOptions {
  /** Absolute path of the database to copy (never written). */
  sourcePath: string;
  /** Absolute path of the snapshot to create (must not exist). Its directory hosts the private working copy. */
  targetPath: string;
  /** Bundled Drizzle migrations folder. */
  migrationsFolder: string;
  /** Stable-copy attempts before giving up with `busy` (default 3). */
  attempts?: number;
  /** Delay between attempts in ms (default 100). */
  retryDelayMs?: number;
}

/** Readable rows of the snapshot after migration. */
export interface SnapshotCounts {
  projects: number;
  sessions: number;
}

/** Files copied with the database (the WAL index `-shm` is rebuilt by SQLite from the `-wal`). */
const COPIED_SUFFIXES = ['', '-wal', '-journal'] as const;
const SIDE_SUFFIXES = ['', '-wal', '-shm', '-journal'] as const;
const FILE_MODE = 0o600;

/**
 * Creates `targetPath` (mode 0600) as a migrated, consistent snapshot of
 * `sourcePath` and returns its readable row counts. On failure nothing is
 * left behind (snapshot and working copy removed) and DatabaseSnapshotError
 * is thrown. The source and its side files are never modified.
 */
export async function snapshotDatabase(options: SnapshotDatabaseOptions): Promise<SnapshotCounts> {
  const { sourcePath, targetPath, migrationsFolder } = options;
  if (!path.isAbsolute(sourcePath) || !path.isAbsolute(targetPath)) {
    throw new TypeError('snapshotDatabase: paths must be absolute');
  }
  if (path.resolve(sourcePath) === path.resolve(targetPath)) {
    throw new TypeError('snapshotDatabase: the target must differ from the source');
  }
  if (SIDE_SUFFIXES.some((suffix) => lexists(targetPath + suffix))) {
    throw new TypeError('snapshotDatabase: the target already exists');
  }

  const workDir = fs.mkdtempSync(path.join(path.dirname(targetPath), '.termhub-snapshot-'));
  try {
    const copyPath = path.join(workDir, 'snapshot.db');
    await stableCopy(sourcePath, copyPath, options.attempts ?? 3, options.retryDelayMs ?? 100);
    await backupCheckedCopy(copyPath, targetPath, migrationsFolder);
  } catch (error) {
    removeDatabaseFiles(targetPath);
    throw error;
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }

  try {
    return countMigrated(targetPath, migrationsFolder);
  } catch (error) {
    removeDatabaseFiles(targetPath);
    throw error;
  }
}

interface FileSignature {
  ino: bigint;
  size: bigint;
  mtimeNs: bigint;
}

function signature(file: string): FileSignature | null {
  try {
    const info = fs.lstatSync(file, { bigint: true });
    return { ino: info.ino, size: info.size, mtimeNs: info.mtimeNs };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

function sameSignatures(a: ReadonlyArray<FileSignature | null>, b: ReadonlyArray<FileSignature | null>): boolean {
  return a.every((x, i) => {
    const y = b[i];
    if (x === null || y === null || y === undefined) return x === null && y === null;
    return x.ino === y.ino && x.size === y.size && x.mtimeNs === y.mtimeNs;
  });
}

async function stableCopy(sourcePath: string, copyPath: string, attempts: number, delayMs: number): Promise<void> {
  let info: fs.Stats;
  try {
    info = fs.lstatSync(sourcePath);
  } catch {
    throw new DatabaseSnapshotError('missing', 'The source database does not exist.');
  }
  // A symlink or anything else than a regular file is never followed.
  if (!info.isFile()) throw new DatabaseSnapshotError('missing', 'The source database is not a regular file.');

  for (let attempt = 0; attempt < Math.max(1, attempts); attempt += 1) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
    for (const suffix of COPIED_SUFFIXES) fs.rmSync(copyPath + suffix, { force: true });
    try {
      const before = COPIED_SUFFIXES.map((suffix) => signature(sourcePath + suffix));
      if (before[0] === null) throw new DatabaseSnapshotError('missing', 'The source database does not exist.');
      COPIED_SUFFIXES.forEach((suffix, i) => {
        if (before[i] === null) return;
        fs.copyFileSync(sourcePath + suffix, copyPath + suffix, fs.constants.COPYFILE_EXCL);
        fs.chmodSync(copyPath + suffix, FILE_MODE);
      });
      const after = COPIED_SUFFIXES.map((suffix) => signature(sourcePath + suffix));
      if (sameSignatures(before, after)) return;
    } catch (error) {
      if (error instanceof DatabaseSnapshotError) throw error;
      // A side file vanished between stat and copy (checkpoint): retry.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw new DatabaseSnapshotError('unreadable', 'The source database could not be read.', { cause: error });
      }
    }
  }
  throw new DatabaseSnapshotError('busy', 'The source database kept changing while it was copied.');
}

/** Opens the PRIVATE copy, checks it, then writes a single-file snapshot with SQLite's backup API. */
async function backupCheckedCopy(copyPath: string, targetPath: string, migrationsFolder: string): Promise<void> {
  let copy: Database.Database;
  try {
    // Read-write on purpose: it is our private copy, and replaying its WAL /
    // rolling back a hot journal requires write access.
    copy = new Database(copyPath, { fileMustExist: true });
  } catch (error) {
    throw new DatabaseSnapshotError('unreadable', 'The source database could not be opened.', { cause: error });
  }
  try {
    let integrity: unknown;
    try {
      integrity = copy.pragma('quick_check');
    } catch (error) {
      throw new DatabaseSnapshotError('unreadable', 'The source is not a readable SQLite database.', { cause: error });
    }
    if (!integrityAcceptable(integrity)) {
      throw new DatabaseSnapshotError('unreadable', 'The source database failed its integrity check.');
    }
    assertKnownMigrations(copy, migrationsFolder);
    try {
      await copy.backup(targetPath);
      fs.chmodSync(targetPath, FILE_MODE);
    } catch (error) {
      throw new DatabaseSnapshotError('unreadable', 'The source database could not be copied.', { cause: error });
    }
  } finally {
    copy.close();
  }
}

/**
 * Drizzle applies the journal entries whose `when` is newer than the last
 * applied `created_at`: a source carrying a `created_at` unknown to the
 * bundled journal was migrated by a newer build. It is never downgraded.
 */
function assertKnownMigrations(copy: Database.Database, migrationsFolder: string): void {
  const known = new Set(readJournal(migrationsFolder).map((entry) => entry.when));
  let applied: unknown[];
  try {
    const exists = copy
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
      .pluck()
      .get(MIGRATIONS_TABLE);
    applied = exists ? copy.prepare(`SELECT created_at FROM "${MIGRATIONS_TABLE}"`).pluck().all() : [];
  } catch (error) {
    throw new DatabaseSnapshotError('unreadable', 'The source migrations could not be read.', { cause: error });
  }
  if (applied.some((value) => !known.has(Number(value)))) {
    throw new DatabaseSnapshotError('newer-schema', 'The source database was created by a newer version of TermHub.');
  }
}

function countMigrated(targetPath: string, migrationsFolder: string): SnapshotCounts {
  let db;
  try {
    db = openDatabase({ filePath: targetPath, migrationsFolder });
  } catch (error) {
    const reason = error instanceof Error && error.name === 'DatabaseMigrationError' ? 'migration' : 'unreadable';
    throw new DatabaseSnapshotError(reason, 'The source database could not be upgraded to the current schema.', {
      cause: error,
    });
  }
  try {
    return { projects: db.projects.list().length, sessions: db.sessions.list().length };
  } finally {
    db.close();
  }
}

function lexists(file: string): boolean {
  try {
    fs.lstatSync(file);
    return true;
  } catch {
    return false;
  }
}

/** Removes a snapshot this module created, with its SQLite side files. */
export function removeDatabaseFiles(filePath: string): void {
  for (const suffix of SIDE_SUFFIXES) fs.rmSync(filePath + suffix, { force: true });
}
