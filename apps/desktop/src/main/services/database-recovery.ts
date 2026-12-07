import type { RecoverDatabaseResult } from '@termhub/shared';
import { describeError, type Logger } from '../logger';
import type { DatabaseService } from './database-service';

/** The part of SessionService the recovery needs (testable). */
export interface RecoverySessions {
  /** Runs `fn` in the session queue (no session operation observes the swap half-way). */
  runExclusive<T>(fn: () => T | Promise<T>): Promise<T>;
  /** Idempotent reconciliation; broadcasts the changes. */
  reconcile(): Promise<unknown>;
  /** Forces a `sessions:changed` broadcast (renderers re-list). */
  notifyChanged(sessionIds?: string[]): void;
}

export interface DatabaseRecoveryDeps {
  database: Pick<DatabaseService, 'recover'>;
  sessions: RecoverySessions;
  logger: Logger;
}

/**
 * Phase 8 — `system:recover-database`. Serialized: a second call while one
 * is in flight (double click) gets the SAME result; a call after a success is
 * refused by DatabaseService (the status is no longer `error`). Never touches
 * tmux: live managed sessions simply appear as unlinked (adoptable).
 */
export class DatabaseRecovery {
  private inFlight: Promise<RecoverDatabaseResult> | null = null;

  constructor(private readonly deps: DatabaseRecoveryDeps) {}

  recover(): Promise<RecoverDatabaseResult> {
    if (this.inFlight) return this.inFlight;
    const run = this.run().finally(() => {
      this.inFlight = null;
    });
    this.inFlight = run;
    return run;
  }

  private async run(): Promise<RecoverDatabaseResult> {
    const { sessions, logger } = this.deps;
    const result = await sessions.runExclusive(() => this.deps.database.recover());
    if (result.database.status === 'ready') {
      try {
        await sessions.reconcile();
      } catch (err) {
        // The recovery itself succeeded; the next listing reconciles again.
        logger.warn('reconciliation after database recovery failed', { error: describeError(err) });
      }
    }
    sessions.notifyChanged();
    return result;
  }
}
