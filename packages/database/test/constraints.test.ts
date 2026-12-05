import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type Database from 'better-sqlite3';
import type { TermHubDatabase } from '../src';
import { count, insertProject, insertSession, makeTmpDir, openRaw, openTestDb } from './helpers';

let db: TermHubDatabase;
let raw: Database.Database;

beforeEach(() => {
  const file = path.join(makeTmpDir(), 'termhub.db');
  db = openTestDb(file);
  raw = openRaw(file);
});

function insertChildren(sessionId: string): void {
  raw.prepare('INSERT INTO agent_sessions (id, session_id, provider) VALUES (?, ?, ?)').run(`a-${sessionId}`, sessionId, 'claude');
  raw
    .prepare('INSERT INTO terminal_views (id, session_id, view_config) VALUES (?, ?, ?)')
    .run(`v-${sessionId}`, sessionId, JSON.stringify({ split: 'h' }));
  raw
    .prepare('INSERT INTO session_events (id, session_id, event_type, created_at) VALUES (?, ?, ?, ?)')
    .run(`e-${sessionId}`, sessionId, 'created', Date.now());
}

describe('foreign keys', () => {
  it('rejects a session whose project does not exist', () => {
    expect(() => insertSession(raw, 's1', 'missing-project')).toThrow(/FOREIGN KEY constraint failed/);
  });

  it('RESTRICT: refuses to delete a project that still has sessions', () => {
    insertProject(raw, 'p1');
    insertSession(raw, 's1', 'p1');
    expect(() => raw.prepare('DELETE FROM projects WHERE id = ?').run('p1')).toThrow(/FOREIGN KEY constraint failed/);
    expect(count(raw, 'projects')).toBe(1);

    raw.prepare('DELETE FROM sessions WHERE id = ?').run('s1');
    raw.prepare('DELETE FROM projects WHERE id = ?').run('p1');
    expect(count(raw, 'projects')).toBe(0);
  });

  it('CASCADE: deleting a session removes its agent_sessions, terminal_views and session_events only', () => {
    insertProject(raw, 'p1');
    insertSession(raw, 's1', 'p1');
    insertSession(raw, 's2', 'p1');
    insertChildren('s1');
    insertChildren('s2');

    raw.prepare('DELETE FROM sessions WHERE id = ?').run('s1');
    for (const table of ['agent_sessions', 'terminal_views', 'session_events']) {
      expect(raw.prepare(`SELECT session_id FROM ${table}`).pluck().all()).toEqual(['s2']);
    }
  });

  it('rejects children of an unknown session', () => {
    expect(() => insertChildren('missing')).toThrow(/FOREIGN KEY constraint failed/);
  });

  it('SET NULL: deleting the selected project / active session clears workspace_state', () => {
    insertProject(raw, 'p1');
    insertProject(raw, 'p2');
    insertSession(raw, 's1', 'p2');
    db.workspaceState.update({ selectedProjectId: 'p1', activeSessionId: 's1', layoutConfig: { a: 1 } });

    raw.prepare('DELETE FROM projects WHERE id = ?').run('p1');
    expect(db.workspaceState.get()).toMatchObject({ selectedProjectId: null, activeSessionId: 's1' });

    raw.prepare('DELETE FROM sessions WHERE id = ?').run('s1');
    expect(db.workspaceState.get()).toMatchObject({ selectedProjectId: null, activeSessionId: null, layoutConfig: { a: 1 } });
  });

  it('the TermHub connection itself enforces foreign keys', () => {
    expect(() => db.workspaceState.update({ selectedProjectId: 'unknown' })).toThrow(/FOREIGN KEY constraint failed/);
    expect(() => db.workspaceState.update({ activeSessionId: 'unknown' })).toThrow(/FOREIGN KEY constraint failed/);
  });
});

describe('CHECK and UNIQUE constraints', () => {
  beforeEach(() => insertProject(raw, 'p1'));

  it('accepts every documented agent_type and status', () => {
    const agentTypes = ['claude-code', 'codex', 'shell'];
    const statuses = ['running', 'detached', 'process_exited', 'recovery_required', 'error'];
    agentTypes.forEach((agentType, i) => insertSession(raw, `a${i}`, 'p1', { agentType }));
    statuses.forEach((status, i) => insertSession(raw, `s${i}`, 'p1', { status }));
    expect(count(raw, 'sessions')).toBe(agentTypes.length + statuses.length);
  });

  it('rejects an unknown session status', () => {
    expect(() => insertSession(raw, 's1', 'p1', { status: 'sleeping' })).toThrow(/CHECK constraint failed: sessions_status_check/);
  });

  it('rejects an unknown agent_type', () => {
    expect(() => insertSession(raw, 's1', 'p1', { agentType: 'gemini' })).toThrow(
      /CHECK constraint failed: sessions_agent_type_check/,
    );
  });

  it('workspace_state is a singleton (id must be 1)', () => {
    expect(() => raw.prepare('INSERT INTO workspace_state (id, updated_at) VALUES (2, 0)').run()).toThrow(
      /CHECK constraint failed: workspace_state_singleton_check/,
    );
    raw.prepare('INSERT INTO workspace_state (id, updated_at) VALUES (1, 0)').run();
    expect(count(raw, 'workspace_state')).toBe(1);
  });

  it('projects.path is unique', () => {
    expect(() => insertProject(raw, 'p2', '/tmp/projects/p1')).toThrow(/UNIQUE constraint failed: projects.path/);
  });

  it('sessions.tmux_session_name is unique', () => {
    insertSession(raw, 's1', 'p1');
    expect(() =>
      raw
        .prepare(
          `INSERT INTO sessions (id, project_id, name, agent_type, working_directory, tmux_session_name, status, created_at, updated_at)
           VALUES ('s2', 'p1', 'dup', 'shell', '/tmp', 'termhub-s1', 'running', 0, 0)`,
        )
        .run(),
    ).toThrow(/UNIQUE constraint failed: sessions.tmux_session_name/);
  });

  it('projects.sort_order defaults to 0', () => {
    expect(raw.prepare("SELECT sort_order FROM projects WHERE id = 'p1'").pluck().get()).toBe(0);
  });
});
