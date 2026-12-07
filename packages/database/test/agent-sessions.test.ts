import path from 'node:path';
import type Database from 'better-sqlite3';
import { beforeEach, describe, expect, it } from 'vitest';
import { MAX_EXTERNAL_SESSION_ID_LENGTH, type AgentSessionInput, type TermHubDatabase } from '../src';
import { count, makeTmpDir, openRaw, openTestDb } from './helpers';

const UUID = '0b6f4c3e-1a2b-4c3d-8e9f-001122334455';

let file: string;
let db: TermHubDatabase;
let raw: Database.Database;

function createSession(id: string, agentType: 'claude-code' | 'codex' | 'shell' = 'claude-code'): void {
  db.sessions.create({
    id,
    projectId: 'p1',
    name: `Session ${id}`,
    agentType,
    workingDirectory: '/dev/one',
    tmuxSessionName: `termhub_${id}`,
    status: 'running',
    startupConfig: { version: 1, mode: 'shell' },
  });
}

function input(overrides: Partial<AgentSessionInput> = {}): AgentSessionInput {
  return { sessionId: 's1', provider: 'claude-code', externalSessionId: UUID, metadata: { launch: 'new' }, ...overrides };
}

beforeEach(() => {
  file = path.join(makeTmpDir(), 'termhub.db');
  db = openTestDb(file);
  raw = openRaw(file);
  db.projects.create({ id: 'p1', name: 'One', path: '/dev/one' });
  createSession('s1');
  createSession('s2', 'codex');
});

describe('agentSessions.upsert / getBySession', () => {
  it('inserts a row and reads it back', () => {
    expect(db.agentSessions.getBySession('s1')).toBeNull();
    const record = db.agentSessions.upsert(input());
    expect(record).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      sessionId: 's1',
      provider: 'claude-code',
      externalSessionId: UUID,
      externalSessionIdMalformed: false,
      metadata: { launch: 'new' },
    });
    expect(record.id).not.toBe('s1');
    expect(record.id).not.toBe(UUID);
    expect(db.agentSessions.getBySession('s1')).toEqual(record);
  });

  it('replaces the row of the session in place (same id, one row)', () => {
    const first = db.agentSessions.upsert(input());
    const second = db.agentSessions.upsert(input({ externalSessionId: null, metadata: { launch: 'continue-last' } }));
    expect(second).toEqual({ ...first, externalSessionId: null, metadata: { launch: 'continue-last' } });
    expect(count(raw, 'agent_sessions')).toBe(1);
    const third = db.agentSessions.upsert(input({ externalSessionId: 'named-session', metadata: null }));
    expect(third.id).toBe(first.id);
    expect(third.metadata).toBeNull();
    expect(raw.prepare('SELECT metadata FROM agent_sessions').pluck().get()).toBeNull();
  });

  it('keeps one row per session, independently per session', () => {
    db.agentSessions.upsert(input());
    db.agentSessions.upsert(input({ sessionId: 's2', provider: 'codex', externalSessionId: null }));
    db.agentSessions.upsert(input({ sessionId: 's2', provider: 'codex', externalSessionId: 'abc' }));
    expect(count(raw, 'agent_sessions')).toBe(2);
    expect(db.agentSessions.getBySession('s1')?.externalSessionId).toBe(UUID);
    expect(db.agentSessions.getBySession('s2')).toMatchObject({ provider: 'codex', externalSessionId: 'abc' });
  });

  it('collapses stray duplicate rows (written outside the repository) on upsert', () => {
    raw.prepare("INSERT INTO agent_sessions (id, session_id, provider, external_session_id) VALUES ('a', 's1', 'claude-code', 'old1')").run();
    raw.prepare("INSERT INTO agent_sessions (id, session_id, provider, external_session_id) VALUES ('b', 's1', 'claude-code', 'old2')").run();
    expect(db.agentSessions.getBySession('s1')?.id).toBe('a');
    const record = db.agentSessions.upsert(input());
    expect(record.id).toBe('a');
    expect(count(raw, 'agent_sessions')).toBe(1);
  });

  it('maps a missing session to a clear error (FK), without SQL in the message', () => {
    let error: unknown;
    try {
      db.agentSessions.upsert(input({ sessionId: 'ghost' }));
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(TypeError);
    expect((error as Error).message).toBe('Cannot record the agent conversation: session "ghost" does not exist');
    expect((error as Error).message).not.toMatch(/constraint|INSERT|SQLITE/i);
    expect(count(raw, 'agent_sessions')).toBe(0);
  });

  it('validates the input (TypeError)', () => {
    const bad: unknown[] = [
      null,
      'x',
      [],
      { ...input(), extra: 1 },
      { ...input(), sessionId: '' },
      { ...input(), sessionId: '   ' },
      { ...input(), sessionId: 1 },
      { ...input(), provider: 'shell' },
      { ...input(), provider: 'gpt' },
      { ...input(), externalSessionId: undefined },
      { ...input(), externalSessionId: '' },
      { ...input(), externalSessionId: ' padded ' },
      { ...input(), externalSessionId: 'a\nb' },
      { ...input(), externalSessionId: 'x'.repeat(MAX_EXTERNAL_SESSION_ID_LENGTH + 1) },
      { ...input(), externalSessionId: 42 },
      { ...input(), metadata: undefined },
      { ...input(), metadata: { when: new Date() } },
      { ...input(), metadata: { n: Number.NaN } },
      { ...input(), metadata: () => 1 },
    ];
    for (const value of bad) {
      expect(() => db.agentSessions.upsert(value as AgentSessionInput)).toThrow(TypeError);
    }
    expect(count(raw, 'agent_sessions')).toBe(0);
    expect(() => db.agentSessions.getBySession('')).toThrow(TypeError);
    expect(() => db.agentSessions.deleteBySession('')).toThrow(TypeError);
  });

  it('participates in an outer transaction (rolled back with it)', () => {
    expect(() =>
      db.transaction(() => {
        db.agentSessions.upsert(input());
        expect(count(raw, 'agent_sessions')).toBe(0); // other connection: not committed yet
        throw new Error('abort');
      }),
    ).toThrow('abort');
    expect(db.agentSessions.getBySession('s1')).toBeNull();

    db.transaction(() => {
      db.agentSessions.upsert(input());
      db.agentSessions.upsert(input({ externalSessionId: null }));
    });
    expect(db.agentSessions.getBySession('s1')?.externalSessionId).toBeNull();
    expect(count(raw, 'agent_sessions')).toBe(1);
  });
});

describe('agentSessions.deleteBySession and cascades', () => {
  it('deletes the row of a session only', () => {
    db.agentSessions.upsert(input());
    db.agentSessions.upsert(input({ sessionId: 's2', provider: 'codex', externalSessionId: null }));
    expect(db.agentSessions.deleteBySession('s1')).toBe(true);
    expect(db.agentSessions.deleteBySession('s1')).toBe(false);
    expect(db.agentSessions.getBySession('s1')).toBeNull();
    expect(db.agentSessions.getBySession('s2')).not.toBeNull();
    expect(db.sessions.getById('s1')).not.toBeNull();
  });

  it('is removed by the session delete cascade', () => {
    db.agentSessions.upsert(input());
    expect(db.sessions.delete('s1')).toBe(true);
    expect(db.agentSessions.getBySession('s1')).toBeNull();
    expect(count(raw, 'agent_sessions')).toBe(0);
  });

  it('is removed by deleteByProject', () => {
    db.agentSessions.upsert(input());
    db.agentSessions.upsert(input({ sessionId: 's2', provider: 'codex', externalSessionId: null }));
    expect(db.sessions.deleteByProject('p1')).toBe(2);
    expect(count(raw, 'agent_sessions')).toBe(0);
  });

  it('persists across reopen', () => {
    const record = db.agentSessions.upsert(input());
    db.close();
    const reopened = openTestDb(file);
    expect(reopened.agentSessions.getBySession('s1')).toEqual(record);
  });

  it('throws after close', () => {
    db.close();
    expect(() => db.agentSessions.getBySession('s1')).toThrow(/closed/);
  });
});
