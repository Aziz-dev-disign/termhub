import { randomUUID } from 'node:crypto';
import { and, asc, eq, ne, sql } from 'drizzle-orm';
import { assertJsonValue } from './json';
import { isNonEmptyString, isOneOf, rawColumns, readJsonText, type RawRow } from './raw-rows';
import type { DbAccessor } from './repositories';
import * as schema from './schema';
import type {
  AgentProviderValue,
  AgentSessionInput,
  AgentSessionRecord,
  AgentSessionsRepository,
} from './types';

export const AGENT_PROVIDERS: readonly AgentProviderValue[] = ['claude-code', 'codex'];
/** Generous bound: provider ids are UUIDs or short names (IPC allows 128). */
export const MAX_EXTERNAL_SESSION_ID_LENGTH = 256;

const INPUT_KEYS = new Set<string>(['sessionId', 'provider', 'externalSessionId', 'metadata']);
const SQLITE_CONSTRAINT_FOREIGNKEY = 'SQLITE_CONSTRAINT_FOREIGNKEY';
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

function assertNonEmptyString(value: unknown, label: string): asserts value is string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new TypeError(`${label} must be a non-empty string`);
  }
}

function assertInput(input: unknown): asserts input is AgentSessionInput {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new TypeError('Agent session input must be an object');
  }
  const record = input as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!INPUT_KEYS.has(key)) throw new TypeError(`Unknown agent session field "${key}"`);
  }
  assertNonEmptyString(record.sessionId, 'Agent session sessionId');
  if (typeof record.provider !== 'string' || !(AGENT_PROVIDERS as readonly string[]).includes(record.provider)) {
    throw new TypeError(`Agent session provider must be one of: ${AGENT_PROVIDERS.join(', ')}`);
  }
  const external = record.externalSessionId;
  if (external === undefined) throw new TypeError('Agent session externalSessionId is required (string or null)');
  if (external !== null) {
    assertNonEmptyString(external, 'Agent session externalSessionId');
    if (external.length > MAX_EXTERNAL_SESSION_ID_LENGTH || CONTROL_CHARS.test(external) || external.trim() !== external) {
      throw new TypeError('Agent session externalSessionId is malformed');
    }
  }
  if (record.metadata === undefined) throw new TypeError('Agent session metadata is required (JSON value or null)');
  if (record.metadata !== null) assertJsonValue(record.metadata, 'Agent session metadata');
}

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

const AGENT_SESSION_COLUMNS = rawColumns({
  id: 'id',
  sessionId: 'session_id',
  provider: 'provider',
  externalSessionId: 'external_session_id',
  metadata: 'metadata',
});
type RawAgentSessionRow = RawRow<keyof typeof AGENT_SESSION_COLUMNS>;

/** The write rules of upsert, applied again on read (a stored value may have been altered). */
function isWellFormedExternalId(value: unknown): value is string {
  return (
    isNonEmptyString(value) &&
    value.length <= MAX_EXTERNAL_SESSION_ID_LENGTH &&
    !CONTROL_CHARS.test(value) &&
    value.trim() === value
  );
}

/**
 * null when the row cannot be mapped (unknown provider, wrong types): the
 * session then has no known conversation. A malformed external id or an
 * unreadable metadata is reported as null, never passed on.
 */
function toRecord(row: RawAgentSessionRow): AgentSessionRecord | null {
  if (!isNonEmptyString(row.id) || !isNonEmptyString(row.sessionId) || !isOneOf(row.provider, AGENT_PROVIDERS)) {
    return null;
  }
  const metadata = readJsonText(row.metadata);
  const external = row.externalSessionId;
  const wellFormed = isWellFormedExternalId(external);
  return {
    id: row.id,
    sessionId: row.sessionId,
    provider: row.provider,
    externalSessionId: wellFormed ? external : null,
    externalSessionIdMalformed: !wellFormed && external !== null,
    metadata: metadata.ok ? metadata.value : null,
  };
}

function requireMapped(record: AgentSessionRecord | null): AgentSessionRecord {
  if (record === null) throw new Error('The agent session row written could not be read back');
  return record;
}

/**
 * agent_sessions: at most ONE row per TermHub session. The table has no UNIQUE
 * index on session_id (initial schema), so the invariant is enforced here:
 * upsert runs in a transaction (better-sqlite3 is synchronous, single
 * connection; nested calls become savepoints), updates the oldest row of the
 * session in place (keeping its id) and removes any stray duplicate.
 */
export function createAgentSessionsRepository(getDb: DbAccessor): AgentSessionsRepository {
  const { agentSessions } = schema;

  const firstRow = (sessionId: string): RawAgentSessionRow | undefined =>
    getDb()
      .select(AGENT_SESSION_COLUMNS)
      .from(agentSessions)
      .where(eq(agentSessions.sessionId, sessionId))
      .orderBy(asc(sql`rowid`))
      .limit(1)
      .get();

  return {
    getBySession(sessionId) {
      assertNonEmptyString(sessionId, 'Session id');
      const row = firstRow(sessionId);
      return row ? toRecord(row) : null;
    },
    upsert(input) {
      assertInput(input);
      const db = getDb();
      try {
        return db.transaction((tx) => {
          const existing = tx
            .select({ id: agentSessions.id })
            .from(agentSessions)
            .where(eq(agentSessions.sessionId, input.sessionId))
            .orderBy(asc(sql`rowid`))
            .limit(1)
            .get();
          const values = {
            provider: input.provider,
            externalSessionId: input.externalSessionId,
            metadata: input.metadata,
          };
          if (!existing) {
            const row = tx
              .insert(agentSessions)
              .values({ id: randomUUID(), sessionId: input.sessionId, ...values })
              .returning(AGENT_SESSION_COLUMNS)
              .get();
            return requireMapped(toRecord(row));
          }
          tx.delete(agentSessions)
            .where(and(eq(agentSessions.sessionId, input.sessionId), ne(agentSessions.id, existing.id)))
            .run();
          const row = tx
            .update(agentSessions)
            .set(values)
            .where(eq(agentSessions.id, existing.id))
            .returning(AGENT_SESSION_COLUMNS)
            .get();
          return requireMapped(toRecord(row));
        });
      } catch (error) {
        if (sqliteErrorCode(error) === SQLITE_CONSTRAINT_FOREIGNKEY) {
          throw new Error(`Cannot record the agent conversation: session "${input.sessionId}" does not exist`, {
            cause: error,
          });
        }
        throw error;
      }
    },
    deleteBySession(sessionId) {
      assertNonEmptyString(sessionId, 'Session id');
      return getDb().delete(agentSessions).where(eq(agentSessions.sessionId, sessionId)).run().changes > 0;
    },
  };
}
