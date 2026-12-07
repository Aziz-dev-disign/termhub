import { lstatSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import type { ImportCandidate, ImportDevDataResult } from '@termhub/shared';
import {
  DatabaseSnapshotError,
  removeDatabaseFiles,
  snapshotDatabase,
  type SnapshotCounts,
  type SnapshotDatabaseOptions,
} from '@termhub/database';
import { describeError, type Logger } from '../logger';
import type { RecoverySessions } from './database-recovery';
import type { DatabaseService } from './database-service';
import { IMPORT_NOT_AVAILABLE_MESSAGES, ImportNotAvailableError } from './errors';

export interface DevDataImportDeps {
  /**
   * Absolute path of the development build's database, decided by Main only
   * (packaged: `<appData>/@termhub/desktop/termhub.db`; unpackaged: the
   * TERMHUB_IMPORT_SOURCE test hook, else null). Never sent by the renderer.
   */
  sourcePath: string | null;
  database: Pick<DatabaseService, 'database' | 'filePath' | 'replaceWith'>;
  migrationsFolder: string;
  sessions: RecoverySessions;
  logger: Logger;
  /** Injected for tests. */
  snapshot?: (options: SnapshotDatabaseOptions) => Promise<SnapshotCounts>;
}

/**
 * Phase 10 — one-time import of the development build's data into the
 * installed app's EMPTY database (`system:get-import-candidate`,
 * `system:import-dev-data`).
 *
 * Safety guarantees:
 * - the source is only read (byte copy, see snapshotDatabase): it and its
 *   -wal/-shm stay byte-identical; it is never this app's own database;
 * - offered / performed only when this app's database is open and holds no
 *   project and no session row (readable or not), re-checked synchronously
 *   right before the swap;
 * - the swap runs inside the session queue; the previous (empty) database is
 *   set aside as `<file>.pre-import-<timestamp>`, never deleted; any failure
 *   restores it;
 * - a source migrated by a newer build is refused (never downgraded);
 * - logs carry counts and basenames only.
 */
export class DevDataImportService {
  private inFlight: Promise<ImportDevDataResult> | null = null;
  private candidateInFlight: Promise<ImportCandidate> | null = null;

  constructor(private readonly deps: DevDataImportDeps) {}

  getCandidate(): Promise<ImportCandidate> {
    if (this.candidateInFlight) return this.candidateInFlight;
    const run = this.computeCandidate().finally(() => {
      this.candidateInFlight = null;
    });
    this.candidateInFlight = run;
    return run;
  }

  /** Serialized: a second call while one is in flight gets the same result. */
  importDevData(): Promise<ImportDevDataResult> {
    if (this.inFlight) return this.inFlight;
    const run = this.runImport().finally(() => {
      this.inFlight = null;
    });
    this.inFlight = run;
    return run;
  }

  private async computeCandidate(): Promise<ImportCandidate> {
    const source = this.usableSource();
    if (source === null || this.ownBlocker() !== null) return { available: false };
    try {
      const counts = await this.withSnapshot(source, async (_prepared, counts) => counts);
      if (counts.projects === 0 && counts.sessions === 0) return { available: false };
      this.deps.logger.info('development data available for import', { ...counts });
      return { available: true, projects: counts.projects, sessions: counts.sessions };
    } catch (err) {
      this.deps.logger.warn('development data not importable', { reason: snapshotReason(err) });
      return { available: false };
    }
  }

  private async runImport(): Promise<ImportDevDataResult> {
    const { sessions, logger } = this.deps;
    const result = await sessions.runExclusive(async () => {
      const source = this.usableSource();
      if (source === null) throw new ImportNotAvailableError(IMPORT_NOT_AVAILABLE_MESSAGES.noSource);
      const blocker = this.ownBlocker();
      if (blocker !== null) throw new ImportNotAvailableError(blocker);
      return this.withSnapshot(source, (prepared, counts) => {
        if (counts.projects === 0 && counts.sessions === 0) {
          throw new ImportNotAvailableError(IMPORT_NOT_AVAILABLE_MESSAGES.empty);
        }
        // Synchronous: re-checks emptiness, then swaps (or restores everything).
        const { database } = this.deps.database.replaceWith(prepared);
        return { imported: counts, database };
      }).catch((err: unknown) => {
        if (err instanceof ImportNotAvailableError) throw err;
        logger.warn('development data import refused', { reason: snapshotReason(err) });
        throw new ImportNotAvailableError(messageForSnapshotError(err));
      });
    });
    logger.info('development data imported', { ...result.imported });
    try {
      await sessions.reconcile();
    } catch (err) {
      // The import itself succeeded; the next listing reconciles again.
      logger.warn('reconciliation after import failed', { error: describeError(err) });
    }
    sessions.notifyChanged();
    return result;
  }

  /** Message of the reason this app's database cannot receive an import, or null. */
  private ownBlocker(): string | null {
    const db = this.deps.database.database;
    if (!db) return IMPORT_NOT_AVAILABLE_MESSAGES.databaseUnavailable;
    try {
      const counts = db.rowCounts();
      return counts.projects > 0 || counts.sessions > 0 ? IMPORT_NOT_AVAILABLE_MESSAGES.notEmpty : null;
    } catch (err) {
      this.deps.logger.warn('could not count own database rows', { error: describeError(err) });
      return IMPORT_NOT_AVAILABLE_MESSAGES.databaseUnavailable;
    }
  }

  /** The source when it is an absolute regular file that is NOT this app's own database. */
  private usableSource(): string | null {
    const source = this.deps.sourcePath;
    if (source === null || !isAbsolute(source)) return null;
    try {
      if (!lstatSync(source).isFile()) return null;
      const own = this.deps.database.filePath;
      if (realpathSync(source) === safeRealpath(own)) return null;
    } catch {
      return null;
    }
    return source;
  }

  /** Prepares a snapshot next to the own database, runs `fn`, and always removes what is left of it. */
  private async withSnapshot<T>(source: string, fn: (prepared: string, counts: SnapshotCounts) => T | Promise<T>): Promise<T> {
    const own = this.deps.database.filePath;
    const prepared = join(dirname(own), `${basename(own)}.import-${randomBytes(6).toString('hex')}.tmp`);
    const snapshot = this.deps.snapshot ?? snapshotDatabase;
    try {
      const counts = await snapshot({ sourcePath: source, targetPath: prepared, migrationsFolder: this.deps.migrationsFolder });
      return await fn(prepared, counts);
    } finally {
      // After a successful swap the prepared file no longer exists (renamed into place).
      removeDatabaseFiles(prepared);
    }
  }
}

function safeRealpath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

function snapshotReason(err: unknown): string {
  return err instanceof DatabaseSnapshotError ? err.reason : err instanceof Error ? err.name : 'unknown';
}

function messageForSnapshotError(err: unknown): string {
  if (!(err instanceof DatabaseSnapshotError)) return IMPORT_NOT_AVAILABLE_MESSAGES.failed;
  switch (err.reason) {
    case 'missing':
      return IMPORT_NOT_AVAILABLE_MESSAGES.noSource;
    case 'busy':
      return IMPORT_NOT_AVAILABLE_MESSAGES.busy;
    case 'newer-schema':
      return IMPORT_NOT_AVAILABLE_MESSAGES.newerSchema;
    case 'unreadable':
    case 'migration':
      return IMPORT_NOT_AVAILABLE_MESSAGES.unreadable;
  }
}
