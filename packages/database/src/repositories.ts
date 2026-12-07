import { asc, eq, sql } from 'drizzle-orm';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { assertJsonValue } from './json';
import { isTimestamp, mapRows, rawColumns, readJsonText, type RawRow } from './raw-rows';
import * as schema from './schema';
import type {
  JsonValue,
  PreferenceEntry,
  PreferencesRepository,
  WorkspaceState,
  WorkspaceStatePatch,
  WorkspaceStateRepository,
} from './types';

export type Db = BetterSQLite3Database<typeof schema>;
/** Returns the live Drizzle handle, or throws if the database has been closed. */
export type DbAccessor = () => Db;

export const MAX_PREFERENCE_KEY_LENGTH = 255;
const WORKSPACE_STATE_ID = 1;

function assertPreferenceKey(key: unknown): asserts key is string {
  if (typeof key !== 'string') throw new TypeError(`Preference key must be a string (got ${typeof key})`);
  if (key.trim().length === 0) throw new TypeError('Preference key must not be empty');
  if (key.length > MAX_PREFERENCE_KEY_LENGTH) {
    throw new TypeError(`Preference key must be at most ${MAX_PREFERENCE_KEY_LENGTH} characters (got ${key.length})`);
  }
}

/**
 * Drizzle binds JS null as SQL NULL without calling the JSON encoder, so a JSON
 * `null` document is written explicitly as the text 'null'.
 */
function jsonParam(value: JsonValue) {
  return value === null ? sql`'null'` : value;
}

const PREFERENCE_COLUMNS = rawColumns({ key: 'key', value: 'value', updatedAt: 'updated_at' });
type RawPreferenceRow = RawRow<keyof typeof PREFERENCE_COLUMNS>;

/**
 * null when the row cannot be read (Phase 8): value missing or not valid
 * JSON, wrong types. Such a row is invisible (get -> undefined, list skips
 * it) and is only replaced by an explicit `set`.
 */
function toPreferenceEntry(row: RawPreferenceRow): PreferenceEntry | null {
  // SQL NULL is never written (JSON null is the text 'null').
  if (typeof row.key !== 'string' || row.value === null || !isTimestamp(row.updatedAt)) return null;
  const value = readJsonText(row.value);
  if (!value.ok) return null;
  return { key: row.key, value: value.value, updatedAt: row.updatedAt };
}

export function createPreferencesRepository(getDb: DbAccessor): PreferencesRepository {
  const { preferences } = schema;
  return {
    get(key) {
      assertPreferenceKey(key);
      const row = getDb().select(PREFERENCE_COLUMNS).from(preferences).where(eq(preferences.key, key)).get();
      return (row && toPreferenceEntry(row)) ?? undefined;
    },
    list() {
      const rows = getDb().select(PREFERENCE_COLUMNS).from(preferences).orderBy(asc(preferences.key)).all();
      return mapRows(rows, toPreferenceEntry).records;
    },
    set(key, value) {
      assertPreferenceKey(key);
      assertJsonValue(value, `Preference "${key}"`);
      const updatedAt = Date.now();
      const row = getDb()
        .insert(preferences)
        .values({ key, value: jsonParam(value), updatedAt })
        .onConflictDoUpdate({ target: preferences.key, set: { value: jsonParam(value), updatedAt } })
        .returning(PREFERENCE_COLUMNS)
        .get();
      const entry = toPreferenceEntry(row);
      if (!entry) throw new Error('The preference row written could not be read back');
      return entry;
    },
    delete(key) {
      assertPreferenceKey(key);
      return getDb().delete(preferences).where(eq(preferences.key, key)).run().changes > 0;
    },
  };
}

const PATCH_KEYS = new Set<string>(['selectedProjectId', 'activeSessionId', 'layoutConfig']);

function assertOptionalId(value: unknown, label: string): void {
  if (value === undefined || value === null) return;
  if (typeof value !== 'string' || value.length === 0) {
    throw new TypeError(`${label} must be a non-empty string or null`);
  }
}

function assertWorkspaceStatePatch(patch: unknown): asserts patch is WorkspaceStatePatch {
  if (typeof patch !== 'object' || patch === null || Array.isArray(patch)) {
    throw new TypeError('Workspace state patch must be an object');
  }
  for (const key of Object.keys(patch)) {
    if (!PATCH_KEYS.has(key)) throw new TypeError(`Unknown workspace state field "${key}"`);
  }
  const p = patch as Record<string, unknown>;
  assertOptionalId(p.selectedProjectId, 'selectedProjectId');
  assertOptionalId(p.activeSessionId, 'activeSessionId');
  if (p.layoutConfig !== undefined) assertJsonValue(p.layoutConfig, 'layoutConfig');
}

/**
 * workspace_state columns, with layout_config read as RAW text: drizzle's JSON
 * mode would throw on a corrupted value (and its error message would echo the
 * content). It is parsed here instead; unreadable JSON is reported, not thrown.
 */
function workspaceStateColumns() {
  const { workspaceState } = schema;
  return {
    selectedProjectId: workspaceState.selectedProjectId,
    activeSessionId: workspaceState.activeSessionId,
    layoutConfigRaw: sql<string | null>`${sql.identifier('layout_config')}`,
    updatedAt: workspaceState.updatedAt,
  };
}

interface RawWorkspaceStateRow {
  selectedProjectId: string | null;
  activeSessionId: string | null;
  layoutConfigRaw: string | null;
  updatedAt: number;
}

function toWorkspaceState(row: RawWorkspaceStateRow): WorkspaceState {
  let layoutConfig: JsonValue | null = null;
  let layoutConfigUnreadable = false;
  if (row.layoutConfigRaw !== null) {
    try {
      layoutConfig = JSON.parse(row.layoutConfigRaw) as JsonValue;
    } catch {
      layoutConfigUnreadable = true;
    }
  }
  return {
    selectedProjectId: row.selectedProjectId,
    activeSessionId: row.activeSessionId,
    layoutConfig,
    layoutConfigUnreadable,
    updatedAt: row.updatedAt,
  };
}

export function createWorkspaceStateRepository(getDb: DbAccessor): WorkspaceStateRepository {
  const { workspaceState } = schema;
  return {
    get() {
      const row = getDb()
        .select(workspaceStateColumns())
        .from(workspaceState)
        .where(eq(workspaceState.id, WORKSPACE_STATE_ID))
        .get();
      // updatedAt = 0 means "never persisted".
      return row
        ? toWorkspaceState(row)
        : { selectedProjectId: null, activeSessionId: null, layoutConfig: null, layoutConfigUnreadable: false, updatedAt: 0 };
    },
    update(patch) {
      assertWorkspaceStatePatch(patch);
      const updatedAt = Date.now();
      // Only fields present in the patch are written; layoutConfig null is stored as SQL NULL.
      const set: Partial<schema.NewWorkspaceStateRow> = { updatedAt };
      if (patch.selectedProjectId !== undefined) set.selectedProjectId = patch.selectedProjectId;
      if (patch.activeSessionId !== undefined) set.activeSessionId = patch.activeSessionId;
      if (patch.layoutConfig !== undefined) set.layoutConfig = patch.layoutConfig;
      const row = getDb()
        .insert(workspaceState)
        .values({ id: WORKSPACE_STATE_ID, ...set, updatedAt })
        .onConflictDoUpdate({ target: workspaceState.id, set })
        .returning(workspaceStateColumns())
        .get();
      return toWorkspaceState(row);
    },
  };
}
