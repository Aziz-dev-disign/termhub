import { sql, type SQL } from 'drizzle-orm';
import type { JsonValue } from './types';

/**
 * Phase 8 — reading rows of a possibly partially corrupted database.
 *
 * Every column is selected as RAW driver value (`unknown`): drizzle's JSON
 * mode would throw on invalid JSON (and its message would echo the content),
 * and SQLite's flexible typing means a column may hold any type. Rows are
 * then validated field by field; a row that cannot be mapped is skipped by
 * the caller (never deleted, never rewritten). Nothing here logs or throws
 * with row contents.
 */

/** `"column"` as a raw, unmapped value. Only for single-table queries (no joins). */
export function rawColumn(name: string): SQL<unknown> {
  return sql<unknown>`${sql.identifier(name)}`;
}

/** Builds a raw selection `{ key: "column" }` from a `{ key: column name }` map. */
export function rawColumns<K extends string>(columns: Record<K, string>): Record<K, SQL<unknown>> {
  const out = {} as Record<K, SQL<unknown>>;
  for (const key of Object.keys(columns) as K[]) out[key] = rawColumn(columns[key]);
  return out;
}

export type RawRow<K extends string> = Record<K, unknown>;

export type JsonRead = { ok: true; value: JsonValue | null } | { ok: false };

/** SQL NULL -> `null`; valid JSON text -> its value; anything else -> unreadable. */
export function readJsonText(raw: unknown): JsonRead {
  if (raw === null || raw === undefined) return { ok: true, value: null };
  if (typeof raw !== 'string') return { ok: false };
  try {
    return { ok: true, value: JSON.parse(raw) as JsonValue };
  } catch {
    return { ok: false };
  }
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export function isTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function isNullableTimestamp(value: unknown): value is number | null {
  return value === null || isTimestamp(value);
}

export function isOneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value);
}

export function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

export function isSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

/**
 * A row this repository just wrote must be readable; otherwise fail loudly.
 * The message names the table only (never row contents).
 */
export function requireMapped<T>(record: T | null, what: string): T {
  if (record === null) throw new Error(`The ${what} row written could not be read back`);
  return record;
}

/** Identifying value of an unreadable row: a plain non-empty string, else null. */
export function identifyingString(value: unknown): string | null {
  return isNonEmptyString(value) ? value : null;
}

/** Maps rows, skipping (and counting) those `map` rejects with null. */
export function mapRows<R, T>(rows: readonly R[], map: (row: R) => T | null): { records: T[]; unreadable: number } {
  const records: T[] = [];
  let unreadable = 0;
  for (const row of rows) {
    const record = map(row);
    if (record === null) unreadable += 1;
    else records.push(record);
  }
  return { records, unreadable };
}
