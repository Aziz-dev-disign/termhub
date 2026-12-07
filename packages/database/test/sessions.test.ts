import path from 'node:path';
import type Database from 'better-sqlite3';
import { beforeEach, describe, expect, it } from 'vitest';
import type { TermHubDatabase } from '../src';
import { count, insertSession, makeTmpDir, openRaw, openTestDb } from './helpers';

let db: TermHubDatabase;
let raw: Database.Database;

beforeEach(() => {
  const file = path.join(makeTmpDir(), 'termhub.db');
  db = openTestDb(file);
  raw = openRaw(file);
  db.projects.create({ id: 'p1', name: 'One', path: '/dev/one' });
  db.projects.create({ id: 'p2', name: 'Two', path: '/dev/two' });
  db.projects.create({ id: 'p3', name: 'Three', path: '/dev/three' });
});

function setCreatedAt(id: string, createdAt: number): void {
  raw.prepare('UPDATE sessions SET created_at = ? WHERE id = ?').run(createdAt, id);
}

describe('sessions: listByProject', () => {
  it('returns the sessions of one project ordered by created_at ascending', () => {
    insertSession(raw, 'late', 'p1', { agentType: 'claude-code', status: 'detached' });
    insertSession(raw, 'early', 'p1');
    insertSession(raw, 'other', 'p2');
    setCreatedAt('late', 3_000);
    setCreatedAt('early', 1_000);
    raw.prepare("UPDATE sessions SET startup_config = NULL, last_active_at = 5000 WHERE id = 'early'").run();

    const list = db.sessions.listByProject('p1');
    expect(list.map((s) => s.id)).toEqual(['early', 'late']);
    expect(list[1]).toEqual({
      id: 'late',
      projectId: 'p1',
      name: 'Session late',
      agentType: 'claude-code',
      workingDirectory: '/tmp',
      tmuxSessionName: 'termhub-late',
      status: 'detached',
      startupConfig: { shell: '/bin/zsh' },
      startupConfigUnreadable: false,
      createdAt: 3_000,
      updatedAt: expect.any(Number) as number,
      lastActiveAt: null,
    });
    expect(list[0]).toMatchObject({ startupConfig: null, lastActiveAt: 5_000 });
    expect(db.sessions.listByProject('p3')).toEqual([]);
    expect(db.sessions.listByProject('unknown')).toEqual([]);
    expect(() => db.sessions.listByProject('')).toThrow(TypeError);
  });
});

describe('sessions: countsByProject', () => {
  it('counts total and live (running / detached) sessions per project, omitting empty projects', () => {
    insertSession(raw, 'a', 'p1', { status: 'running' });
    insertSession(raw, 'b', 'p1', { status: 'detached' });
    insertSession(raw, 'c', 'p1', { status: 'process_exited' });
    insertSession(raw, 'd', 'p1', { status: 'error' });
    insertSession(raw, 'e', 'p2', { status: 'recovery_required' });

    const counts = db.sessions.countsByProject();
    expect(counts).toBeInstanceOf(Map);
    expect(Object.fromEntries(counts)).toEqual({
      p1: { total: 4, live: 2 },
      p2: { total: 1, live: 0 },
    });
    expect(counts.has('p3')).toBe(false);
  });

  it('returns an empty map when there is no session', () => {
    expect(db.sessions.countsByProject().size).toBe(0);
  });
});

describe('sessions: deleteByProject', () => {
  it('deletes the metadata of one project (cascading), returns the count, then the project can be deleted', () => {
    insertSession(raw, 's1', 'p1');
    insertSession(raw, 's2', 'p1', { status: 'detached' });
    insertSession(raw, 'keep', 'p2');
    raw.prepare("INSERT INTO session_events (id, session_id, event_type, created_at) VALUES ('e1', 's1', 'x', 1)").run();
    raw.prepare("INSERT INTO session_events (id, session_id, event_type, created_at) VALUES ('e2', 'keep', 'x', 1)").run();
    raw.prepare("INSERT INTO agent_sessions (id, session_id, provider) VALUES ('a1', 's2', 'claude')").run();
    raw.prepare("INSERT INTO terminal_views (id, session_id) VALUES ('v1', 's1')").run();
    db.workspaceState.update({ selectedProjectId: 'p1', activeSessionId: 's2' });

    expect(() => db.projects.delete('p1')).toThrow();

    expect(db.sessions.deleteByProject('p1')).toBe(2);
    expect(raw.prepare('SELECT id FROM sessions').pluck().all()).toEqual(['keep']);
    expect(raw.prepare('SELECT id FROM session_events').pluck().all()).toEqual(['e2']);
    expect(count(raw, 'agent_sessions')).toBe(0);
    expect(count(raw, 'terminal_views')).toBe(0);
    expect(db.workspaceState.get()).toMatchObject({ selectedProjectId: 'p1', activeSessionId: null });

    expect(db.projects.delete('p1')).toBe(true);
    expect(db.workspaceState.get().selectedProjectId).toBeNull();
    expect(db.sessions.deleteByProject('p1')).toBe(0);
    expect(db.sessions.countsByProject().get('p2')).toEqual({ total: 1, live: 1 });
  });

  it('composes with transaction(): a failure rolls the session deletion back', () => {
    insertSession(raw, 's1', 'p1');
    expect(() =>
      db.transaction(() => {
        db.sessions.deleteByProject('p1');
        throw new Error('abort');
      }),
    ).toThrow('abort');
    expect(count(raw, 'sessions')).toBe(1);

    db.transaction(() => {
      db.sessions.deleteByProject('p1');
      db.projects.delete('p1');
    });
    expect(db.projects.get('p1')).toBeUndefined();
  });

  it('rejects an empty project id', () => {
    expect(() => db.sessions.deleteByProject('')).toThrow(TypeError);
  });
});
