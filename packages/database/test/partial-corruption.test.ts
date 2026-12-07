import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type Database from 'better-sqlite3';
import type { TermHubDatabase } from '../src';
import { count, insertProject, insertSession, makeTmpDir, openRaw, openTestDb } from './helpers';

/**
 * Phase 8 — partially corrupted database (CDC "Base de données partiellement
 * corrompue"): rows altered behind TermHub's back (raw SQL, CHECKs bypassed)
 * must never break a listing; unreadable rows are skipped and counted, never
 * deleted nor rewritten; nothing throws or echoes row contents.
 */

let db: TermHubDatabase;
let raw: Database.Database;

beforeEach(() => {
  const file = path.join(makeTmpDir(), 'termhub.db');
  db = openTestDb(file);
  raw = openRaw(file);
  insertProject(raw, 'p1');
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

function rawRow(table: string, idColumn: string, id: string): unknown {
  return raw.prepare(`SELECT * FROM "${table}" WHERE "${idColumn}" = ?`).get(id);
}

describe('sessions', () => {
  beforeEach(() => {
    insertSession(raw, 'good', 'p1');
    insertSession(raw, 'bad', 'p1');
  });

  it('invalid JSON in startup_config: listed with startupConfigUnreadable, content never rewritten', () => {
    corrupt('UPDATE sessions SET startup_config = ? WHERE id = ?', '{"mode":"command","command":"rm -rf', 'bad');
    const report = db.sessions.listWithReport();
    expect(report.unreadable).toBe(0);
    const bad = report.records.find((r) => r.id === 'bad');
    expect(bad).toMatchObject({ startupConfig: null, startupConfigUnreadable: true });
    expect(report.records.find((r) => r.id === 'good')).toMatchObject({ startupConfigUnreadable: false });
    expect(db.sessions.getById('bad')).toMatchObject({ startupConfigUnreadable: true });
    expect(db.sessions.getByTmuxName('termhub-bad')).toMatchObject({ id: 'bad' });
    expect(db.sessions.listByProject('p1')).toHaveLength(2);

    // A status update keeps the corrupted value as-is (never rewritten silently).
    expect(db.sessions.update('bad', { status: 'process_exited' })).toMatchObject({ status: 'process_exited' });
    expect(raw.prepare('SELECT startup_config FROM sessions WHERE id = ?').pluck().get('bad')).toBe(
      '{"mode":"command","command":"rm -rf',
    );
  });

  it('a non-text startup_config (blob) is unreadable too', () => {
    corrupt('UPDATE sessions SET startup_config = ? WHERE id = ?', Buffer.from([0, 1, 2]), 'bad');
    expect(db.sessions.getById('bad')).toMatchObject({ startupConfig: null, startupConfigUnreadable: true });
  });

  it('an invalid status (CHECK bypassed) makes the row invisible but counted; never deleted nor rewritten', () => {
    corrupt("UPDATE sessions SET status = 'zombie' WHERE id = ?", 'bad');
    const before = rawRow('sessions', 'id', 'bad');

    const report = db.sessions.listWithReport();
    expect(report.records.map((r) => r.id)).toEqual(['good']);
    expect(report.unreadable).toBe(1);
    expect(db.sessions.list().map((r) => r.id)).toEqual(['good']);
    expect(db.sessions.listByProject('p1').map((r) => r.id)).toEqual(['good']);
    expect(db.sessions.getById('bad')).toBeNull();
    expect(db.sessions.getByTmuxName('termhub-bad')).toBeNull();
    expect(db.sessions.update('bad', { status: 'process_exited' })).toBeNull();

    expect(rawRow('sessions', 'id', 'bad')).toEqual(before);
    expect(count(raw, 'sessions')).toBe(2);
  });

  it('an invalid agent_type is skipped and counted', () => {
    corrupt("UPDATE sessions SET agent_type = 'gemini' WHERE id = ?", 'bad');
    expect(db.sessions.listWithReport()).toMatchObject({ unreadable: 1, records: [{ id: 'good' }] });
  });

  it.each([
    ['created_at as text', "UPDATE sessions SET created_at = 'yesterday' WHERE id = ?"],
    ['updated_at negative', 'UPDATE sessions SET updated_at = -5 WHERE id = ?'],
    ['last_active_at as real', 'UPDATE sessions SET last_active_at = 1.5 WHERE id = ?'],
    // TEXT affinity turns an integer into text: only a blob is a wrong type there.
    ['name as blob', "UPDATE sessions SET name = X'0102' WHERE id = ?"],
    ['empty working directory', "UPDATE sessions SET working_directory = '' WHERE id = ?"],
    ['tmux name as blob', "UPDATE sessions SET tmux_session_name = X'00ff' WHERE id = ?"],
  ])('wrong type (%s): skipped and counted, listing still works', (_label, sql) => {
    corrupt(sql, 'bad');
    const report = db.sessions.listWithReport();
    expect(report.records.map((r) => r.id)).toEqual(['good']);
    expect(report.unreadable).toBe(1);
    expect(count(raw, 'sessions')).toBe(2);
  });

  it('countsByProject still counts unreadable rows (project deletion stays conservative)', () => {
    corrupt("UPDATE sessions SET status = 'zombie' WHERE id = ?", 'bad');
    expect(db.sessions.countsByProject().get('p1')?.total).toBe(2);
  });

  it('session events: unreadable payload / unknown event type are skipped, never deleted', () => {
    const ok = db.sessions.appendEvent('good', 'created', { agentType: 'shell' });
    raw
      .prepare('INSERT INTO session_events (id, session_id, event_type, payload, created_at) VALUES (?, ?, ?, ?, ?)')
      .run('e-json', 'good', 'created', '{broken', Date.now());
    raw
      .prepare('INSERT INTO session_events (id, session_id, event_type, payload, created_at) VALUES (?, ?, ?, ?, ?)')
      .run('e-type', 'good', 'exploded', null, Date.now());
    raw
      .prepare('INSERT INTO session_events (id, session_id, event_type, payload, created_at) VALUES (?, ?, ?, ?, ?)')
      .run('e-time', 'good', 'created', null, 'noon');
    expect(db.sessions.listEvents('good').map((e) => e.id)).toEqual([ok.id]);
    expect(count(raw, 'session_events')).toBe(4);
  });
});

describe('agent_sessions', () => {
  beforeEach(() => {
    insertSession(raw, 's1', 'p1', { agentType: 'claude-code' });
  });

  function insertAgentRow(provider: unknown, external: unknown, metadata: unknown): void {
    raw
      .prepare('INSERT INTO agent_sessions (id, session_id, provider, external_session_id, metadata) VALUES (?, ?, ?, ?, ?)')
      .run('a1', 's1', provider, external, metadata);
  }

  it('invalid metadata JSON -> metadata null, the row stays usable', () => {
    insertAgentRow('claude-code', '3b241101-e2bb-4255-8caf-4136c566a962', '{nope');
    expect(db.agentSessions.getBySession('s1')).toMatchObject({
      externalSessionId: '3b241101-e2bb-4255-8caf-4136c566a962',
      externalSessionIdMalformed: false,
      metadata: null,
    });
  });

  it('unknown provider -> no conversation (null), row kept', () => {
    insertAgentRow('gpt', 'abc', null);
    expect(db.agentSessions.getBySession('s1')).toBeNull();
    expect(count(raw, 'agent_sessions')).toBe(1);
  });

  it.each([
    ['300 characters', 'x'.repeat(300)],
    ['control character', 'abc\ndef'],
    ['surrounding spaces', ' abc '],
    ['empty', ''],
    ['blob', Buffer.from('abc')],
  ])('external id breaking the write rules (%s) -> null + malformed flag', (_label, value) => {
    insertAgentRow('codex', value, null);
    expect(db.agentSessions.getBySession('s1')).toMatchObject({
      externalSessionId: null,
      externalSessionIdMalformed: true,
    });
  });

  it('no external id -> null, not malformed', () => {
    insertAgentRow('codex', null, null);
    expect(db.agentSessions.getBySession('s1')).toMatchObject({
      externalSessionId: null,
      externalSessionIdMalformed: false,
    });
  });

  it('an explicit upsert replaces an unreadable row (user action)', () => {
    insertAgentRow('gpt', 'x'.repeat(300), '{nope');
    const record = db.agentSessions.upsert({
      sessionId: 's1',
      provider: 'claude-code',
      externalSessionId: null,
      metadata: { launch: 'continue-last' },
    });
    expect(record).toMatchObject({ id: 'a1', provider: 'claude-code', metadata: { launch: 'continue-last' } });
  });
});

describe('preferences', () => {
  it('invalid JSON value: invisible to get/list, kept until an explicit set', () => {
    db.preferences.set('good', { a: 1 });
    raw.prepare('INSERT INTO preferences (key, value, updated_at) VALUES (?, ?, ?)').run('bad', '{oops', Date.now());
    raw.prepare('INSERT INTO preferences (key, value, updated_at) VALUES (?, ?, ?)').run('bad-time', '1', 'later');
    expect(db.preferences.list().map((e) => e.key)).toEqual(['good']);
    expect(db.preferences.get('bad')).toBeUndefined();
    expect(count(raw, 'preferences')).toBe(3);

    expect(db.preferences.set('bad', 'fixed').value).toBe('fixed');
    expect(db.preferences.get('bad')?.value).toBe('fixed');
  });

  it('JSON null stored as text is still readable', () => {
    db.preferences.set('nothing', null);
    expect(db.preferences.get('nothing')).toMatchObject({ value: null });
  });
});

describe('projects', () => {
  it('a row with wrong types is invisible (list/get/findByPath), never rewritten', () => {
    insertProject(raw, 'p2', '/tmp/projects/p2');
    raw.prepare("UPDATE projects SET is_favorite = 'yes' WHERE id = ?").run('p2');
    const before = rawRow('projects', 'id', 'p2');
    expect(db.projects.list().map((p) => p.id)).toEqual(['p1']);
    expect(db.projects.get('p2')).toBeUndefined();
    expect(db.projects.findByPath('/tmp/projects/p2')).toBeUndefined();
    expect(db.projects.update('p2', { name: 'renamed' })).toBeUndefined();
    expect(rawRow('projects', 'id', 'p2')).toEqual(before);
  });

  it('created_at as text is skipped too', () => {
    insertProject(raw, 'p2', '/tmp/projects/p2');
    raw.prepare("UPDATE projects SET created_at = 'monday' WHERE id = ?").run('p2');
    expect(db.projects.list().map((p) => p.id)).toEqual(['p1']);
  });
});

describe('reopening a file whose rows violate CHECK constraints (Phase 8 QA bug)', () => {
  it('opens normally (not "unreadable"): the bad row is hidden and counted, others are listed, nothing rewritten', () => {
    const file = path.join(makeTmpDir(), 'termhub.db');
    const first = openTestDb(file);
    const r = openRaw(file);
    insertProject(r, 'p1');
    insertSession(r, 'good', 'p1');
    insertSession(r, 'bogus', 'p1');
    r.pragma('ignore_check_constraints = ON');
    r.prepare("UPDATE sessions SET status = 'bogus' WHERE id = ?").run('bogus');
    r.pragma('ignore_check_constraints = OFF');
    r.close();
    first.close();

    const reopened = openTestDb(file);
    const report = reopened.sessions.listWithReport();
    expect(report.records.map((x) => x.id)).toEqual(['good']);
    expect(report.unreadable).toBe(1);
    const check = openRaw(file);
    expect(check.prepare('SELECT status FROM sessions WHERE id = ?').pluck().get('bogus')).toBe('bogus');
  });
});

describe('integrityAcceptable', () => {
  it('accepts ok and row-level constraint reports only', async () => {
    const { integrityAcceptable } = await import('../src/open');
    expect(integrityAcceptable([{ quick_check: 'ok' }])).toBe(true);
    expect(integrityAcceptable([{ quick_check: 'CHECK constraint failed in sessions' }])).toBe(true);
    expect(
      integrityAcceptable([{ quick_check: 'CHECK constraint failed in sessions' }, { quick_check: 'NULL value in sessions.name' }]),
    ).toBe(true);
    expect(integrityAcceptable([{ quick_check: 'CHECK constraint failed in sessions' }, { quick_check: 'wrong # of entries in index x' }])).toBe(false);
    expect(integrityAcceptable([{ quick_check: '*** in database main *** Page 3: btreeInitPage() returns error code 11' }])).toBe(false);
    expect(integrityAcceptable([])).toBe(false);
    expect(integrityAcceptable('ok')).toBe(false);
  });
});
