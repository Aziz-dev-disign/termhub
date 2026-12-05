import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProjectPathConflictError, type NewProjectInput, type TermHubDatabase } from '../src';
import { count, insertSession, makeTmpDir, openRaw, openTestDb } from './helpers';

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

function input(id: string, overrides: Partial<NewProjectInput> = {}): NewProjectInput {
  return { id, name: `Project ${id}`, path: `/Users/me/dev/${id}`, ...overrides };
}

function sqliteCode(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (error) {
    return (error as { code?: string }).code;
  }
  return undefined;
}

describe('projects: create / get / findByPath', () => {
  it('creates a project with defaults and timestamps from Date.now()', () => {
    vi.useFakeTimers({ now: 1_000, toFake: ['Date'] });
    const created = db.projects.create(input('p1'));
    expect(created).toEqual({
      id: 'p1',
      name: 'Project p1',
      path: '/Users/me/dev/p1',
      color: null,
      icon: null,
      isFavorite: false,
      sortOrder: 0,
      createdAt: 1_000,
      updatedAt: 1_000,
    });
    expect(db.projects.get('p1')).toEqual(created);
    expect(db.projects.findByPath('/Users/me/dev/p1')).toEqual(created);
    expect(db.projects.get('nope')).toBeUndefined();
    expect(db.projects.findByPath('/nope')).toBeUndefined();
    expect(raw.prepare("SELECT is_favorite FROM projects WHERE id = 'p1'").pluck().get()).toBe(0);
  });

  it('stores optional color, icon and favorite flag', () => {
    const created = db.projects.create(input('p1', { color: '#00FF00', icon: 'rocket', isFavorite: true }));
    expect(created).toMatchObject({ color: '#00FF00', icon: 'rocket', isFavorite: true });
    expect(raw.prepare("SELECT is_favorite FROM projects WHERE id = 'p1'").pluck().get()).toBe(1);
  });

  it('assigns sort_order = max + 1 (0 for the first project, gaps respected)', () => {
    expect(db.projects.create(input('a')).sortOrder).toBe(0);
    expect(db.projects.create(input('b')).sortOrder).toBe(1);
    db.projects.update('b', { sortOrder: 10 });
    expect(db.projects.create(input('c')).sortOrder).toBe(11);
    db.projects.delete('c');
    db.projects.delete('b');
    expect(db.projects.create(input('d')).sortOrder).toBe(1);
  });

  it('throws ProjectPathConflictError on a duplicate path and inserts nothing', () => {
    db.projects.create(input('p1'));
    const attempt = () => db.projects.create(input('p2', { path: '/Users/me/dev/p1' }));
    expect(attempt).toThrow(ProjectPathConflictError);
    try {
      attempt();
    } catch (error) {
      expect((error as Error).name).toBe('ProjectPathConflictError');
      expect((error as { cause?: { code?: string } }).cause?.code).toBe('SQLITE_CONSTRAINT_UNIQUE');
    }
    expect(count(raw, 'projects')).toBe(1);
  });

  it('a duplicate id is NOT reported as a path conflict', () => {
    db.projects.create(input('p1'));
    const attempt = () => db.projects.create(input('p1', { path: '/elsewhere' }));
    expect(attempt).toThrow();
    expect(attempt).not.toThrow(ProjectPathConflictError);
    expect(sqliteCode(attempt)).toBe('SQLITE_CONSTRAINT_PRIMARYKEY');
  });

  it('rejects obviously invalid input with TypeError', () => {
    const bad: unknown[] = [
      null,
      'p1',
      { id: '', name: 'n', path: '/p' },
      { id: 'p1', name: '   ', path: '/p' },
      { id: 'p1', name: 'n', path: '' },
      { id: 'p1', name: 'n' },
      { id: 'p1', name: 'n', path: '/p', color: 3 },
      { id: 'p1', name: 'n', path: '/p', isFavorite: 'yes' },
      { id: 'p1', name: 'n', path: '/p', sortOrder: 3 },
    ];
    for (const value of bad) {
      expect(() => db.projects.create(value as NewProjectInput)).toThrow(TypeError);
    }
    expect(() => db.projects.get('')).toThrow(TypeError);
    expect(() => db.projects.findByPath('')).toThrow(TypeError);
    expect(() => db.projects.delete('')).toThrow(TypeError);
    expect(count(raw, 'projects')).toBe(0);
  });
});

describe('projects: list ordering', () => {
  it('orders favorites first, then sort_order, then name case-insensitively', () => {
    db.projects.create(input('1', { name: 'zeta' }));
    db.projects.create(input('2', { name: 'Alpha' }));
    db.projects.create(input('3', { name: 'beta', isFavorite: true }));
    db.projects.create(input('4', { name: 'Gamma', isFavorite: true }));
    db.projects.create(input('5', { name: 'delta' }));
    db.projects.create(input('6', { name: 'Charlie' }));
    // Same sort_order -> name decides (case-insensitive: "alpha" < "Bravo" < "charlie").
    db.projects.update('1', { sortOrder: 0, name: 'Bravo' });
    db.projects.update('2', { sortOrder: 0, name: 'alpha' });
    db.projects.update('6', { sortOrder: 0, name: 'charlie' });
    db.projects.update('4', { sortOrder: 0 });
    db.projects.update('3', { sortOrder: 5 });

    expect(db.projects.list().map((p) => [p.id, p.name, p.isFavorite, p.sortOrder])).toEqual([
      ['4', 'Gamma', true, 0],
      ['3', 'beta', true, 5],
      ['2', 'alpha', false, 0],
      ['1', 'Bravo', false, 0],
      ['6', 'charlie', false, 0],
      ['5', 'delta', false, 4],
    ]);
  });

  it('returns an empty list when there is no project', () => {
    expect(db.projects.list()).toEqual([]);
  });
});

describe('projects: update', () => {
  it('applies a partial patch: undefined = unchanged, null clears color/icon, bumps updated_at', () => {
    vi.useFakeTimers({ now: 1_000, toFake: ['Date'] });
    db.projects.create(input('p1', { color: '#111111', icon: 'folder' }));

    vi.setSystemTime(2_000);
    expect(db.projects.update('p1', { name: 'Renamed' })).toEqual({
      id: 'p1',
      name: 'Renamed',
      path: '/Users/me/dev/p1',
      color: '#111111',
      icon: 'folder',
      isFavorite: false,
      sortOrder: 0,
      createdAt: 1_000,
      updatedAt: 2_000,
    });

    vi.setSystemTime(3_000);
    expect(db.projects.update('p1', { color: null, isFavorite: true, icon: undefined })).toMatchObject({
      name: 'Renamed',
      color: null,
      icon: 'folder',
      isFavorite: true,
      updatedAt: 3_000,
    });

    vi.setSystemTime(4_000);
    expect(db.projects.update('p1', { icon: null, path: '/Users/me/dev/moved', sortOrder: 9 })).toMatchObject({
      icon: null,
      path: '/Users/me/dev/moved',
      sortOrder: 9,
      createdAt: 1_000,
      updatedAt: 4_000,
    });

    vi.setSystemTime(5_000);
    expect(db.projects.update('p1', {})).toMatchObject({ name: 'Renamed', updatedAt: 5_000 });
    expect(db.projects.get('p1')).toMatchObject({ updatedAt: 5_000, isFavorite: true });
  });

  it('returns undefined for a missing project', () => {
    expect(db.projects.update('ghost', { name: 'x' })).toBeUndefined();
    expect(count(raw, 'projects')).toBe(0);
  });

  it('throws ProjectPathConflictError when moving onto a registered path and changes nothing', () => {
    db.projects.create(input('p1'));
    const p2 = db.projects.create(input('p2'));
    expect(() => db.projects.update('p2', { path: '/Users/me/dev/p1', name: 'Clash' })).toThrow(
      ProjectPathConflictError,
    );
    expect(db.projects.get('p2')).toEqual(p2);
    // Re-setting its own path is not a conflict.
    expect(db.projects.update('p2', { path: p2.path })?.path).toBe(p2.path);
  });

  it('rejects invalid patches with TypeError', () => {
    db.projects.create(input('p1'));
    const bad: unknown[] = [
      null,
      [],
      { name: '' },
      { path: '  ' },
      { color: 1 },
      { icon: false },
      { isFavorite: 1 },
      { sortOrder: 1.5 },
      { sortOrder: Number.NaN },
      { id: 'other' },
      { createdAt: 1 },
    ];
    for (const patch of bad) {
      expect(() => db.projects.update('p1', patch as never)).toThrow(TypeError);
    }
    expect(() => db.projects.update('', { name: 'x' })).toThrow(TypeError);
  });
});

describe('projects: delete', () => {
  it('deletes a project without sessions and reports whether a row was deleted', () => {
    db.projects.create(input('p1'));
    expect(db.projects.delete('p1')).toBe(true);
    expect(db.projects.delete('p1')).toBe(false);
    expect(db.projects.get('p1')).toBeUndefined();
  });

  it('fails with the SQLite FK error while sessions reference the project, deleting nothing', () => {
    db.projects.create(input('p1'));
    insertSession(raw, 's1', 'p1');
    raw.prepare("INSERT INTO session_events (id, session_id, event_type, created_at) VALUES ('e1', 's1', 'x', 1)").run();

    expect(() => db.projects.delete('p1')).toThrow(Database.SqliteError);
    expect(() => db.projects.delete('p1')).toThrow(/FOREIGN KEY constraint failed/);
    // SQLite implements ON DELETE RESTRICT as an internal trigger: the extended code is
    // SQLITE_CONSTRAINT_TRIGGER, not SQLITE_CONSTRAINT_FOREIGNKEY (that one is for deferred/immediate
    // NO ACTION checks and inserts with a dangling parent).
    expect(sqliteCode(() => db.projects.delete('p1'))).toBe('SQLITE_CONSTRAINT_TRIGGER');
    expect(count(raw, 'projects')).toBe(1);
    expect(count(raw, 'sessions')).toBe(1);
    expect(count(raw, 'session_events')).toBe(1);
  });

  it('clears workspace_state.selected_project_id (ON DELETE SET NULL)', () => {
    db.projects.create(input('p1'));
    db.workspaceState.update({ selectedProjectId: 'p1' });
    db.projects.delete('p1');
    expect(db.workspaceState.get().selectedProjectId).toBeNull();
  });
});

describe('projects: persistence', () => {
  it('survives close and reopen', () => {
    db.projects.create(input('p1', { isFavorite: true, color: '#ABCDEF' }));
    const before = db.projects.list();
    db.close();
    const reopened = openTestDb(file);
    expect(reopened.projects.list()).toEqual(before);
  });
});
