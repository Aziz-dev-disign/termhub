import path from 'node:path';
import type Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_EVENTS_LIMIT,
  SessionProjectNotFoundError,
  SessionTmuxNameConflictError,
  type NewSessionInput,
  type SessionsReadRepository,
  type TermHubDatabase,
} from '../src';
import { count, makeTmpDir, openRaw, openTestDb } from './helpers';

let file: string;
let db: TermHubDatabase;
let raw: Database.Database;

beforeEach(() => {
  file = path.join(makeTmpDir(), 'termhub.db');
  db = openTestDb(file);
  raw = openRaw(file);
  db.projects.create({ id: 'p1', name: 'One', path: '/dev/one' });
  db.projects.create({ id: 'p2', name: 'Two', path: '/dev/two' });
});

afterEach(() => {
  vi.useRealTimers();
});

function input(id: string, overrides: Partial<NewSessionInput> = {}): NewSessionInput {
  return {
    id,
    projectId: 'p1',
    name: `Session ${id}`,
    agentType: 'shell',
    workingDirectory: '/dev/one',
    tmuxSessionName: `termhub_${id}`,
    status: 'detached',
    startupConfig: { version: 1, mode: 'shell' },
    ...overrides,
  };
}

function caught(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error('expected a throw');
}

function expectNoSql(error: unknown): void {
  expect(error).toBeInstanceOf(Error);
  const message = (error as Error).message;
  expect(message).not.toMatch(/constraint|INSERT|UPDATE|SELECT|sessions\.|SQLITE/i);
}

describe('sessions: create / getById / getByTmuxName', () => {
  it('creates a session with createdAt = updatedAt = now and lastActiveAt default null', () => {
    vi.useFakeTimers({ now: 5_000, toFake: ['Date'] });
    const created = db.sessions.create(input('s1'));
    expect(created).toEqual({
      id: 's1',
      projectId: 'p1',
      name: 'Session s1',
      agentType: 'shell',
      workingDirectory: '/dev/one',
      tmuxSessionName: 'termhub_s1',
      status: 'detached',
      startupConfig: { version: 1, mode: 'shell' },
      startupConfigUnreadable: false,
      createdAt: 5_000,
      updatedAt: 5_000,
      lastActiveAt: null,
    });
    expect(db.sessions.getById('s1')).toEqual(created);
    expect(db.sessions.getByTmuxName('termhub_s1')).toEqual(created);
    expect(db.sessions.getById('nope')).toBeNull();
    expect(db.sessions.getByTmuxName('termhub_nope')).toBeNull();
  });

  it('stores lastActiveAt and every agent type / status', () => {
    const s = db.sessions.create(input('s1', { agentType: 'claude-code', status: 'running', lastActiveAt: 42 }));
    expect(s).toMatchObject({ agentType: 'claude-code', status: 'running', lastActiveAt: 42 });
    db.sessions.create(input('s2', { agentType: 'codex', status: 'recovery_required' }));
    db.sessions.create(input('s3', { status: 'process_exited' }));
    db.sessions.create(input('s4', { status: 'error' }));
    expect(count(raw, 'sessions')).toBe(4);
  });

  it('round-trips startupConfig JSON (command mode, unicode, nested, scalar) and null as SQL NULL', () => {
    const command = { version: 1, mode: 'command', command: 'npm run dev -- --port=3000 "é ✓"' };
    db.sessions.create(input('cmd', { startupConfig: command }));
    expect(db.sessions.getById('cmd')?.startupConfig).toEqual(command);
    expect(raw.prepare("SELECT startup_config FROM sessions WHERE id = 'cmd'").pluck().get()).toBe(
      JSON.stringify(command),
    );

    const nested = { a: [1, 2.5, true, null, { b: 'c' }], d: {} };
    db.sessions.create(input('nested', { startupConfig: nested }));
    expect(db.sessions.getById('nested')?.startupConfig).toEqual(nested);

    db.sessions.create(input('str', { startupConfig: 'plain' }));
    expect(db.sessions.getById('str')?.startupConfig).toBe('plain');

    db.sessions.create(input('none', { startupConfig: null }));
    expect(db.sessions.getById('none')?.startupConfig).toBeNull();
    expect(raw.prepare("SELECT startup_config FROM sessions WHERE id = 'none'").pluck().get()).toBeNull();
  });

  it('maps a duplicate tmux session name to SessionTmuxNameConflictError without leaking SQL', () => {
    db.sessions.create(input('s1', { tmuxSessionName: 'termhub_dup' }));
    const error = caught(() => db.sessions.create(input('s2', { tmuxSessionName: 'termhub_dup' })));
    expect(error).toBeInstanceOf(SessionTmuxNameConflictError);
    expect((error as Error).name).toBe('SessionTmuxNameConflictError');
    expectNoSql(error);
    expect(count(raw, 'sessions')).toBe(1);
  });

  it('maps an unknown project to SessionProjectNotFoundError without leaking SQL', () => {
    const error = caught(() => db.sessions.create(input('s1', { projectId: 'ghost' })));
    expect(error).toBeInstanceOf(SessionProjectNotFoundError);
    expect((error as Error).message).toContain('ghost');
    expectNoSql(error);
    expect(count(raw, 'sessions')).toBe(0);
  });

  it('rejects a duplicate session id with a plain Error (not a tmux conflict)', () => {
    db.sessions.create(input('s1'));
    const error = caught(() => db.sessions.create(input('s1', { tmuxSessionName: 'termhub_other' })));
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(SessionTmuxNameConflictError);
    expectNoSql(error);
  });

  it('validates inputs with TypeError before touching SQL', () => {
    const bad: Array<Record<string, unknown>> = [
      { id: '' },
      { id: '   ' },
      { projectId: '' },
      { name: '' },
      { name: 3 },
      { workingDirectory: '' },
      { tmuxSessionName: '' },
      { agentType: 'bash' },
      { agentType: undefined },
      { status: 'alive' },
      { status: undefined },
      { startupConfig: undefined },
      { startupConfig: { fn: () => 1 } },
      { startupConfig: { n: Number.NaN } },
      { startupConfig: new Date() },
      { lastActiveAt: -1 },
      { lastActiveAt: 1.5 },
      { lastActiveAt: '1' },
      { extra: true },
    ];
    for (const override of bad) {
      const candidate = { ...input('bad'), ...override } as unknown as NewSessionInput;
      expect(() => db.sessions.create(candidate), JSON.stringify(Object.keys(override))).toThrow(TypeError);
    }
    expect(() => db.sessions.create(null as unknown as NewSessionInput)).toThrow(TypeError);
    expect(count(raw, 'sessions')).toBe(0);
    expect(() => db.sessions.getById('')).toThrow(TypeError);
    expect(() => db.sessions.getByTmuxName('')).toThrow(TypeError);
  });
});

describe('sessions: list / listByProject ordering', () => {
  it('list() orders by project_id, created_at, id; listByProject by created_at, id', () => {
    vi.useFakeTimers({ now: 3_000, toFake: ['Date'] });
    db.sessions.create(input('p2-late', { projectId: 'p2' }));
    db.sessions.create(input('b-same'));
    db.sessions.create(input('a-same'));
    vi.setSystemTime(1_000);
    db.sessions.create(input('p1-early'));
    db.sessions.create(input('p2-early', { projectId: 'p2' }));

    expect(db.sessions.list().map((s) => s.id)).toEqual(['p1-early', 'a-same', 'b-same', 'p2-early', 'p2-late']);
    expect(db.sessions.listByProject('p1').map((s) => s.id)).toEqual(['p1-early', 'a-same', 'b-same']);
    expect(db.sessions.listByProject('p2').map((s) => s.id)).toEqual(['p2-early', 'p2-late']);
    expect(db.sessions.listByProject('ghost')).toEqual([]);
    expect(() => db.sessions.listByProject('')).toThrow(TypeError);
  });

  it('list() is empty on a fresh database', () => {
    expect(db.sessions.list()).toEqual([]);
  });
});

describe('sessions: update', () => {
  it('changes only the given fields and refreshes updatedAt', () => {
    vi.useFakeTimers({ now: 1_000, toFake: ['Date'] });
    const created = db.sessions.create(input('s1', { lastActiveAt: 900 }));
    vi.setSystemTime(2_000);

    const renamed = db.sessions.update('s1', { name: 'Renamed' });
    expect(renamed).toEqual({ ...created, name: 'Renamed', updatedAt: 2_000 });

    vi.setSystemTime(3_000);
    const restarted = db.sessions.update('s1', {
      status: 'running',
      tmuxSessionName: 'termhub_new',
      workingDirectory: '/dev/elsewhere',
      startupConfig: { version: 1, mode: 'command', command: 'ls' },
      lastActiveAt: 2_500,
    });
    expect(restarted).toEqual({
      ...created,
      name: 'Renamed',
      status: 'running',
      tmuxSessionName: 'termhub_new',
      workingDirectory: '/dev/elsewhere',
      startupConfig: { version: 1, mode: 'command', command: 'ls' },
      lastActiveAt: 2_500,
      createdAt: 1_000,
      updatedAt: 3_000,
    });
    expect(db.sessions.getByTmuxName('termhub_s1')).toBeNull();
    expect(db.sessions.getByTmuxName('termhub_new')?.id).toBe('s1');
  });

  it('treats undefined as unchanged and null as clearing startupConfig / lastActiveAt', () => {
    db.sessions.create(input('s1', { lastActiveAt: 10 }));
    const unchanged = db.sessions.update('s1', { name: undefined, startupConfig: undefined, lastActiveAt: undefined });
    expect(unchanged).toMatchObject({ name: 'Session s1', startupConfig: { version: 1, mode: 'shell' }, lastActiveAt: 10 });
    const cleared = db.sessions.update('s1', { startupConfig: null, lastActiveAt: null });
    expect(cleared).toMatchObject({ startupConfig: null, lastActiveAt: null });
    expect(raw.prepare("SELECT startup_config FROM sessions WHERE id = 's1'").pluck().get()).toBeNull();
  });

  it('an empty patch only bumps updatedAt', () => {
    vi.useFakeTimers({ now: 1_000, toFake: ['Date'] });
    const created = db.sessions.create(input('s1'));
    vi.setSystemTime(7_000);
    expect(db.sessions.update('s1', {})).toEqual({ ...created, updatedAt: 7_000 });
  });

  it('returns null for an unknown id', () => {
    expect(db.sessions.update('ghost', { name: 'x' })).toBeNull();
    expect(count(raw, 'sessions')).toBe(0);
  });

  it('maps a tmux name collision to SessionTmuxNameConflictError and leaves the row unchanged', () => {
    db.sessions.create(input('s1'));
    const before = db.sessions.create(input('s2'));
    const error = caught(() => db.sessions.update('s2', { tmuxSessionName: 'termhub_s1', name: 'X' }));
    expect(error).toBeInstanceOf(SessionTmuxNameConflictError);
    expectNoSql(error);
    expect(db.sessions.getById('s2')).toEqual(before);
  });

  it('validates the patch with TypeError', () => {
    db.sessions.create(input('s1'));
    const bad: Array<Record<string, unknown>> = [
      { name: '' },
      { status: 'zombie' },
      { tmuxSessionName: ' ' },
      { workingDirectory: '' },
      { startupConfig: { x: Symbol('s') } },
      { lastActiveAt: Number.POSITIVE_INFINITY },
      { projectId: 'p2' },
      { agentType: 'codex' },
      { createdAt: 1 },
    ];
    for (const patch of bad) {
      expect(() => db.sessions.update('s1', patch as never), JSON.stringify(Object.keys(patch))).toThrow(TypeError);
    }
    expect(() => db.sessions.update('', {})).toThrow(TypeError);
    expect(() => db.sessions.update('s1', null as never)).toThrow(TypeError);
  });
});

describe('sessions: delete', () => {
  it('deletes one session, cascading to events / agent_sessions / terminal_views and nulling the active session', () => {
    db.sessions.create(input('s1'));
    db.sessions.create(input('s2'));
    db.sessions.appendEvent('s1', 'created');
    db.sessions.appendEvent('s2', 'created');
    raw.prepare("INSERT INTO agent_sessions (id, session_id, provider) VALUES ('a1', 's1', 'claude')").run();
    raw.prepare("INSERT INTO terminal_views (id, session_id) VALUES ('v1', 's1')").run();
    db.workspaceState.update({ selectedProjectId: 'p1', activeSessionId: 's1' });

    expect(db.sessions.delete('s1')).toBe(true);
    expect(db.sessions.getById('s1')).toBeNull();
    expect(db.sessions.listEvents('s1')).toEqual([]);
    expect(db.sessions.listEvents('s2')).toHaveLength(1);
    expect(count(raw, 'agent_sessions')).toBe(0);
    expect(count(raw, 'terminal_views')).toBe(0);
    expect(db.workspaceState.get()).toMatchObject({ selectedProjectId: 'p1', activeSessionId: null });
    expect(db.projects.get('p1')).toBeDefined();

    expect(db.sessions.delete('s1')).toBe(false);
    expect(() => db.sessions.delete('')).toThrow(TypeError);
  });

  it('frees the tmux name for reuse', () => {
    db.sessions.create(input('s1', { tmuxSessionName: 'termhub_x' }));
    db.sessions.delete('s1');
    expect(db.sessions.create(input('s2', { tmuxSessionName: 'termhub_x' })).id).toBe('s2');
  });
});

describe('sessions: countsByProject / deleteByProject', () => {
  it('counts live sessions from the current statuses', () => {
    db.sessions.create(input('a', { status: 'running' }));
    db.sessions.create(input('b', { status: 'detached' }));
    db.sessions.create(input('c', { projectId: 'p2', status: 'error' }));
    expect(Object.fromEntries(db.sessions.countsByProject())).toEqual({
      p1: { total: 2, live: 2 },
      p2: { total: 1, live: 0 },
    });

    db.sessions.update('a', { status: 'process_exited' });
    db.sessions.update('c', { status: 'running' });
    expect(Object.fromEntries(db.sessions.countsByProject())).toEqual({
      p1: { total: 2, live: 1 },
      p2: { total: 1, live: 1 },
    });

    db.sessions.update('b', { status: 'recovery_required' });
    db.sessions.delete('c');
    expect(Object.fromEntries(db.sessions.countsByProject())).toEqual({ p1: { total: 2, live: 0 } });
  });

  it('deleteByProject removes only that project (with cascades) and unblocks the project delete', () => {
    db.sessions.create(input('a'));
    db.sessions.create(input('b'));
    db.sessions.create(input('keep', { projectId: 'p2' }));
    db.sessions.appendEvent('a', 'created');
    db.sessions.appendEvent('keep', 'created');
    db.workspaceState.update({ activeSessionId: 'b' });

    expect(() => db.projects.delete('p1')).toThrow();
    expect(db.sessions.deleteByProject('p1')).toBe(2);
    expect(db.sessions.list().map((s) => s.id)).toEqual(['keep']);
    expect(count(raw, 'session_events')).toBe(1);
    expect(db.workspaceState.get().activeSessionId).toBeNull();
    expect(db.projects.delete('p1')).toBe(true);
    expect(db.sessions.deleteByProject('p1')).toBe(0);
  });
});

describe('sessions: appendEvent / listEvents', () => {
  it('appends events with a random uuid id, createdAt = now and an optional JSON payload', () => {
    db.sessions.create(input('s1'));
    vi.useFakeTimers({ now: 10_000, toFake: ['Date'] });
    const e1 = db.sessions.appendEvent('s1', 'created');
    const e2 = db.sessions.appendEvent('s1', 'restarted', { ranStartupCommand: false });
    const e3 = db.sessions.appendEvent('s1', 'renamed', null);

    expect(e1).toEqual({
      id: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/) as string,
      sessionId: 's1',
      eventType: 'created',
      payload: null,
      createdAt: 10_000,
    });
    expect(e2.payload).toEqual({ ranStartupCommand: false });
    expect(e3.payload).toBeNull();
    expect(new Set([e1.id, e2.id, e3.id]).size).toBe(3);
    expect(raw.prepare(`SELECT payload FROM session_events WHERE id = ?`).pluck().get(e1.id)).toBeNull();
  });

  it('accepts every event type', () => {
    db.sessions.create(input('s1'));
    for (const type of ['created', 'adopted', 'renamed', 'stopped', 'exited', 'lost', 'restarted', 'error'] as const) {
      expect(db.sessions.appendEvent('s1', type).eventType).toBe(type);
    }
  });

  it('throws a clear error (no SQL) for a missing session and writes nothing', () => {
    const error = caught(() => db.sessions.appendEvent('ghost', 'created'));
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain('ghost');
    expect((error as Error).message).toMatch(/does not exist/);
    expectNoSql(error);
    expect(count(raw, 'session_events')).toBe(0);
  });

  it('validates event type, payload and session id', () => {
    db.sessions.create(input('s1'));
    expect(() => db.sessions.appendEvent('s1', 'exploded' as never)).toThrow(TypeError);
    expect(() => db.sessions.appendEvent('s1', 'created', { bad: undefined } as never)).toThrow(TypeError);
    expect(() => db.sessions.appendEvent('s1', 'created', new Map() as never)).toThrow(TypeError);
    expect(() => db.sessions.appendEvent('', 'created')).toThrow(TypeError);
    expect(count(raw, 'session_events')).toBe(0);
  });

  it('lists newest first (ties broken by insertion order), only for that session', () => {
    db.sessions.create(input('s1'));
    db.sessions.create(input('s2'));
    vi.useFakeTimers({ now: 1_000, toFake: ['Date'] });
    const a = db.sessions.appendEvent('s1', 'created');
    vi.setSystemTime(2_000);
    const b = db.sessions.appendEvent('s1', 'renamed');
    const c = db.sessions.appendEvent('s1', 'stopped');
    db.sessions.appendEvent('s2', 'created');
    vi.setSystemTime(500);
    const old = db.sessions.appendEvent('s1', 'error');

    expect(db.sessions.listEvents('s1').map((e) => e.id)).toEqual([c.id, b.id, a.id, old.id]);
    expect(db.sessions.listEvents('s1', 2).map((e) => e.id)).toEqual([c.id, b.id]);
    expect(db.sessions.listEvents('ghost')).toEqual([]);
  });

  it('defaults to 100 events, caps the limit at 1000 and rejects invalid limits', () => {
    db.sessions.create(input('s1'));
    const insert = raw.prepare(
      "INSERT INTO session_events (id, session_id, event_type, created_at) VALUES (?, 's1', 'exited', ?)",
    );
    raw.transaction(() => {
      for (let i = 0; i < MAX_EVENTS_LIMIT + 5; i++) insert.run(`e${i}`, i);
    })();

    const defaults = db.sessions.listEvents('s1');
    expect(defaults).toHaveLength(100);
    expect(defaults[0]?.id).toBe(`e${MAX_EVENTS_LIMIT + 4}`);
    expect(db.sessions.listEvents('s1', 5000)).toHaveLength(MAX_EVENTS_LIMIT);
    expect(db.sessions.listEvents('s1', 1)).toHaveLength(1);
    for (const limit of [0, -1, 1.5, Number.NaN]) {
      expect(() => db.sessions.listEvents('s1', limit)).toThrow(TypeError);
    }
    expect(() => db.sessions.listEvents('')).toThrow(TypeError);
  });
});

describe('sessions: transactions', () => {
  it('rolls back a create + event when the transaction throws', () => {
    expect(() =>
      db.transaction(() => {
        db.sessions.create(input('s1'));
        db.sessions.appendEvent('s1', 'created');
        throw new Error('abort');
      }),
    ).toThrow('abort');
    expect(count(raw, 'sessions')).toBe(0);
    expect(count(raw, 'session_events')).toBe(0);
  });

  it('rolls back an update when a later write in the same transaction fails', () => {
    db.sessions.create(input('s1'));
    const before = db.sessions.create(input('s2'));
    expect(() =>
      db.transaction(() => {
        db.sessions.update('s2', { status: 'process_exited', name: 'gone' });
        db.sessions.update('s2', { tmuxSessionName: 'termhub_s1' });
      }),
    ).toThrow(SessionTmuxNameConflictError);
    expect(db.sessions.getById('s2')).toEqual(before);
  });

  it('commits a successful multi-step transaction', () => {
    const result = db.transaction(() => {
      const s = db.sessions.create(input('s1'));
      db.sessions.appendEvent(s.id, 'created');
      return s.id;
    });
    expect(result).toBe('s1');
    expect(db.sessions.listEvents('s1')).toHaveLength(1);
  });
});

describe('sessions: deprecated alias', () => {
  it('SessionsReadRepository is still assignable from the database handle', () => {
    const repo: SessionsReadRepository = db.sessions;
    expect(repo.countsByProject().size).toBe(0);
  });
});

describe('sessions: closed database', () => {
  it('throws once the database is closed', () => {
    db.close();
    expect(() => db.sessions.list()).toThrow(/closed/);
  });
});
