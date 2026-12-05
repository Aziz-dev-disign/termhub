import type { JsonValue } from './types';

/**
 * Throws a TypeError unless `value` is a strict JSON value that round-trips
 * unchanged through JSON.stringify/parse: no undefined, functions, symbols,
 * bigint, NaN/Infinity, class instances (Date, Map...), sparse arrays or cycles.
 */
export function assertJsonValue(value: unknown, label = 'value'): asserts value is JsonValue {
  check(value, label, new Set());
}

function check(value: unknown, path: string, ancestors: Set<object>): void {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError(`${path} must be a finite number (got ${value})`);
    return;
  }
  if (typeof value !== 'object') {
    throw new TypeError(`${path} is not JSON-serializable (got ${typeof value})`);
  }
  if (ancestors.has(value)) throw new TypeError(`${path} contains a circular reference`);
  ancestors.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      if (!(i in value)) throw new TypeError(`${path}[${i}] is a hole in a sparse array`);
      check(value[i], `${path}[${i}]`, ancestors);
    }
  } else {
    const proto: unknown = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      throw new TypeError(`${path} must be a plain object (got ${value.constructor?.name ?? 'unknown'})`);
    }
    if (Object.getOwnPropertySymbols(value).length > 0) {
      throw new TypeError(`${path} has symbol keys, which are not JSON-serializable`);
    }
    for (const [key, child] of Object.entries(value)) {
      check(child, `${path}.${key}`, ancestors);
    }
  }
  ancestors.delete(value);
}
