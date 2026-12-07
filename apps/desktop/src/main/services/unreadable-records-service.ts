import type { DeleteUnreadableRecordRequest, UnreadableRecord } from '@termhub/shared';
import type { Logger } from '../logger';
import { RecordNotUnreadableError, UnreadableProjectInUseError } from './errors';
import { requireDatabase, type DatabaseProvider } from './project-service';
import type { SessionService } from './session-service';

export interface UnreadableRecordsServiceDeps {
  database: DatabaseProvider;
  /** Serialization with every session operation + `sessions:changed` broadcast. */
  sessions: Pick<SessionService, 'runExclusive' | 'notifyChanged'>;
  logger: Logger;
}

/**
 * Phase 8 (review fix) — rows that cannot be read (hidden from every listing)
 * but still hold a unique key (tmux session name, project folder). They are
 * listed with identifying values only and can be deleted one by one, on an
 * explicit confirmed request. Deleting removes TermHub METADATA only: it never
 * kills a tmux session (a live one it named becomes adoptable) and never
 * touches the filesystem. Logs carry table + id only, never row contents.
 */
export class UnreadableRecordsService {
  constructor(private readonly deps: UnreadableRecordsServiceDeps) {}

  /** Unreadable session rows first, then project rows (each ordered by id). */
  list(): Promise<UnreadableRecord[]> {
    return this.deps.sessions.runExclusive(() => {
      const db = requireDatabase(this.deps.database);
      const sessions = db.sessions.listUnreadable().map(
        (row): UnreadableRecord => ({
          table: 'sessions',
          id: row.id,
          tmuxSessionName: row.tmuxSessionName,
          path: row.workingDirectory,
          projectId: row.projectId,
          referencingSessions: 0,
        }),
      );
      const projects = db.projects.listUnreadable().map(
        (row): UnreadableRecord => ({
          table: 'projects',
          id: row.id,
          tmuxSessionName: null,
          path: row.path,
          projectId: null,
          referencingSessions: row.referencingSessions,
        }),
      );
      return [...sessions, ...projects];
    });
  }

  /**
   * RECORD_NOT_UNREADABLE when the row is readable now or gone;
   * PROJECT_HAS_SESSIONS for a project still referenced by session rows.
   */
  async delete(req: DeleteUnreadableRecordRequest): Promise<{ deleted: true }> {
    await this.deps.sessions.runExclusive(() => {
      const db = requireDatabase(this.deps.database);
      if (req.table === 'sessions') {
        if (!db.sessions.deleteUnreadable(req.id)) throw new RecordNotUnreadableError();
        return;
      }
      const outcome = db.projects.deleteUnreadable(req.id);
      if (outcome.status === 'not-unreadable') throw new RecordNotUnreadableError();
      if (outcome.status === 'referenced') throw new UnreadableProjectInUseError(outcome.referencingSessions);
    });
    this.deps.logger.info('unreadable record metadata deleted (explicit user request)', {
      table: req.table,
      id: req.id,
    });
    // Renderers re-list sessions, projects and the unreadable records.
    this.deps.sessions.notifyChanged(req.table === 'sessions' ? [req.id] : []);
    return { deleted: true };
  }
}
