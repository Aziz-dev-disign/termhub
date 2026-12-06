import path from 'node:path';
import { beforeEach, describe, expect, it, vi, afterEach } from 'vitest';
import type Database from 'better-sqlite3';
import { MAX_PREFERENCE_KEY_LENGTH, type JsonValue, type TermHubDatabase } from '../src';
import { count, insertProject, insertSession, makeTmpDir, openRaw, openTestDb } from './helpers';

let file: string;
let db: TermHubDatabase;
let raw: Database.Database;

beforeEach(() => {
  file = path.join(makeTmpDir(), 'termhub.db');
  db = openTestDb(file);
  raw = openRaw(file);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('preferences', () => {
  it('supports get / set / list / delete', () => {
    expect(db.preferences.get('theme')).toBeUndefined();
    expect(db.preferences.list()).toEqual([]);

    vi.useFakeTimers({ now: 1_000, toFake: ['Date'] });
    expect(db.preferences.set('theme', 'dark')).toEqual({ key: 'theme', value: 'dark', updatedAt: 1_000 });
    vi.setSystemTime(2_000);
    db.preferences.set('font.size', 13);
    vi.setSystemTime(3_000);
    expect(db.preferences.set('theme', 'light')).toEqual({ key: 'theme', value: 'light', updatedAt: 3_000 });

    expect(db.preferences.get('theme')).toEqual({ key: 'theme', value: 'light', updatedAt: 3_000 });
    expect(db.preferences.list()).toEqual([
      { key: 'font.size', value: 13, updatedAt: 2_000 },
      { key: 'theme', value: 'light', updatedAt: 3_000 },
    ]);

    expect(db.preferences.delete('theme')).toBe(true);
    expect(db.preferences.delete('theme')).toBe(false);
    expect(db.preferences.get('theme')).toBeUndefined();
  });

  it('round-trips every JSON value shape, including JSON null', () => {
    const values: JsonValue[] = [
      null,
      true,
      false,
      0,
      -1.5,
      '',
      'héllo "quoted" ✓',
      [],
      [1, 'two', null, [3]],
      {},
      { nested: { list: [1, { deep: null }], flag: false }, 'key with spaces': 'ok' },
    ];
    values.forEach((value, i) => db.preferences.set(`k${i}`, value));
    values.forEach((value, i) => expect(db.preferences.get(`k${i}`)?.value).toEqual(value));

    // Stored as JSON text: JSON null is the text 'null', never SQL NULL.
    expect(raw.prepare("SELECT value FROM preferences WHERE key = 'k0'").pluck().get()).toBe('null');
    expect(raw.prepare("SELECT value FROM preferences WHERE key = 'k8'").pluck().get()).toBe('[1,"two",null,[3]]');

    // Persists across reopen.
    db.close();
    const reopened = openTestDb(file);
    values.forEach((value, i) => expect(reopened.preferences.get(`k${i}`)?.value).toEqual(value));
  });

  it('rejects non-JSON values with TypeError and writes nothing', () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    const invalid: unknown[] = [
      undefined,
      () => 1,
      Symbol('s'),
      10n,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      new Date(),
      new Map(),
      { a: undefined },
      { a: { b: Number.NaN } },
      [1, () => 2],
      // eslint-disable-next-line no-sparse-arrays
      [1, , 3],
      circular,
    ];
    for (const value of invalid) {
      expect(() => db.preferences.set('bad', value as JsonValue)).toThrow(TypeError);
    }
    expect(count(raw, 'preferences')).toBe(0);
  });

  it('validates keys', () => {
    for (const key of ['', '   ', 'x'.repeat(MAX_PREFERENCE_KEY_LENGTH + 1)]) {
      expect(() => db.preferences.set(key, 1)).toThrow(TypeError);
      expect(() => db.preferences.get(key)).toThrow(TypeError);
      expect(() => db.preferences.delete(key)).toThrow(TypeError);
    }
    expect(() => db.preferences.set(42 as unknown as string, 1)).toThrow(TypeError);
    const longest = 'x'.repeat(MAX_PREFERENCE_KEY_LENGTH);
    db.preferences.set(longest, 1);
    expect(db.preferences.get(longest)?.value).toBe(1);
  });
});

describe('workspaceState', () => {
  it('returns an all-null default before anything is persisted', () => {
    expect(db.workspaceState.get()).toEqual({
      selectedProjectId: null,
      activeSessionId: null,
      layoutConfig: null,
      layoutConfigUnreadable: false,
      updatedAt: 0,
    });
    expect(count(raw, 'workspace_state')).toBe(0);
  });

  it('creates the singleton row and applies partial updates', () => {
    insertProject(raw, 'p1');
    insertSession(raw, 's1', 'p1');

    vi.useFakeTimers({ now: 5_000, toFake: ['Date'] });
    expect(db.workspaceState.update({ selectedProjectId: 'p1' })).toEqual({
      selectedProjectId: 'p1',
      activeSessionId: null,
      layoutConfig: null,
      layoutConfigUnreadable: false,
      updatedAt: 5_000,
    });

    vi.setSystemTime(6_000);
    const layout = { panes: [{ sessionId: 's1', size: 0.5 }], orientation: 'vertical' };
    expect(db.workspaceState.update({ activeSessionId: 's1', layoutConfig: layout })).toEqual({
      selectedProjectId: 'p1',
      activeSessionId: 's1',
      layoutConfig: layout,
      layoutConfigUnreadable: false,
      updatedAt: 6_000,
    });

    vi.setSystemTime(7_000);
    // undefined fields are left untouched; explicit null clears.
    expect(db.workspaceState.update({ selectedProjectId: undefined, layoutConfig: null })).toEqual({
      selectedProjectId: 'p1',
      activeSessionId: 's1',
      layoutConfig: null,
      layoutConfigUnreadable: false,
      updatedAt: 7_000,
    });
    expect(db.workspaceState.get()).toEqual({
      selectedProjectId: 'p1',
      activeSessionId: 's1',
      layoutConfig: null,
      layoutConfigUnreadable: false,
      updatedAt: 7_000,
    });
    expect(raw.prepare('SELECT id FROM workspace_state').pluck().all()).toEqual([1]);
  });

  it('rejects invalid patches', () => {
    expect(() => db.workspaceState.update({ layoutConfig: Number.NaN })).toThrow(TypeError);
    expect(() => db.workspaceState.update({ selectedProjectId: '' })).toThrow(TypeError);
    expect(() => db.workspaceState.update({ bogus: 1 } as never)).toThrow(TypeError);
    expect(() => db.workspaceState.update(null as never)).toThrow(TypeError);
    expect(count(raw, 'workspace_state')).toBe(0);
  });
});

describe('transaction()', () => {
  it('commits and returns the callback result', () => {
    const result = db.transaction(() => {
      db.preferences.set('a', 1);
      db.preferences.set('b', 2);
      return 'done';
    });
    expect(result).toBe('done');
    expect(db.preferences.list().map((p) => p.key)).toEqual(['a', 'b']);
  });

  it('rolls back every write if the callback throws', () => {
    db.preferences.set('existing', 'before');
    expect(() =>
      db.transaction(() => {
        db.preferences.set('existing', 'after');
        db.preferences.set('new', true);
        db.workspaceState.update({ layoutConfig: { x: 1 } });
        throw new Error('boom');
      }),
    ).toThrow('boom');
    expect(db.preferences.get('existing')?.value).toBe('before');
    expect(db.preferences.get('new')).toBeUndefined();
    expect(count(raw, 'workspace_state')).toBe(0);
  });

  it('rolls back when a constraint fails mid-transaction', () => {
    expect(() =>
      db.transaction(() => {
        db.preferences.set('a', 1);
        db.workspaceState.update({ selectedProjectId: 'missing' });
      }),
    ).toThrow(/FOREIGN KEY/);
    expect(db.preferences.get('a')).toBeUndefined();
  });
});
