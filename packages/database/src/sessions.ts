import { asc, count, eq, inArray, sql } from 'drizzle-orm';
import type { DbAccessor } from './repositories';
import * as schema from './schema';
import type { SessionCounts, SessionRecord, SessionStatusValue, SessionsReadRepository } from './types';

/** Statuses for which the tmux process is presumed alive. */
const LIVE_STATUSES: readonly SessionStatusValue[] = ['running', 'detached'];

function assertProjectId(value: unknown): asserts value is string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new TypeError('Project id must be a non-empty string');
  }
}

function toSessionRecord(row: schema.SessionRow): SessionRecord {
  return {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    agentType: row.agentType,
    workingDirectory: row.workingDirectory,
    tmuxSessionName: row.tmuxSessionName,
    status: row.status,
    startupConfig: row.startupConfig ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    lastActiveAt: row.lastActiveAt,
  };
}

export function createSessionsReadRepository(getDb: DbAccessor): SessionsReadRepository {
  const { sessions } = schema;
  return {
    listByProject(projectId) {
      assertProjectId(projectId);
      return getDb()
        .select()
        .from(sessions)
        .where(eq(sessions.projectId, projectId))
        .orderBy(asc(sessions.createdAt), asc(sessions.id))
        .all()
        .map(toSessionRecord);
    },
    countsByProject() {
      const rows = getDb()
        .select({
          projectId: sessions.projectId,
          total: count(),
          live: sql<number>`coalesce(sum(CASE WHEN ${inArray(sessions.status, [...LIVE_STATUSES])} THEN 1 ELSE 0 END), 0)`.mapWith(
            Number,
          ),
        })
        .from(sessions)
        .groupBy(sessions.projectId)
        .all();
      const result = new Map<string, SessionCounts>();
      for (const row of rows) result.set(row.projectId, { total: row.total, live: row.live });
      return result;
    },
    deleteByProject(projectId) {
      assertProjectId(projectId);
      // agent_sessions, terminal_views and session_events go with it (ON DELETE CASCADE);
      // workspace_state.active_session_id is set to NULL (ON DELETE SET NULL).
      return getDb().delete(sessions).where(eq(sessions.projectId, projectId)).run().changes;
    },
  };
}
