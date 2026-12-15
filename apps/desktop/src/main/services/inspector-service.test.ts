import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentInfo } from '@termhub/agents';
import type { SessionEventRecord, SessionRecord } from '@termhub/database';
import {
  INSPECTOR_NOTICES,
  type ClaudeUsageStatus,
  type Field,
  type GitStatus,
  type InspectorSnapshot,
  type TmuxSessionDetails,
} from '@termhub/shared';
import { SessionNotFoundError, TmuxNotFoundError } from '@termhub/terminal-engine';
import type { Logger } from '../logger';
import { fakeInfo } from './agent-fakes.test-helper';
import { DatabaseUnavailableError } from './errors';
import { InspectorService } from './inspector-service';

const SID = '6f1c2a3e-0000-4000-8000-000000000001';
const FULL_EXTERNAL_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-0123456789ab';
const SECRET_COMMAND = 'export TOKEN=sk-very-secret && claude';
const SECRET_PAYLOAD = 'payload-secret-xyz';
const TIMEOUT = 50;

function record(overrides: Partial<SessionRecord> = {}): SessionRecord {
  return {
    id: SID,
    projectId: 'p1',
    name: 'My session',
    agentType: 'claude-code',
    workingDirectory: '/work/project',
    tmuxSessionName: 'termhub-abc',
    status: 'running',
    startupConfig: { version: 1, mode: 'command', command: SECRET_COMMAND },
    startupConfigUnreadable: false,
    createdAt: 100,
    updatedAt: 200,
    lastActiveAt: 300,
    ...overrides,
  };
}

const DETAILS: TmuxSessionDetails = {
  name: 'termhub-abc',
  createdAt: 1,
  attachedClients: 1,
  windows: 1,
  activityAt: 5_000,
  panePid: 4242,
  paneCurrentCommand: 'node',
  paneCurrentPath: '/work/project',
  paneDead: false,
  width: 120,
  height: 30,
};

const REPO: GitStatus = {
  state: 'repository',
  directory: '/work/project',
  root: '/work/project',
  branch: 'main',
  headOid: 'abc1234',
  detached: false,
  initial: false,
  mainBranch: 'main',
  sync: { state: 'none' },
  clean: false,
  counts: { changed: 2, staged: 1, unstaged: 1, untracked: 3, conflicted: 0 },
  files: [{ path: 'secret/file.ts' }] as never,
  filesTruncated: false,
  checkedAt: 9,
};

interface World {
  rec: SessionRecord | null;
  externalId: string | null;
  malformed: boolean;
  events: SessionEventRecord[];
  tmux: () => Promise<TmuxSessionDetails>;
  agents: () => Promise<AgentInfo[]>;
  git: () => Promise<GitStatus>;
  usage: () => Promise<ClaudeUsageStatus>;
}

const MUTATORS = ['create', 'update', 'delete', 'appendEvent', 'upsert', 'deleteByProject', 'rename', 'stop', 'restart', 'typeText', 'killSession', 'createTmuxSession'];

function build(overrides: Partial<World> = {}) {
  const w: World = {
    rec: record(),
    externalId: FULL_EXTERNAL_ID,
    malformed: false,
    events: [],
    tmux: async () => DETAILS,
    agents: async () => [fakeInfo('shell'), fakeInfo('claude-code'), fakeInfo('codex')],
    git: async () => REPO,
    usage: async () => ({ available: true, usedTokens: 1234, contextWindow: 200_000, percent: 1, checkedAt: 1 }),
    ...overrides,
  };
  const accessed = new Set<string>();
  const spy = <T extends object>(name: string, target: T): T =>
    new Proxy(target, {
      get(obj, prop, receiver) {
        accessed.add(`${name}.${String(prop)}`);
        return Reflect.get(obj, prop, receiver) as unknown;
      },
    });
  const db = {
    sessions: spy('sessions', {
      getById: () => w.rec,
      listEvents: (_id: string, limit?: number) => w.events.slice(0, limit),
    }),
    agentSessions: spy('agentSessions', {
      getBySession: () =>
        w.externalId === null && !w.malformed
          ? null
          : { id: 'a', sessionId: SID, provider: 'claude-code', externalSessionId: w.externalId, externalSessionIdMalformed: w.malformed, metadata: null },
    }),
  };
  const tmux = vi.fn(() => w.tmux());
  const agents = vi.fn((_options?: { refresh?: boolean }) => w.agents());
  const git = vi.fn((_req: { sessionId: string }) => w.git());
  const usage = vi.fn((_req: { sessionId: string }) => w.usage());
  const logger = { info: vi.fn<Logger['info']>(), warn: vi.fn<Logger['warn']>(), error: vi.fn<Logger['error']>() };
  const service = new InspectorService({
    database: { database: db as never },
    terminal: spy('terminal', { getSessionInfo: tmux }),
    agents: spy('agents', { list: agents }),
    git: spy('git', { status: git }),
    claudeUsage: spy('claudeUsage', { status: usage }),
    logger,
    now: () => 10_000,
    timeoutMs: TIMEOUT,
  });
  return { w, service, tmux, agents, git, usage, logger, accessed };
}

const req = { sessionId: SID };

function allFields(snapshot: InspectorSnapshot): Field<unknown>[] {
  const groups = [snapshot.session, snapshot.tmux, snapshot.agent, snapshot.git, snapshot.usage] as unknown as Record<string, Field<unknown>>[];
  return [...groups.flatMap((g) => Object.values(g)), snapshot.history];
}

describe('InspectorService', () => {
  it('assembles a full snapshot; every field has state, source and checkedAt', async () => {
    const { service } = build();
    const snap = await service.snapshot(req);
    expect(snap.sessionId).toBe(SID);
    expect(snap.notices).toEqual([...INSPECTOR_NOTICES]);
    for (const field of allFields(snap)) {
      expect(typeof field.state).toBe('string');
      expect(typeof field.source).toBe('string');
      expect(field.checkedAt).toBe(10_000);
    }
    expect(snap.session.startupMode).toMatchObject({ state: 'available', value: 'command' });
    expect(snap.tmux.pane).toMatchObject({ state: 'available', value: { pid: 4242, foregroundCommand: 'node', exited: false } });
    expect(snap.git.status).toMatchObject({ state: 'available', value: { branch: 'main', clean: false, counts: REPO.state === 'repository' ? REPO.counts : null } });
    expect(snap.usage.usedTokens).toMatchObject({ state: 'available', value: 1234 });
    expect(snap.usage.contextLimit).toMatchObject({ state: 'unknown', reason: 'limit-not-verified' });
    expect(snap.agent.installation).toMatchObject({ state: 'available', value: { status: 'available', version: '1.0.0' } });
  });

  it('never leaks the custom command, the full external id, the file list or event payloads', async () => {
    const { service, logger } = build({
      events: [
        { id: 'e1', sessionId: SID, eventType: 'created', payload: { secret: SECRET_PAYLOAD }, createdAt: 50 },
        { id: 'e2', sessionId: SID, eventType: 'bogus' as never, payload: null, createdAt: 60 },
        { id: 'e3', sessionId: SID, eventType: 'stopped', payload: SECRET_PAYLOAD, createdAt: 70 },
      ],
    });
    const snap = await service.snapshot(req);
    const json = JSON.stringify(snap);
    const logs = JSON.stringify([logger.info.mock.calls, logger.warn.mock.calls, logger.error.mock.calls]);
    for (const text of [json, logs]) {
      expect(text).not.toContain(FULL_EXTERNAL_ID);
      expect(text).not.toContain(SECRET_COMMAND);
      expect(text).not.toContain('sk-very-secret');
      expect(text).not.toContain(SECRET_PAYLOAD);
      expect(text).not.toContain('secret/file.ts');
    }
    expect(logs).not.toContain('/work/project');
    expect(snap.session.conversationIdTail).toMatchObject({ state: 'available', value: FULL_EXTERNAL_ID.slice(-8) });
    expect(snap.history).toMatchObject({
      state: 'available',
      value: [
        { type: 'created', at: 50 },
        { type: 'stopped', at: 70 },
      ],
    });
  });

  it('limits events to 20 and keeps only type and time', async () => {
    const events = Array.from({ length: 30 }, (_, i) => ({ id: `e${i}`, sessionId: SID, eventType: 'renamed' as const, payload: { x: i }, createdAt: i }));
    const snap = await build({ events }).service.snapshot(req);
    expect(snap.history.state === 'available' && snap.history.value).toHaveLength(20);
    expect(snap.history.state === 'available' && Object.keys(snap.history.value[0]!)).toEqual(['type', 'at']);
  });

  describe('tmux observed for real, never deduced from the TermHub status', () => {
    it.each(['running', 'detached', 'process_exited', 'recovery_required', 'error'] as const)(
      'status %s with a live tmux session -> session-exists',
      async (status) => {
        const snap = await build({ rec: record({ status }) }).service.snapshot(req);
        expect(snap.session.status).toMatchObject({ state: 'available', value: status });
        expect(snap.tmux.presence).toMatchObject({ state: 'available', value: 'session-exists' });
      },
    );

    it.each(['running', 'detached', 'process_exited', 'recovery_required', 'error'] as const)(
      'status %s with tmux answering "no session" -> session-missing',
      async (status) => {
        const snap = await build({ rec: record({ status }), tmux: async () => Promise.reject(new SessionNotFoundError('x')) }).service.snapshot(req);
        expect(snap.tmux.presence).toMatchObject({ state: 'available', value: 'session-missing' });
        for (const f of [snap.tmux.pane, snap.tmux.activityAt, snap.tmux.attachedClients, snap.tmux.size]) {
          expect(f).toMatchObject({ state: 'unavailable', reason: 'tmux-session-missing', source: 'tmux', checkedAt: 10_000 });
        }
      },
    );

    it('tmux not queryable -> unavailable tmux-unavailable (not missing), whatever the status', async () => {
      for (const failure of [new TmuxNotFoundError('no tmux'), new Error('spawn failed')]) {
        const snap = await build({ rec: record({ status: 'running' }), tmux: async () => Promise.reject(failure) }).service.snapshot(req);
        for (const f of Object.values(snap.tmux)) expect(f).toMatchObject({ state: 'unavailable', reason: 'tmux-unavailable', source: 'tmux' });
      }
    });

    it('paneDead -> session exists, pane available with exited:true', async () => {
      const snap = await build({ tmux: async () => ({ ...DETAILS, paneDead: true }) }).service.snapshot(req);
      expect(snap.tmux.presence).toMatchObject({ value: 'session-exists' });
      expect(snap.tmux.pane).toMatchObject({ state: 'available', value: { exited: true } });
    });

    it('queries tmux with the recorded tmux name only', async () => {
      const { service, tmux } = build();
      await service.snapshot(req);
      expect(tmux).toHaveBeenCalledWith('termhub-abc');
    });
  });

  describe('agents', () => {
    it('shell: agent and usage unsupported shell-session; no detection, no usage read', async () => {
      const { service, agents, usage } = build({ rec: record({ agentType: 'shell', startupConfig: { version: 1, mode: 'shell' } }), externalId: null });
      const snap = await service.snapshot(req);
      expect(snap.agent.installation).toMatchObject({ state: 'unsupported', reason: 'shell-session' });
      expect(snap.usage.usedTokens).toMatchObject({ state: 'unsupported', reason: 'shell-session' });
      expect(snap.usage.contextLimit).toMatchObject({ state: 'unsupported', reason: 'shell-session' });
      expect(snap.session.conversationIdTail).toMatchObject({ state: 'unsupported', reason: 'shell-session' });
      expect(snap.session.startupMode).toMatchObject({ value: 'shell' });
      expect(agents).not.toHaveBeenCalled();
      expect(usage).not.toHaveBeenCalled();
    });

    it('codex: usage unsupported not-claude-code, installation from detection', async () => {
      const { service, usage } = build({ rec: record({ agentType: 'codex' }) });
      const snap = await service.snapshot(req);
      expect(snap.usage.usedTokens).toMatchObject({ state: 'unsupported', reason: 'not-claude-code' });
      expect(snap.usage.contextLimit).toMatchObject({ state: 'unsupported', reason: 'not-claude-code' });
      expect(usage).not.toHaveBeenCalled();
      expect(snap.agent.installation).toMatchObject({ state: 'available' });
    });

    it.each([
      ['missing', 'unavailable', 'agent-missing'],
      ['unsupported', 'unsupported', 'agent-unsupported'],
      ['error', 'error', 'agent-detection-error'],
    ] as const)('detection %s -> %s %s', async (status, state, reason) => {
      const snap = await build({ agents: async () => [fakeInfo('claude-code', { status })] }).service.snapshot(req);
      expect(snap.agent.installation).toMatchObject({ state, reason, source: 'agent-detection' });
    });

    it('agent absent from the detection list -> agent-detection-error', async () => {
      const snap = await build({ agents: async () => [] }).service.snapshot(req);
      expect(snap.agent.installation).toMatchObject({ state: 'error', reason: 'agent-detection-error' });
    });

    it('conversation id: none recorded -> unknown no-external-session; malformed too', async () => {
      for (const w of [{ externalId: null }, { externalId: null, malformed: true }]) {
        const snap = await build(w).service.snapshot(req);
        expect(snap.session.conversationIdTail).toMatchObject({ state: 'unknown', reason: 'no-external-session' });
      }
    });

    it.each([
      ['not-claude-code', 'unsupported', 'not-claude-code'],
      ['no-external-session', 'unknown', 'no-external-session'],
      ['not-found', 'unavailable', 'transcript-not-found'],
      ['error', 'error', 'internal'],
    ] as const)('usage %s maps to %s %s; contextLimit never available', async (code, state, reason) => {
      const snap = await build({ usage: async () => ({ available: false, reason: code, checkedAt: 1 }) }).service.snapshot(req);
      expect(snap.usage.usedTokens).toMatchObject({ state, reason, source: 'claude-transcript' });
      expect(snap.usage.contextLimit.state).not.toBe('available');
      expect(JSON.stringify(snap.usage)).not.toContain('200000');
    });
  });

  describe('git', () => {
    it.each([
      [{ state: 'not-repository', directory: '/d', checkedAt: 1 }, 'unavailable', 'not-a-repository'],
      [{ state: 'missing', directory: '/d', checkedAt: 1 }, 'unavailable', 'directory-missing'],
      [{ state: 'unavailable', reason: 'git not installed', checkedAt: 1 }, 'unavailable', 'git-unavailable'],
      [{ state: 'error', directory: '/d', reason: 'boom', checkedAt: 1 }, 'error', 'internal'],
    ] as const)('%j -> %s %s', async (status, state, reason) => {
      const snap = await build({ git: async () => status }).service.snapshot(req);
      expect(snap.git.status).toMatchObject({ state, reason, source: 'git' });
      expect(JSON.stringify(snap)).not.toContain('git not installed');
    });
  });

  describe('source isolation', () => {
    const failing: [string, Partial<World>, (s: InspectorSnapshot) => Field<unknown>[]][] = [
      ['tmux', { tmux: () => new Promise<never>(() => undefined) }, (s) => Object.values(s.tmux)],
      ['agent', { agents: () => new Promise<never>(() => undefined) }, (s) => [s.agent.installation]],
      ['git', { git: () => new Promise<never>(() => undefined) }, (s) => [s.git.status]],
      ['usage', { usage: () => new Promise<never>(() => undefined) }, (s) => Object.values(s.usage)],
    ];

    it.each(failing)('a timed-out %s source yields timeout fields for that group only', async (_name, overrides, pick) => {
      vi.useFakeTimers();
      try {
        const { service } = build(overrides);
        const pending = service.snapshot(req);
        await vi.advanceTimersByTimeAsync(TIMEOUT + 1);
        const snap = await pending;
        for (const f of pick(snap)) expect(f).toMatchObject({ state: 'error', reason: 'timeout' });
        const others = allFields(snap).filter((f) => !pick(snap).includes(f));
        for (const f of others) expect(f.state === 'error' && f.reason === 'timeout').toBe(false);
        expect(snap.session.name.state).toBe('available');
      } finally {
        vi.useRealTimers();
      }
    });

    it.each([
      ['tmux', { tmux: () => Promise.reject(new Error('/secret/path boom')) }, (s: InspectorSnapshot) => Object.values(s.tmux)],
      ['agent', { agents: () => Promise.reject(new Error('boom')) }, (s: InspectorSnapshot) => [s.agent.installation]],
      ['git', { git: () => Promise.reject(new Error('boom')) }, (s: InspectorSnapshot) => [s.git.status]],
      ['usage', { usage: () => Promise.reject(new Error('boom')) }, (s: InspectorSnapshot) => Object.values(s.usage)],
    ] as [string, Partial<World>, (s: InspectorSnapshot) => Field<unknown>[]][])('a failing %s source -> error internal for that group only', async (name, overrides, pick) => {
      const snap = await build(overrides).service.snapshot(req);
      // A tmux error that is not "no such session" is a query failure (unavailable), the rest is an error field.
      for (const f of pick(snap)) expect(f).toMatchObject(name === 'tmux' ? { state: 'unavailable' } : { state: 'error', reason: 'internal' });
      expect(snap.session.name.state).toBe('available');
      expect(snap.history.state).toBe('available');
      expect(JSON.stringify(snap)).not.toContain('/secret/path');
    });

    it('a synchronously throwing events read degrades the history only', async () => {
      const { service, w } = build();
      w.events = new Proxy([], { get: () => { throw new Error('db'); } }) as never;
      const snap = await service.snapshot(req);
      expect(snap.history).toMatchObject({ state: 'error', reason: 'internal', source: 'session-events' });
      expect(snap.tmux.presence.state).toBe('available');
    });

    it('a source rejecting after its timeout causes no unhandled rejection', async () => {
      vi.useFakeTimers();
      const unhandled = vi.fn();
      process.on('unhandledRejection', unhandled);
      try {
        let rejectLate: (e: Error) => void = () => undefined;
        const { service } = build({ git: () => new Promise<never>((_, reject) => (rejectLate = reject)) });
        const pending = service.snapshot(req);
        await vi.advanceTimersByTimeAsync(TIMEOUT + 1);
        await pending;
        rejectLate(new Error('late'));
        vi.useRealTimers();
        await new Promise((resolve) => setImmediate(resolve));
        expect(unhandled).not.toHaveBeenCalled();
      } finally {
        process.off('unhandledRejection', unhandled);
        vi.useRealTimers();
      }
    });
  });

  describe('session lookup', () => {
    it('unknown session -> SessionNotFoundError, no source is read', async () => {
      const { service, tmux, git } = build({ rec: null });
      await expect(service.snapshot(req)).rejects.toBeInstanceOf(SessionNotFoundError);
      expect(tmux).not.toHaveBeenCalled();
      expect(git).not.toHaveBeenCalled();
    });

    it('database unavailable -> DatabaseUnavailableError (mapped by IPC)', async () => {
      const service = new InspectorService({
        database: { database: null },
        terminal: { getSessionInfo: vi.fn() },
        agents: { list: vi.fn() },
        git: { status: vi.fn() },
        claudeUsage: { status: vi.fn() },
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      });
      await expect(service.snapshot(req)).rejects.toBeInstanceOf(DatabaseUnavailableError);
    });

    it('a session deleted mid-read degrades fields without an unhandled throw', async () => {
      const { service, w } = build({ git: async () => { throw new Error('session gone'); } });
      w.usage = async () => { throw new Error('session gone'); };
      const snap = await service.snapshot(req);
      expect(snap.git.status.state).toBe('error');
      expect(snap.usage.usedTokens.state).toBe('error');
    });
  });

  describe('concurrency', () => {
    it('concurrent identical requests share one snapshot and one read per source', async () => {
      const { service, tmux, git } = build();
      const [a, b] = await Promise.all([service.snapshot(req), service.snapshot(req)]);
      expect(a).toBe(b);
      expect(tmux).toHaveBeenCalledTimes(1);
      expect(git).toHaveBeenCalledTimes(1);
    });

    it('refresh:true is never served by a non-refresh in-flight snapshot, and vice versa', async () => {
      const { service, agents } = build();
      const [plain, refreshed] = await Promise.all([service.snapshot(req), service.snapshot({ ...req, refresh: true })]);
      expect(plain).not.toBe(refreshed);
      expect(agents).toHaveBeenCalledTimes(2);
      expect(agents.mock.calls.map((c) => c[0]?.refresh === true).sort()).toEqual([false, true]);
    });

    it('no cache: a later request is read again', async () => {
      const { service, tmux } = build();
      await service.snapshot(req);
      await service.snapshot(req);
      expect(tmux).toHaveBeenCalledTimes(2);
    });

    it('a failed build is not kept in flight', async () => {
      const { service, w } = build({ rec: null });
      await expect(service.snapshot(req)).rejects.toThrow();
      w.rec = record();
      await expect(service.snapshot(req)).resolves.toMatchObject({ sessionId: SID });
    });
  });

  describe('read-only', () => {
    it('only read methods of the collaborators are ever touched, over many snapshots', async () => {
      const { service, accessed } = build({ events: [{ id: 'e', sessionId: SID, eventType: 'created', payload: null, createdAt: 1 }] });
      const first = JSON.stringify(await service.snapshot(req));
      for (let i = 0; i < 25; i += 1) await service.snapshot({ ...req, refresh: i % 2 === 0 });
      expect(JSON.stringify(await service.snapshot(req))).toBe(first);
      const touched = [...accessed].map((entry) => entry.split('.')[1]!);
      for (const name of touched) expect(MUTATORS).not.toContain(name);
      expect([...accessed].sort()).toEqual(
        [
          'agentSessions.getBySession',
          'agents.list',
          'claudeUsage.status',
          'git.status',
          'sessions.getById',
          'sessions.listEvents',
          'terminal.getSessionInfo',
        ].sort(),
      );
    });
  });

  describe('logging', () => {
    it('logs session id, source names, states and durations only', async () => {
      const { service, logger } = build({ git: async () => { throw new Error('/Users/me/secret failed'); } });
      await service.snapshot(req);
      const logged = JSON.stringify([logger.info.mock.calls, logger.warn.mock.calls]);
      expect(logged).toContain(SID);
      expect(logged).toContain('git');
      expect(logged).not.toContain('/Users/me/secret');
      expect(logged).not.toContain(FULL_EXTERNAL_ID);
    });
  });
});

afterEach(() => vi.useRealTimers());
