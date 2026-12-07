import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { TermHubDatabase } from '../src';
import { count, insertProject, insertSession, makeTmpDir, openRaw, openTestDb } from './helpers';

/**
 * Phase 8 (review fix) — unreadable rows still hold their unique key: they
 * are reported as key holders, listed (identifying values only) and deletable
 * one by one, only while unreadable.
 */

let db: TermHubDatabase;
let raw: Database.Database;

beforeEach(() => {
  const file = path.join(makeTmpDir(), 'termhub.db');
  db = openTestDb(file);
  raw = openRaw(file);
  insertProject(raw, 'p1');
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** Writes with CHECK constraints disabled (simulates corruption / a foreign writer). */
function corrupt(sql: string, ...params: unknown[]): void {
  raw.pragma('ignore_check_constraints = ON');
  try {
    raw.prepare(sql).run(...params);
  } finally {
    raw.pragma('ignore_check_constraints = OFF');
  }
}

describe('sessions', () => {
  beforeEach(() => {
    insertSession(raw, 'good', 'p1');
    insertSession(raw, 'bad', 'p1');
    corrupt("UPDATE sessions SET status = 'zombie' WHERE id = ?", 'bad');
  });

  it('tmuxNameHolder: none / readable / unreadable', () => {
    expect(db.sessions.tmuxNameHolder('termhub-none')).toBe('none');
    expect(db.sessions.tmuxNameHolder('termhub-good')).toBe('readable');
    expect(db.sessions.tmuxNameHolder('termhub-bad')).toBe('unreadable');
  });

  it('listUnreadable: identifying values only, non-strings reported as null; readable rows excluded', () => {
    insertSession(raw, 'bad2', 'p1');
    corrupt('UPDATE sessions SET created_at = ?, working_directory = ? WHERE id = ?', 'x', Buffer.from([1]), 'bad2');
    // An unreadable startup_config keeps the row readable: not listed.
    insertSession(raw, 'cfg', 'p1');
    corrupt('UPDATE sessions SET startup_config = ? WHERE id = ?', '{not json', 'cfg');

    expect(db.sessions.listUnreadable()).toEqual([
      { id: 'bad', tmuxSessionName: 'termhub-bad', workingDirectory: '/tmp', projectId: 'p1' },
      { id: 'bad2', tmuxSessionName: 'termhub-bad2', workingDirectory: null, projectId: 'p1' },
    ]);
  });

  it('deleteUnreadable: only an existing unreadable row; cascades to events and agent rows', () => {
    raw.prepare("INSERT INTO session_events (id, session_id, event_type, created_at) VALUES ('e1', 'bad', 'created', 1)").run();
    raw.prepare("INSERT INTO agent_sessions (id, session_id, provider) VALUES ('a1', 'bad', 'codex')").run();

    expect(db.sessions.deleteUnreadable('good')).toBe(false);
    expect(db.sessions.deleteUnreadable('missing')).toBe(false);
    expect(db.sessions.getById('good')).not.toBeNull();

    expect(db.sessions.deleteUnreadable('bad')).toBe(true);
    expect(count(raw, 'sessions')).toBe(1);
    expect(count(raw, 'session_events')).toBe(0);
    expect(count(raw, 'agent_sessions')).toBe(0);
    expect(db.sessions.tmuxNameHolder('termhub-bad')).toBe('none');
    expect(db.sessions.deleteUnreadable('bad')).toBe(false);
  });

  it('a row repaired since the listing is no longer deleted as unreadable', () => {
    expect(db.sessions.listUnreadable().map((r) => r.id)).toEqual(['bad']);
    raw.prepare("UPDATE sessions SET status = 'detached' WHERE id = ?").run('bad');
    expect(db.sessions.deleteUnreadable('bad')).toBe(false);
    expect(db.sessions.getById('bad')).not.toBeNull();
  });
});

describe('projects', () => {
  beforeEach(() => {
    insertProject(raw, 'bad', '/tmp/projects/bad');
    corrupt('UPDATE projects SET is_favorite = 7 WHERE id = ?', 'bad');
  });

  it('pathHolder: none / readable / unreadable', () => {
    expect(db.projects.pathHolder('/tmp/projects/none')).toBe('none');
    expect(db.projects.pathHolder('/tmp/projects/p1')).toBe('readable');
    expect(db.projects.pathHolder('/tmp/projects/bad')).toBe('unreadable');
  });

  it('listUnreadable counts every referencing session row (readable or not)', () => {
    insertSession(raw, 's1', 'bad');
    insertSession(raw, 's2', 'bad');
    corrupt("UPDATE sessions SET status = 'zombie' WHERE id = ?", 's2');
    expect(db.projects.listUnreadable()).toEqual([{ id: 'bad', path: '/tmp/projects/bad', referencingSessions: 2 }]);
  });

  it('deleteUnreadable: refused while referenced, refused when readable, then deleted', () => {
    insertSession(raw, 's1', 'bad');
    expect(db.projects.deleteUnreadable('bad')).toEqual({ status: 'referenced', referencingSessions: 1 });
    expect(db.projects.deleteUnreadable('p1')).toEqual({ status: 'not-unreadable' });
    expect(db.projects.deleteUnreadable('missing')).toEqual({ status: 'not-unreadable' });
    expect(count(raw, 'projects')).toBe(2);

    raw.prepare('DELETE FROM sessions WHERE id = ?').run('s1');
    expect(db.projects.deleteUnreadable('bad')).toEqual({ status: 'deleted' });
    expect(db.projects.pathHolder('/tmp/projects/bad')).toBe('none');
    expect(count(raw, 'projects')).toBe(1);
  });
});

describe('projects.create (sort_order, atomic read-back)', () => {
  it('a corrupted non-integer sort_order does not poison later inserts', () => {
    corrupt('UPDATE projects SET sort_order = 1.5 WHERE id = ?', 'p1');
    const a = db.projects.create({ id: 'a', name: 'A', path: '/tmp/a' });
    const b = db.projects.create({ id: 'b', name: 'B', path: '/tmp/b' });
    expect(a.sortOrder).toBe(0);
    expect(b.sortOrder).toBe(1);
    // The corrupted row is left as it was.
    expect(raw.prepare('SELECT sort_order FROM projects WHERE id = ?').pluck().get('p1')).toBe(1.5);
    expect(db.projects.list().map((p) => p.id)).toEqual(['a', 'b']);
  });

  it('valid integer sort_orders still give max + 1', () => {
    raw.prepare('UPDATE projects SET sort_order = 4 WHERE id = ?').run('p1');
    expect(db.projects.create({ id: 'a', name: 'A', path: '/tmp/a' }).sortOrder).toBe(5);
  });

  it('a row that cannot be read back is rolled back (never persisted invisible)', () => {
    vi.spyOn(Date, 'now').mockReturnValue(-1);
    expect(() => db.projects.create({ id: 'a', name: 'A', path: '/tmp/a' })).toThrow(
      'The project row written could not be read back',
    );
    vi.restoreAllMocks();
    expect(count(raw, 'projects')).toBe(1);
    expect(db.projects.pathHolder('/tmp/a')).toBe('none');
    expect(db.projects.create({ id: 'a', name: 'A', path: '/tmp/a' }).id).toBe('a');
  });
});
