import { asc, eq, isNotNull } from 'drizzle-orm';
import { assertJsonValue } from './json';
import { isNonEmptyString, rawColumn, readJsonText } from './raw-rows';
import type { DbAccessor } from './repositories';
import * as schema from './schema';
import type {
  AppearanceOverridesEntry,
  AppearanceOverridesRepository,
  AppearanceOverridesTarget,
  StoredAppearanceOverrides,
} from './types';

/**
 * Settings lot 2 — terminal appearance overrides of a project / session,
 * stored in the nullable `appearance_overrides` TEXT column of the row itself
 * (deleting the row deletes its overrides).
 *
 * This package does not know the appearance schema: values are opaque JSON
 * here and validated by Main. A stored value that is not readable JSON is
 * reported as `unreadable` (never thrown, never echoed).
 */

function table(target: AppearanceOverridesTarget) {
  return target === 'project' ? schema.projects : schema.sessions;
}

function assertTarget(target: unknown): asserts target is AppearanceOverridesTarget {
  if (target !== 'project' && target !== 'session') throw new TypeError('Appearance overrides target must be project or session');
}

function assertId(id: unknown): asserts id is string {
  if (typeof id !== 'string' || id.trim().length === 0) throw new TypeError('Row id must be a non-empty string');
}

function toStored(raw: unknown): StoredAppearanceOverrides {
  const read = readJsonText(raw);
  return read.ok ? { value: read.value, unreadable: false } : { value: null, unreadable: true };
}

export function createAppearanceOverridesRepository(getDb: DbAccessor): AppearanceOverridesRepository {
  const columns = { id: rawColumn('id'), overrides: rawColumn('appearance_overrides') };
  return {
    get(target, id) {
      assertTarget(target);
      assertId(id);
      const t = table(target);
      const row = getDb().select(columns).from(t).where(eq(t.id, id)).get();
      return row ? toStored(row.overrides) : null;
    },
    set(target, id, value) {
      assertTarget(target);
      assertId(id);
      if (value !== null) assertJsonValue(value, 'Appearance overrides');
      const t = table(target);
      // Plain TEXT column: SQL NULL = no overrides. updated_at is left alone
      // (appearance is not project/session metadata: no reordering).
      const text = value === null ? null : JSON.stringify(value);
      return getDb().update(t).set({ appearanceOverrides: text }).where(eq(t.id, id)).run().changes > 0;
    },
    list(target) {
      assertTarget(target);
      const t = table(target);
      const rows = getDb().select(columns).from(t).where(isNotNull(t.appearanceOverrides)).orderBy(asc(t.id)).all();
      const result: AppearanceOverridesEntry[] = [];
      for (const row of rows) {
        if (!isNonEmptyString(row.id)) continue;
        result.push({ id: row.id, ...toStored(row.overrides) });
      }
      return result;
    },
  };
}
