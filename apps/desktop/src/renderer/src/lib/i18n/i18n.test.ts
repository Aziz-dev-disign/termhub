import { describe, expect, it } from 'vitest';

import { formatRelative } from './format';
import { MESSAGES } from './messages';
import { enPlural, frPlural } from './plural';

/** Every leaf of `a` exists in `b` with the same kind (string / function / object). */
function sameShape(a: unknown, b: unknown, path = ''): string[] {
  if (typeof a !== typeof b) return [path || '(root)'];
  if (typeof a !== 'object' || a === null || b === null) return [];
  const ka = Object.keys(a as object);
  const kb = Object.keys(b as object);
  const missing = ka.filter((k) => !kb.includes(k)).map((k) => `${path}.${k} (missing)`);
  const extra = kb.filter((k) => !ka.includes(k)).map((k) => `${path}.${k} (extra)`);
  const nested = ka.filter((k) => kb.includes(k)).flatMap((k) => sameShape((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`));
  return [...missing, ...extra, ...nested];
}

/** Leaves that are empty strings (forgotten translations). */
function emptyLeaves(value: unknown, path = ''): string[] {
  if (typeof value === 'string') return value.trim() === '' ? [path] : [];
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([k, v]) => emptyLeaves(v, `${path}.${k}`));
}

describe('i18n catalogs', () => {
  it('French has exactly the shape of English', () => {
    expect(sameShape(MESSAGES.en, MESSAGES.fr)).toEqual([]);
  });

  it('no empty message', () => {
    expect(emptyLeaves(MESSAGES.en)).toEqual([]);
    expect(emptyLeaves(MESSAGES.fr)).toEqual([]);
  });

  it('plural rules', () => {
    expect(enPlural(0, 'session', 'sessions')).toBe('sessions');
    expect(enPlural(1, 'session', 'sessions')).toBe('session');
    expect(frPlural(0, 'session', 'sessions')).toBe('session');
    expect(frPlural(1, 'session', 'sessions')).toBe('session');
    expect(frPlural(2, 'session', 'sessions')).toBe('sessions');
  });

  it('relative times', () => {
    expect(formatRelative('en', -5_000)).toBe('now');
    expect(formatRelative('en', -3 * 60_000)).toBe('3 minutes ago');
    expect(formatRelative('fr', -3 * 60_000)).toBe('il y a 3 minutes');
  });
});
