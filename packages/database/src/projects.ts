import { asc, desc, eq, sql } from 'drizzle-orm';
import {
  isNonEmptyString,
  isNullableString,
  isSafeInteger,
  isTimestamp,
  mapRows,
  rawColumns,
  type RawRow,
} from './raw-rows';
import type { DbAccessor } from './repositories';
import * as schema from './schema';
import {
  ProjectPathConflictError,
  type NewProjectInput,
  type ProjectPatch,
  type ProjectRecord,
  type ProjectsRepository,
} from './types';

const NEW_PROJECT_KEYS = new Set<string>(['id', 'name', 'path', 'color', 'icon', 'isFavorite']);
const PATCH_KEYS = new Set<string>(['name', 'path', 'color', 'icon', 'isFavorite', 'sortOrder']);

/** better-sqlite3 extended result code for a UNIQUE index violation (projects.path is the only one). */
const SQLITE_CONSTRAINT_UNIQUE = 'SQLITE_CONSTRAINT_UNIQUE';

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

function assertOptionalNullableString(value: unknown, label: string): void {
  if (value === undefined || value === null) return;
  if (typeof value !== 'string') throw new TypeError(`${label} must be a string or null`);
}

function assertOptionalBoolean(value: unknown, label: string): void {
  if (value !== undefined && typeof value !== 'boolean') throw new TypeError(`${label} must be a boolean`);
}

function assertNewProjectInput(input: unknown): asserts input is NewProjectInput {
  assertObject(input, 'New project input');
  assertKnownKeys(input, NEW_PROJECT_KEYS, 'project');
  assertNonEmptyString(input.id, 'Project id');
  assertNonEmptyString(input.name, 'Project name');
  assertNonEmptyString(input.path, 'Project path');
  assertOptionalNullableString(input.color, 'Project color');
  assertOptionalNullableString(input.icon, 'Project icon');
  assertOptionalBoolean(input.isFavorite, 'Project isFavorite');
}

function assertProjectPatch(patch: unknown): asserts patch is ProjectPatch {
  assertObject(patch, 'Project patch');
  assertKnownKeys(patch, PATCH_KEYS, 'project');
  if (patch.name !== undefined) assertNonEmptyString(patch.name, 'Project name');
  if (patch.path !== undefined) assertNonEmptyString(patch.path, 'Project path');
  assertOptionalNullableString(patch.color, 'Project color');
  assertOptionalNullableString(patch.icon, 'Project icon');
  assertOptionalBoolean(patch.isFavorite, 'Project isFavorite');
  if (patch.sortOrder !== undefined && !Number.isSafeInteger(patch.sortOrder)) {
    throw new TypeError('Project sortOrder must be a safe integer');
  }
}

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

/** Runs a write; a UNIQUE violation (only possible on projects.path) becomes ProjectPathConflictError. */
function withPathConflict<T>(path: string, write: () => T): T {
  try {
    return write();
  } catch (error) {
    if (sqliteErrorCode(error) === SQLITE_CONSTRAINT_UNIQUE) {
      throw new ProjectPathConflictError(`A project is already registered for path "${path}"`, { cause: error });
    }
    throw error;
  }
}

const PROJECT_COLUMNS = rawColumns({
  id: 'id',
  name: 'name',
  path: 'path',
  color: 'color',
  icon: 'icon',
  isFavorite: 'is_favorite',
  sortOrder: 'sort_order',
  createdAt: 'created_at',
  updatedAt: 'updated_at',
});
type RawProjectRow = RawRow<keyof typeof PROJECT_COLUMNS>;

/**
 * null when the row cannot be mapped (Phase 8, partially corrupted database):
 * the project is invisible (list skips it, get/findByPath return undefined)
 * and is never deleted or rewritten automatically.
 */
function toProjectRecord(row: RawProjectRow): ProjectRecord | null {
  if (
    !isNonEmptyString(row.id) ||
    !isNonEmptyString(row.name) ||
    !isNonEmptyString(row.path) ||
    !isNullableString(row.color) ||
    !isNullableString(row.icon) ||
    (row.isFavorite !== 0 && row.isFavorite !== 1) ||
    !isSafeInteger(row.sortOrder) ||
    !isTimestamp(row.createdAt) ||
    !isTimestamp(row.updatedAt)
  ) {
    return null;
  }
  return {
    id: row.id,
    name: row.name,
    path: row.path,
    color: row.color,
    icon: row.icon,
    isFavorite: row.isFavorite === 1,
    sortOrder: row.sortOrder,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function requireMapped(record: ProjectRecord | null): ProjectRecord {
  if (record === null) throw new Error('The project row written could not be read back');
  return record;
}

export function createProjectsRepository(getDb: DbAccessor): ProjectsRepository {
  const { projects } = schema;
  return {
    list() {
      const rows = getDb()
        .select(PROJECT_COLUMNS)
        .from(projects)
        .orderBy(desc(projects.isFavorite), asc(projects.sortOrder), sql`${projects.name} COLLATE NOCASE`, asc(projects.id))
        .all();
      return mapRows(rows, toProjectRecord).records;
    },
    get(id) {
      assertNonEmptyString(id, 'Project id');
      const row = getDb().select(PROJECT_COLUMNS).from(projects).where(eq(projects.id, id)).get();
      return (row && toProjectRecord(row)) ?? undefined;
    },
    findByPath(path) {
      assertNonEmptyString(path, 'Project path');
      const row = getDb().select(PROJECT_COLUMNS).from(projects).where(eq(projects.path, path)).get();
      return (row && toProjectRecord(row)) ?? undefined;
    },
    create(input) {
      assertNewProjectInput(input);
      const now = Date.now();
      const db = getDb();
      // sort_order is computed inside the INSERT itself: atomic, no read-then-write race.
      const row = withPathConflict(input.path, () =>
        db
          .insert(projects)
          .values({
            id: input.id,
            name: input.name,
            path: input.path,
            color: input.color ?? null,
            icon: input.icon ?? null,
            isFavorite: input.isFavorite ?? false,
            sortOrder: sql`(SELECT coalesce(max(${projects.sortOrder}), -1) + 1 FROM ${projects})`,
            createdAt: now,
            updatedAt: now,
          })
          .returning(PROJECT_COLUMNS)
          .get(),
      );
      return requireMapped(toProjectRecord(row));
    },
    update(id, patch) {
      assertNonEmptyString(id, 'Project id');
      assertProjectPatch(patch);
      // undefined = unchanged; null clears color / icon.
      const set: Partial<schema.NewProjectRow> = { updatedAt: Date.now() };
      if (patch.name !== undefined) set.name = patch.name;
      if (patch.path !== undefined) set.path = patch.path;
      if (patch.color !== undefined) set.color = patch.color;
      if (patch.icon !== undefined) set.icon = patch.icon;
      if (patch.isFavorite !== undefined) set.isFavorite = patch.isFavorite;
      if (patch.sortOrder !== undefined) set.sortOrder = patch.sortOrder;
      const db = getDb();
      // An unreadable row is invisible: never rewritten (as if it did not exist).
      const existing = db.select(PROJECT_COLUMNS).from(projects).where(eq(projects.id, id)).get();
      if (!existing || toProjectRecord(existing) === null) return undefined;
      const row = withPathConflict(patch.path ?? '', () =>
        db.update(projects).set(set).where(eq(projects.id, id)).returning(PROJECT_COLUMNS).get(),
      );
      return row ? requireMapped(toProjectRecord(row)) : undefined;
    },
    delete(id) {
      assertNonEmptyString(id, 'Project id');
      // Not caught on purpose: with sessions still referencing the project, SQLite raises
      // SQLITE_CONSTRAINT_FOREIGNKEY (ON DELETE RESTRICT) and nothing is deleted.
      return getDb().delete(projects).where(eq(projects.id, id)).run().changes > 0;
    },
  };
}
