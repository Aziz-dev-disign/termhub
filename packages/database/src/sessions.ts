import { randomUUID } from 'node:crypto';
import { asc, count, desc, eq, inArray, sql } from 'drizzle-orm';
import { assertJsonValue } from './json';
import {
  isNonEmptyString,
  isNullableTimestamp,
  isOneOf,
  identifyingString,
  isTimestamp,
  mapRows,
  rawColumns,
  readJsonText,
  requireMapped,
  type RawRow,
} from './raw-rows';
import type { DbAccessor } from './repositories';
import * as schema from './schema';
import {
  SessionProjectNotFoundError,
  SessionTmuxNameConflictError,
  type JsonValue,
  type KeyHolder,
  type NewSessionInput,
  type SessionCounts,
  type SessionEventRecord,
  type SessionEventType,
  type SessionListReport,
  type SessionPatch,
  type SessionRecord,
  type SessionStatusValue,
  type SessionsRepository,
  type UnreadableSessionRow,
} from './types';

/** Statuses for which the tmux process is presumed alive. */
const LIVE_STATUSES: readonly SessionStatusValue[] = ['running', 'detached'];

export const SESSION_EVENT_TYPES: readonly SessionEventType[] = [
  'created',
  'adopted',
  'renamed',
  'stopped',
  'exited',
  'lost',
  'restarted',
  'error',
];

export const DEFAULT_EVENTS_LIMIT = 100;
export const MAX_EVENTS_LIMIT = 1000;

const NEW_SESSION_KEYS = new Set<string>([
  'id',
  'projectId',
  'name',
  'agentType',
  'workingDirectory',
  'tmuxSessionName',
  'status',
  'startupConfig',
  'lastActiveAt',
]);
const PATCH_KEYS = new Set<string>(['name', 'status', 'tmuxSessionName', 'workingDirectory', 'startupConfig', 'lastActiveAt']);

/** better-sqlite3 extended result codes. sessions has exactly one UNIQUE index (tmux_session_name) and one FK (project_id). */
const SQLITE_CONSTRAINT_UNIQUE = 'SQLITE_CONSTRAINT_UNIQUE';
const SQLITE_CONSTRAINT_PRIMARYKEY = 'SQLITE_CONSTRAINT_PRIMARYKEY';
const SQLITE_CONSTRAINT_FOREIGNKEY = 'SQLITE_CONSTRAINT_FOREIGNKEY';

// ---------------------------------------------------------------------------
// Validation (everything a CHECK / NOT NULL constraint would reject is caught here first)
// ---------------------------------------------------------------------------

function assertObject(value: unknown, label: string): asserts value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError(`${label} must be an object`);
  }
}

function assertKnownKeys(value: Record<string, unknown>, allowed: Set<string>, label: string): void {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) throw new TypeError(`Unknown ${label} field "${key}"`);
  }
}

function assertNonEmptyString(value: unknown, label: string): asserts value is string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new TypeError(`${label} must be a non-empty string`);
  }
}

function assertEnum<T extends string>(value: unknown, allowed: readonly T[], label: string): asserts value is T {
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
    throw new TypeError(`${label} must be one of: ${allowed.join(', ')}`);
  }
}

function assertNullableTimestamp(value: unknown, label: string): asserts value is number | null {
  if (value === null) return;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new TypeError(`${label} must be a non-negative integer (epoch ms) or null`);
  }
}

function assertNullableJson(value: unknown, label: string): asserts value is JsonValue | null {
  if (value === null) return;
  assertJsonValue(value, label);
}

function assertNewSessionInput(input: unknown): asserts input is NewSessionInput {
  assertObject(input, 'New session input');
  assertKnownKeys(input, NEW_SESSION_KEYS, 'session');
  assertNonEmptyString(input.id, 'Session id');
  assertNonEmptyString(input.projectId, 'Session projectId');
  assertNonEmptyString(input.name, 'Session name');
  assertEnum(input.agentType, schema.AGENT_TYPES, 'Session agentType');
  assertNonEmptyString(input.workingDirectory, 'Session workingDirectory');
  assertNonEmptyString(input.tmuxSessionName, 'Session tmuxSessionName');
  assertEnum(input.status, schema.SESSION_STATUSES, 'Session status');
  if (input.startupConfig === undefined) throw new TypeError('Session startupConfig is required (JSON value or null)');
  assertNullableJson(input.startupConfig, 'Session startupConfig');
  if (input.lastActiveAt !== undefined) assertNullableTimestamp(input.lastActiveAt, 'Session lastActiveAt');
}

function assertSessionPatch(patch: unknown): asserts patch is SessionPatch {
  assertObject(patch, 'Session patch');
  assertKnownKeys(patch, PATCH_KEYS, 'session');
  if (patch.name !== undefined) assertNonEmptyString(patch.name, 'Session name');
  if (patch.status !== undefined) assertEnum(patch.status, schema.SESSION_STATUSES, 'Session status');
  if (patch.tmuxSessionName !== undefined) assertNonEmptyString(patch.tmuxSessionName, 'Session tmuxSessionName');
  if (patch.workingDirectory !== undefined) assertNonEmptyString(patch.workingDirectory, 'Session workingDirectory');
  if (patch.startupConfig !== undefined) assertNullableJson(patch.startupConfig, 'Session startupConfig');
  if (patch.lastActiveAt !== undefined) assertNullableTimestamp(patch.lastActiveAt, 'Session lastActiveAt');
}

function resolveLimit(limit: unknown): number {
  if (limit === undefined) return DEFAULT_EVENTS_LIMIT;
  if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1) {
    throw new TypeError('Events limit must be a positive integer');
  }
  return Math.min(limit, MAX_EVENTS_LIMIT);
}

// ---------------------------------------------------------------------------
// Constraint error mapping (messages never contain SQL)
// ---------------------------------------------------------------------------

/** Walks the cause chain (in case a driver layer wraps the SqliteError) looking for its code. */
function sqliteErrorCode(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && typeof current === 'object' && current !== null; depth++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string' && code.startsWith('SQLITE_')) return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

interface SessionWriteContext {
  sessionId: string;
  projectId?: string;
  tmuxSessionName?: string;
}

function withSessionConstraints<T>(ctx: SessionWriteContext, write: () => T): T {
  try {
    return write();
  } catch (error) {
    switch (sqliteErrorCode(error)) {
      case SQLITE_CONSTRAINT_UNIQUE:
        throw new SessionTmuxNameConflictError(
          `Another session already uses the tmux session name "${ctx.tmuxSessionName ?? ''}"`,
          { cause: error },
        );
      case SQLITE_CONSTRAINT_FOREIGNKEY:
        throw new SessionProjectNotFoundError(`Project "${ctx.projectId ?? ''}" does not exist`, { cause: error });
      case SQLITE_CONSTRAINT_PRIMARYKEY:
        throw new Error(`A session with id "${ctx.sessionId}" already exists`, { cause: error });
      default:
        throw error;
    }
  }
}

// ---------------------------------------------------------------------------
// Mapping
// ---------------------------------------------------------------------------

/** Raw selection of every sessions column (see raw-rows.ts). */
const SESSION_COLUMNS = rawColumns({
  id: 'id',
  projectId: 'project_id',
  name: 'name',
  agentType: 'agent_type',
  workingDirectory: 'working_directory',
  tmuxSessionName: 'tmux_session_name',
  status: 'status',
  startupConfig: 'startup_config',
  createdAt: 'created_at',
  updatedAt: 'updated_at',
  lastActiveAt: 'last_active_at',
});
type RawSessionRow = RawRow<keyof typeof SESSION_COLUMNS>;

const SESSION_EVENT_COLUMNS = rawColumns({
  id: 'id',
  sessionId: 'session_id',
  eventType: 'event_type',
  payload: 'payload',
  createdAt: 'created_at',
});
type RawSessionEventRow = RawRow<keyof typeof SESSION_EVENT_COLUMNS>;

/** null when the row cannot be mapped (skipped by reads; never rewritten). */
function toSessionRecord(row: RawSessionRow): SessionRecord | null {
  if (
    !isNonEmptyString(row.id) ||
    !isNonEmptyString(row.projectId) ||
    !isNonEmptyString(row.name) ||
    !isOneOf(row.agentType, schema.AGENT_TYPES) ||
    !isNonEmptyString(row.workingDirectory) ||
    !isNonEmptyString(row.tmuxSessionName) ||
    !isOneOf(row.status, schema.SESSION_STATUSES) ||
    !isTimestamp(row.createdAt) ||
    !isTimestamp(row.updatedAt) ||
    !isNullableTimestamp(row.lastActiveAt)
  ) {
    return null;
  }
  const startup = readJsonText(row.startupConfig);
  return {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    agentType: row.agentType,
    workingDirectory: row.workingDirectory,
    tmuxSessionName: row.tmuxSessionName,
    status: row.status,
    startupConfig: startup.ok ? startup.value : null,
    startupConfigUnreadable: !startup.ok,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    lastActiveAt: row.lastActiveAt,
  };
}

function toSessionEventRecord(row: RawSessionEventRow): SessionEventRecord | null {
  const payload = readJsonText(row.payload);
  if (
    !isNonEmptyString(row.id) ||
    !isNonEmptyString(row.sessionId) ||
    !isOneOf(row.eventType, SESSION_EVENT_TYPES) ||
    !isTimestamp(row.createdAt) ||
    !payload.ok
  ) {
    return null;
  }
  return { id: row.id, sessionId: row.sessionId, eventType: row.eventType, payload: payload.value, createdAt: row.createdAt };
}

// ---------------------------------------------------------------------------
// Repository
// ---------------------------------------------------------------------------

export function createSessionsRepository(getDb: DbAccessor): SessionsRepository {
  const { sessions, sessionEvents } = schema;
  const listReport = (): SessionListReport =>
    mapRows(
      getDb()
        .select(SESSION_COLUMNS)
        .from(sessions)
        .orderBy(asc(sessions.projectId), asc(sessions.createdAt), asc(sessions.id))
        .all(),
      toSessionRecord,
    );
  return {
    list() {
      return listReport().records;
    },
    listWithReport() {
      return listReport();
    },
    listByProject(projectId) {
      assertNonEmptyString(projectId, 'Project id');
      const rows = getDb()
        .select(SESSION_COLUMNS)
        .from(sessions)
        .where(eq(sessions.projectId, projectId))
        .orderBy(asc(sessions.createdAt), asc(sessions.id))
        .all();
      return mapRows(rows, toSessionRecord).records;
    },
    getById(id) {
      assertNonEmptyString(id, 'Session id');
      const row = getDb().select(SESSION_COLUMNS).from(sessions).where(eq(sessions.id, id)).get();
      return row ? toSessionRecord(row) : null;
    },
    getByTmuxName(tmuxSessionName) {
      assertNonEmptyString(tmuxSessionName, 'tmux session name');
      const row = getDb()
        .select(SESSION_COLUMNS)
        .from(sessions)
        .where(eq(sessions.tmuxSessionName, tmuxSessionName))
        .get();
      return row ? toSessionRecord(row) : null;
    },
    create(input) {
      assertNewSessionInput(input);
      const now = Date.now();
      const db = getDb();
      const row = withSessionConstraints(
        { sessionId: input.id, projectId: input.projectId, tmuxSessionName: input.tmuxSessionName },
        () =>
          db
            .insert(sessions)
            .values({
              id: input.id,
              projectId: input.projectId,
              name: input.name,
              agentType: input.agentType,
              workingDirectory: input.workingDirectory,
              tmuxSessionName: input.tmuxSessionName,
              status: input.status,
              // null is stored as SQL NULL ("no config").
              startupConfig: input.startupConfig,
              createdAt: now,
              updatedAt: now,
              lastActiveAt: input.lastActiveAt ?? null,
            })
            .returning(SESSION_COLUMNS)
            .get(),
      );
      return requireMapped(toSessionRecord(row), 'session');
    },
    update(id, patch) {
      assertNonEmptyString(id, 'Session id');
      assertSessionPatch(patch);
      // undefined = unchanged; null clears startupConfig / lastActiveAt.
      const set: Partial<schema.NewSessionRow> = { updatedAt: Date.now() };
      if (patch.name !== undefined) set.name = patch.name;
      if (patch.status !== undefined) set.status = patch.status;
      if (patch.tmuxSessionName !== undefined) set.tmuxSessionName = patch.tmuxSessionName;
      if (patch.workingDirectory !== undefined) set.workingDirectory = patch.workingDirectory;
      if (patch.startupConfig !== undefined) set.startupConfig = patch.startupConfig;
      if (patch.lastActiveAt !== undefined) set.lastActiveAt = patch.lastActiveAt;
      const db = getDb();
      // An unreadable row is invisible: never rewritten (as if it did not exist).
      const existing = db.select(SESSION_COLUMNS).from(sessions).where(eq(sessions.id, id)).get();
      if (!existing || toSessionRecord(existing) === null) return null;
      const row = withSessionConstraints({ sessionId: id, tmuxSessionName: patch.tmuxSessionName }, () =>
        db.update(sessions).set(set).where(eq(sessions.id, id)).returning(SESSION_COLUMNS).get(),
      );
      return row ? requireMapped(toSessionRecord(row), 'session') : null;
    },
    delete(id) {
      assertNonEmptyString(id, 'Session id');
      // agent_sessions, terminal_views and session_events go with it (ON DELETE CASCADE);
      // workspace_state.active_session_id is set to NULL (ON DELETE SET NULL).
      return getDb().delete(sessions).where(eq(sessions.id, id)).run().changes > 0;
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
      assertNonEmptyString(projectId, 'Project id');
      // Same cascades as delete().
      return getDb().delete(sessions).where(eq(sessions.projectId, projectId)).run().changes;
    },
    appendEvent(sessionId, eventType, payload = null) {
      assertNonEmptyString(sessionId, 'Session id');
      assertEnum(eventType, SESSION_EVENT_TYPES, 'Session event type');
      assertNullableJson(payload, 'Session event payload');
      const db = getDb();
      try {
        const row = db
          .insert(sessionEvents)
          .values({ id: randomUUID(), sessionId, eventType, payload, createdAt: Date.now() })
          .returning(SESSION_EVENT_COLUMNS)
          .get();
        return requireMapped(toSessionEventRecord(row), 'session event');
      } catch (error) {
        if (sqliteErrorCode(error) === SQLITE_CONSTRAINT_FOREIGNKEY) {
          throw new Error(`Cannot record event: session "${sessionId}" does not exist`, { cause: error });
        }
        throw error;
      }
    },
    listEvents(sessionId, limit) {
      assertNonEmptyString(sessionId, 'Session id');
      const max = resolveLimit(limit);
      // rowid breaks ties between events of the same millisecond (insertion order).
      const rows = getDb()
        .select(SESSION_EVENT_COLUMNS)
        .from(sessionEvents)
        .where(eq(sessionEvents.sessionId, sessionId))
        .orderBy(desc(sessionEvents.createdAt), desc(sql`rowid`))
        .limit(max)
        .all();
      return mapRows(rows, toSessionEventRecord).records;
    },
    tmuxNameHolder(tmuxSessionName) {
      assertNonEmptyString(tmuxSessionName, 'tmux session name');
      const row = getDb()
        .select(SESSION_COLUMNS)
        .from(sessions)
        .where(eq(sessions.tmuxSessionName, tmuxSessionName))
        .get();
      if (!row) return 'none' satisfies KeyHolder;
      return toSessionRecord(row) === null ? 'unreadable' : 'readable';
    },
    listUnreadable() {
      const rows = getDb().select(SESSION_COLUMNS).from(sessions).orderBy(asc(sessions.id)).all();
      const result: UnreadableSessionRow[] = [];
      for (const row of rows) {
        if (toSessionRecord(row) !== null || !isNonEmptyString(row.id)) continue;
        result.push({
          id: row.id,
          tmuxSessionName: identifyingString(row.tmuxSessionName),
          workingDirectory: identifyingString(row.workingDirectory),
          projectId: identifyingString(row.projectId),
        });
      }
      return result;
    },
    deleteUnreadable(id) {
      assertNonEmptyString(id, 'Session id');
      return getDb().transaction((tx) => {
        const row = tx.select(SESSION_COLUMNS).from(sessions).where(eq(sessions.id, id)).get();
        if (!row || toSessionRecord(row) !== null) return false;
        // Same cascades as delete().
        return tx.delete(sessions).where(eq(sessions.id, id)).run().changes > 0;
      });
    },
  };
}
