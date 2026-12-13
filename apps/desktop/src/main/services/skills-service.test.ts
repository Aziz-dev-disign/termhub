import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TermHubDatabase } from '@termhub/database';
import type { ScanSkillsOptions, SkillRecord, SkillsEngine, SkillsIndexSnapshot, SkillsScanResult } from '@termhub/agents';
import type { AgentInfo, GitStatus, SkillEntry, SkillsInvalidatedEvent, SkillsReady } from '@termhub/shared';
import { SKILLS_INDEX_PREFERENCE_KEY } from '@termhub/shared/constants';
import { toIpcFailure } from '../ipc/error-mapping';
import type { Logger } from '../logger';
import {
  parseSkillsSnapshot,
  SKILLS_CANCELLED_LIST_MESSAGE,
  SKILLS_UNEXPECTED_LIST_MESSAGE,
  SKILLS_UNEXPECTED_READ_MESSAGE,
  SkillsService,
  type SkillsWatcher,
} from './skills-service';

const PID = '3b241101-e2bb-4255-8caf-4136c566a962';
const PID2 = '9c858901-8a57-4791-81fe-4c455b099bc9';
const OTHER = '00000000-0000-4000-8000-0000000000ff';
const SECRET = '/Users/someone/secret-project';
const SKILL_NAME = 'very-secret-skill-name';
const ROOTS = { home: '/Users/someone', etcRoot: '/etc', claudeManagedRoot: '/managed', codexHome: null };

function entry(index: number, overrides: Partial<SkillEntry> = {}): SkillEntry {
  return {
    id: `k${index}`,
    agent: 'claude-code',
    format: 'claude-skill',
    scope: 'user',
    source: 'documented',
    compatibility: 'confirmed',
    name: `${SKILL_NAME}-${index}`,
    nameOrigin: 'frontmatter',
    invocation: `/${SKILL_NAME}-${index}`,
    description: 'desc',
    path: `${SECRET}/.claude/skills/${SKILL_NAME}-${index}/SKILL.md`,
    symlinkTarget: null,
    modifiedAt: 1,
    size: 10,
    fingerprint: `fp${index}`,
    fields: ['name'],
    supportingFiles: { scripts: 0, references: 0, assets: 0, other: 0, truncated: false },
    duplicateOf: [],
    shadowedBy: null,
    identicalTo: [],
    change: 'new',
    state: 'ok',
    warnings: [],
    ...overrides,
  };
}

function record(index: number): SkillRecord {
  const e = entry(index);
  return { entry: e, absolutePath: e.path, confinementRoot: `${SECRET}/.claude/skills/${e.name}`, dev: 1, ino: index };
}

function snapshot(indexedAt: number, count = 1): SkillsIndexSnapshot {
  return {
    version: 1,
    indexedAt,
    items: Array.from({ length: count }, (_, i) => ({
      key: `claude-code|claude-skill|${SECRET}/${i}`,
      agent: 'claude-code' as const,
      format: 'claude-skill' as const,
      scope: 'user' as const,
      name: `${SKILL_NAME}-${i}`,
      description: null,
      path: `${SECRET}/${i}`,
      fingerprint: `fp${i}`,
    })),
  };
}

function ready(checkedAt: number, records: SkillRecord[] = [record(0), record(1)], watchRoots = [`${SECRET}/root-a`]): SkillsScanResult {
  return {
    state: 'ready',
    checkedAt,
    records,
    removed: [],
    locations: [],
    notIndexed: ['claude-plugins'],
    truncated: false,
    snapshot: snapshot(checkedAt, records.length),
    watchRoots,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

interface FakeWatcher extends SkillsWatcher {
  root: string;
  fire: () => void;
  error: (err: unknown) => void;
  close: ReturnType<typeof vi.fn<() => void>>;
}

function setup(
  options: {
    scan?: (opts: ScanSkillsOptions) => Promise<SkillsScanResult>;
    read?: SkillsEngine['read'];
    resolveRevealPath?: SkillsEngine['resolveRevealPath'];
    databaseOpen?: boolean;
    stored?: unknown;
    setThrows?: boolean;
    getThrows?: boolean;
    gitStatus?: (directory: string) => Promise<GitStatus>;
    listAgents?: () => Promise<readonly AgentInfo[]>;
    scansTotal?: number;
    watchThrowsFor?: string;
  } = {},
) {
  let now = 10_000;
  let scanCounter = 0;
  const projects = new Map([
    [PID, { id: PID, path: `${SECRET}/app` }],
    [PID2, { id: PID2, path: `${SECRET}/other` }],
  ]);
  const prefs = new Map<string, unknown>();
  if (options.stored !== undefined) prefs.set(SKILLS_INDEX_PREFERENCE_KEY, options.stored);
  const preferences = {
    get: vi.fn((key: string) => {
      if (options.getThrows) throw new Error(`SQLITE_ERROR ${SECRET}`);
      return prefs.has(key) ? { key, value: prefs.get(key), updatedAt: 0 } : null;
    }),
    set: vi.fn((key: string, value: unknown) => {
      if (options.setThrows) throw new Error(`SQLITE_FULL ${SECRET}`);
      prefs.set(key, value);
    }),
  };
  const db = { projects: { get: (id: string) => projects.get(id) ?? null }, preferences } as unknown as TermHubDatabase;
  const provider: { database: TermHubDatabase | null } = { database: options.databaseOpen === false ? null : db };
  const scan = vi.fn<SkillsEngine['scan']>(options.scan ?? (async () => ready(now)));
  const read = vi.fn<SkillsEngine['read']>(
    options.read ??
      (async (rec) => ({
        kind: 'markdown',
        body: 'body',
        frontmatter: null,
        truncated: false,
        invalidUtf8: false,
        fingerprint: rec.entry.fingerprint,
        checkedAt: now,
      })),
  );
  const resolveRevealPath = vi.fn<SkillsEngine['resolveRevealPath']>(
    options.resolveRevealPath ?? (async (rec) => ({ ok: true, absolutePath: rec.absolutePath })),
  );
  const gitStatus = vi.fn(
    options.gitStatus ??
      (async (directory: string): Promise<GitStatus> => ({ state: 'not-repository', directory, checkedAt: now })),
  );
  const listAgents = vi.fn(
    options.listAgents ??
      (async (): Promise<readonly AgentInfo[]> => [
        agentInfo('claude-code', 'available'),
        agentInfo('codex', 'missing'),
      ]),
  );
  const logger: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const showItemInFolder = vi.fn();
  const watchers: FakeWatcher[] = [];
  const watchFactory = vi.fn((root: string, listener: () => void): SkillsWatcher => {
    if (options.watchThrowsFor === root) throw new Error(`EMFILE ${root}`);
    let onError: (err: unknown) => void = () => undefined;
    const watcher: FakeWatcher = {
      root,
      fire: listener,
      error: (err) => onError(err),
      close: vi.fn<() => void>(),
      on: (_event, cb) => {
        onError = cb;
        return watcher;
      },
    };
    watchers.push(watcher);
    return watcher;
  });
  const service = new SkillsService({
    database: provider,
    engine: { scan, read, resolveRevealPath },
    roots: ROOTS,
    git: { status: gitStatus },
    listAgents,
    logger,
    showItemInFolder,
    watchFactory,
    now: () => now,
    newScanId: () => `00000000-0000-4000-8000-${String(++scanCounter).padStart(12, '0')}`,
    ...(options.scansTotal !== undefined ? { scansTotal: options.scansTotal } : {}),
  });
  return {
    service,
    scan,
    read,
    resolveRevealPath,
    gitStatus,
    listAgents,
    logger,
    showItemInFolder,
    watchFactory,
    watchers,
    preferences,
    prefs,
    provider,
    projects,
    advance: (ms: number) => (now += ms),
  };
}

function agentInfo(agentType: AgentInfo['agentType'], status: AgentInfo['status']): AgentInfo {
  return {
    agentType,
    name: agentType,
    status,
    path: status === 'available' ? `${SECRET}/bin/${agentType}` : null,
    version: null,
    reason: null,
    capabilities: {} as AgentInfo['capabilities'],
    docsUrl: 'https://example.com',
  };
}

async function listReady(service: SkillsService, projectId: string | null = null, force = false): Promise<SkillsReady> {
  const listing = await service.list({ projectId, force });
  if (listing.state !== 'ready') throw new Error(`expected ready, got ${listing.state}`);
  return listing;
}

function expectNoSensitiveLogs(logger: Logger): void {
  const calls = [
    ...(logger.info as ReturnType<typeof vi.fn>).mock.calls,
    ...(logger.warn as ReturnType<typeof vi.fn>).mock.calls,
    ...(logger.error as ReturnType<typeof vi.fn>).mock.calls,
  ];
  const text = JSON.stringify(calls);
  expect(text).not.toContain(SECRET);
  expect(text).not.toContain(SKILL_NAME);
  expect(text).not.toContain('/Users');
}

afterEach(() => {
  vi.useRealTimers();
});

describe('SkillsService.list', () => {
  it('global scope: no project, injected roots, identity and agents installed mapping', async () => {
    const { service, scan, gitStatus } = setup({
      listAgents: async () => [agentInfo('claude-code', 'unsupported'), agentInfo('codex', 'error')],
    });
    const listing = await listReady(service);
    expect(scan).toHaveBeenCalledWith(expect.objectContaining({ roots: ROOTS, project: null, previous: null }));
    expect(gitStatus).not.toHaveBeenCalled();
    expect(listing).toMatchObject({
      state: 'ready',
      projectId: null,
      scanId: '00000000-0000-4000-8000-000000000001',
      indexedBefore: null,
      notIndexed: ['claude-plugins'],
      truncated: false,
      agents: [
        { agent: 'claude-code', installed: true },
        { agent: 'codex', installed: null },
      ],
    });
    expect(listing.entries.map((e) => e.id)).toEqual(['k0', 'k1']);
  });

  it('maps available -> true, missing -> false, absent -> null', async () => {
    const { service } = setup({ listAgents: async () => [agentInfo('claude-code', 'available')] });
    expect((await listReady(service)).agents).toEqual([
      { agent: 'claude-code', installed: true },
      { agent: 'codex', installed: null },
    ]);
    const second = setup();
    expect((await listReady(second.service)).agents).toEqual([
      { agent: 'claude-code', installed: true },
      { agent: 'codex', installed: false },
    ]);
  });

  it('agent detection failing or hanging never blocks the listing (installed: null)', async () => {
    const failing = setup({ listAgents: async () => Promise.reject(new Error(SECRET)) });
    expect((await listReady(failing.service)).agents.every((a) => a.installed === null)).toBe(true);

    vi.useFakeTimers();
    const hanging = setup({ listAgents: () => new Promise(() => undefined) });
    const pending = hanging.service.list({ projectId: null });
    await vi.advanceTimersByTimeAsync(5_000);
    const listing = await pending;
    expect(listing.state === 'ready' && listing.agents.every((a) => a.installed === null)).toBe(true);
  });

  it('project scope: resolves the folder and the repository root from Git', async () => {
    const { service, scan, gitStatus } = setup({
      gitStatus: async (directory) =>
        ({ state: 'repository', directory, root: `${SECRET}/root`, checkedAt: 1 }) as unknown as GitStatus,
    });
    const listing = await listReady(service, PID);
    expect(gitStatus).toHaveBeenCalledWith(`${SECRET}/app`);
    expect(scan).toHaveBeenCalledWith(
      expect.objectContaining({ project: { directory: `${SECRET}/app`, repoRoot: `${SECRET}/root` } }),
    );
    expect(listing.projectId).toBe(PID);
  });

  it('Git unavailable or throwing never fails the listing (repoRoot null)', async () => {
    for (const gitStatus of [
      async (): Promise<GitStatus> => ({ state: 'unavailable', reason: 'no git', checkedAt: 1 }),
      async (): Promise<GitStatus> => Promise.reject(new Error('boom')),
    ]) {
      const { service, scan } = setup({ gitStatus });
      await listReady(service, PID);
      expect(scan).toHaveBeenCalledWith(expect.objectContaining({ project: { directory: `${SECRET}/app`, repoRoot: null } }));
    }
  });

  it('unknown project -> PROJECT_NOT_FOUND; project scope with the database closed -> DATABASE_UNAVAILABLE', async () => {
    const { service, scan } = setup();
    await expect(service.list({ projectId: OTHER })).rejects.toSatisfy(
      (err) => toIpcFailure(err).ok === false && (toIpcFailure(err) as { error: { code: string } }).error.code === 'PROJECT_NOT_FOUND',
    );
    expect(scan).not.toHaveBeenCalled();
    const closed = setup({ databaseOpen: false });
    await expect(closed.service.list({ projectId: PID })).rejects.toMatchObject({ name: 'DatabaseUnavailableError' });
    // Global listing still works without the database (no persistence).
    await listReady(closed.service);
  });

  it('cache per scope key (global / projectId) unless force; expires after SKILLS_CACHE_MS', async () => {
    const { service, scan, advance } = setup();
    const first = await listReady(service);
    advance(1_000);
    expect(await listReady(service)).toBe(first);
    expect(scan).toHaveBeenCalledTimes(1);
    const project = await listReady(service, PID);
    expect(project.scanId).not.toBe(first.scanId);
    const project2 = await listReady(service, PID2);
    expect(project2.scanId).not.toBe(project.scanId);
    expect(scan).toHaveBeenCalledTimes(3);
    expect(await listReady(service, PID)).toBe(project);
    const forced = await listReady(service, null, true);
    expect(forced.scanId).not.toBe(first.scanId);
    advance(3_000);
    await listReady(service, PID);
    expect(scan).toHaveBeenCalledTimes(5);
  });

  it('shares an in-flight scan per scope; a forced call supersedes it and both callers get the newer scan', async () => {
    const pending: Array<{ opts: ScanSkillsOptions; resolve: (r: SkillsScanResult) => void }> = [];
    const { service, scan } = setup({
      scan: (opts) =>
        new Promise((resolve) => {
          pending.push({ opts, resolve });
          opts.signal?.addEventListener('abort', () => resolve({ state: 'cancelled', checkedAt: 1 }));
        }),
    });
    const a = service.list({ projectId: null });
    const b = service.list({ projectId: null });
    await flush();
    expect(scan).toHaveBeenCalledTimes(1);
    const forced = service.list({ projectId: null, force: true });
    await flush();
    expect(pending[0]!.opts.signal?.aborted).toBe(true);
    await flush();
    expect(scan).toHaveBeenCalledTimes(2);
    pending[1]!.resolve(ready(5));
    const [ra, rb, rf] = await Promise.all([a, b, forced]);
    expect(ra).toBe(rf);
    expect(rb).toBe(rf);
    expect(scan).toHaveBeenCalledTimes(2);
  });

  it('scans are serialized (each merges into the single persisted index)', async () => {
    const gate = deferred<SkillsScanResult>();
    let calls = 0;
    const { service, scan } = setup({
      scan: async (opts) => {
        calls += 1;
        return calls === 1 ? gate.promise : ready(2, [record(0)], []);
      },
    });
    const global = service.list({ projectId: null });
    const project = service.list({ projectId: PID });
    await flush();
    expect(scan).toHaveBeenCalledTimes(1);
    gate.resolve(ready(1));
    await global;
    await project;
    expect(scan).toHaveBeenCalledTimes(2);
    // The second scan saw the index written by the first one.
    expect(scan.mock.calls[1]![0].previous).toEqual(snapshot(1, 2));
  });

  it('engine error / throw -> fixed error listing; dispose -> fixed cancelled listing', async () => {
    const errored = setup({ scan: async () => ({ state: 'error', reason: `EACCES ${SECRET}`, checkedAt: 7 }) });
    const listing = await errored.service.list({ projectId: null });
    expect(listing).toEqual({ state: 'error', projectId: null, message: SKILLS_UNEXPECTED_LIST_MESSAGE, checkedAt: 10_000 });
    expect(JSON.stringify(listing)).not.toContain(SECRET);

    const thrown = setup({ scan: async () => Promise.reject(new Error(SECRET)) });
    expect(await thrown.service.list({ projectId: null })).toMatchObject({ state: 'error', message: SKILLS_UNEXPECTED_LIST_MESSAGE });

    const disposed = setup({
      scan: (opts) =>
        new Promise((resolve) => opts.signal?.addEventListener('abort', () => resolve({ state: 'cancelled', checkedAt: 1 }))),
    });
    const running = disposed.service.list({ projectId: null });
    await flush();
    disposed.service.dispose();
    expect(await running).toMatchObject({ state: 'error', message: SKILLS_CANCELLED_LIST_MESSAGE });
    expectNoSensitiveLogs(errored.logger);
    expectNoSensitiveLogs(thrown.logger);
  });

  it('keeps entry ids within k\\d{1,5}: more records than MAX_SKILLS_ENTRIES are cut and flagged truncated', async () => {
    const many = Array.from({ length: 2001 }, (_, i) => record(i));
    const { service } = setup({ scan: async () => ready(1, many) });
    const listing = await listReady(service);
    expect(listing.entries).toHaveLength(2000);
    expect(listing.truncated).toBe(true);
  });
});

describe('SkillsService persisted index (D9)', () => {
  it('reads and validates the stored snapshot, passes it as previous, sets indexedBefore and persists the new one', async () => {
    const stored = snapshot(5_000, 1);
    const { service, scan, preferences, prefs } = setup({ stored });
    const listing = await listReady(service);
    expect(scan.mock.calls[0]![0].previous).toEqual(stored);
    expect(listing.indexedBefore).toBe(5_000);
    expect(preferences.set).toHaveBeenCalledWith(SKILLS_INDEX_PREFERENCE_KEY, snapshot(10_000, 2));
    expect(prefs.get(SKILLS_INDEX_PREFERENCE_KEY)).toEqual(snapshot(10_000, 2));
    // Next scan: previous is the index just written.
    const next = await listReady(service, null, true);
    expect(scan.mock.calls[1]![0].previous).toEqual(snapshot(10_000, 2));
    expect(next.indexedBefore).toBe(10_000);
  });

  it('a corrupt or invalid snapshot is ignored (previous null), logged as a state only', async () => {
    for (const stored of [
      'garbage',
      { version: 2, indexedAt: 1, items: [] },
      { version: 1, indexedAt: -1, items: [] },
      { version: 1, indexedAt: 1, items: [{ key: 'x' }] },
      { ...snapshot(1), items: [{ ...snapshot(1).items[0]!, agent: 'gemini' }] },
    ]) {
      const { service, scan, logger } = setup({ stored });
      const listing = await listReady(service);
      expect(scan.mock.calls[0]![0].previous).toBeNull();
      expect(listing.indexedBefore).toBeNull();
      expect(logger.warn).toHaveBeenCalledWith('skills index ignored', { state: 'invalid' });
    }
    expect(parseSkillsSnapshot(snapshot(3, 2))).toEqual(snapshot(3, 2));
  });

  it('a database read or write failure is tolerated: the listing is still returned', async () => {
    const failingWrite = setup({ setThrows: true });
    await listReady(failingWrite.service);
    expect(failingWrite.logger.warn).toHaveBeenCalledWith('skills index not saved', { state: 'error' });
    // The in-memory index is used next time.
    const next = await listReady(failingWrite.service, null, true);
    expect(failingWrite.scan.mock.calls[1]![0].previous).toEqual(snapshot(10_000, 2));
    expect(next.indexedBefore).toBe(10_000);
    expectNoSensitiveLogs(failingWrite.logger);

    const failingRead = setup({ getThrows: true });
    await listReady(failingRead.service);
    expect(failingRead.scan.mock.calls[0]![0].previous).toBeNull();
    expectNoSensitiveLogs(failingRead.logger);
  });

  it('database unavailable: no persistence, the previous index is kept in memory', async () => {
    const { service, scan, preferences } = setup({ databaseOpen: false });
    await listReady(service);
    await listReady(service, null, true);
    expect(preferences.set).not.toHaveBeenCalled();
    expect(scan.mock.calls[1]![0].previous).toEqual(snapshot(10_000, 2));
  });
});

describe('SkillsService.read / reveal', () => {
  it('read resolves the record by id and adds the scan identity', async () => {
    const { service, read } = setup();
    const { scanId } = await listReady(service);
    const content = await service.read({ scanId, entryId: 'k1' }, 1);
    expect(read).toHaveBeenCalledWith(expect.objectContaining({ absolutePath: record(1).absolutePath }), expect.anything());
    expect(content).toMatchObject({ kind: 'markdown', scanId, entryId: 'k1', fingerprint: 'fp1', body: 'body' });
  });

  it('STALE_SCAN for an unknown scan, an evicted scan, an out-of-range or non-canonical id', async () => {
    const { service } = setup({ scansTotal: 2 });
    const first = await listReady(service);
    await listReady(service, PID);
    await listReady(service, PID2);
    const code = async (p: Promise<unknown>) => {
      try {
        await p;
        return 'resolved';
      } catch (err) {
        const result = toIpcFailure(err);
        return result.ok ? 'ok' : result.error.code;
      }
    };
    expect(await code(service.read({ scanId: first.scanId, entryId: 'k0' }, 1))).toBe('STALE_SCAN');
    expect(await code(service.reveal({ scanId: first.scanId, entryId: 'k0' }))).toBe('STALE_SCAN');
    expect(await code(service.read({ scanId: OTHER, entryId: 'k0' }, 1))).toBe('STALE_SCAN');
    const current = await listReady(service, PID2);
    for (const entryId of ['k2', 'k01', 'k00', 'k99999']) {
      expect(await code(service.read({ scanId: current.scanId, entryId }, 1)), entryId).toBe('STALE_SCAN');
      expect(await code(service.reveal({ scanId: current.scanId, entryId })), entryId).toBe('STALE_SCAN');
    }
  });

  it('a newer read of the same window aborts the previous one; other windows are untouched', async () => {
    const signals: AbortSignal[] = [];
    const gates: Array<() => void> = [];
    const { service } = setup({
      read: (rec, opts) =>
        new Promise((resolve) => {
          signals.push(opts!.signal!);
          gates.push(() =>
            resolve({ kind: 'markdown', body: 'b', frontmatter: null, truncated: false, invalidUtf8: false, fingerprint: rec.entry.fingerprint, checkedAt: 1 }),
          );
        }),
    });
    const { scanId } = await listReady(service);
    const first = service.read({ scanId, entryId: 'k0' }, 1);
    const other = service.read({ scanId, entryId: 'k0' }, 2);
    const second = service.read({ scanId, entryId: 'k1' }, 1);
    expect(signals[0]!.aborted).toBe(true);
    expect(signals[1]!.aborted).toBe(false);
    expect(signals[2]!.aborted).toBe(false);
    gates.forEach((g) => g());
    expect(await first).toMatchObject({ kind: 'error', entryId: 'k0' });
    expect(await second).toMatchObject({ kind: 'markdown', entryId: 'k1' });
    expect(await other).toMatchObject({ kind: 'markdown', entryId: 'k0' });
    // A destroyed window aborts its in-flight read.
    const pending = service.read({ scanId, entryId: 'k0' }, 3);
    service.releaseSender(3);
    expect(signals[3]!.aborted).toBe(true);
    gates[3]!();
    expect(await pending).toMatchObject({ kind: 'error' });
  });

  it('an engine read failure becomes a fixed error content', async () => {
    const { service, logger } = setup({ read: async () => Promise.reject(new Error(`EACCES ${SECRET}`)) });
    const { scanId } = await listReady(service);
    const content = await service.read({ scanId, entryId: 'k0' }, 1);
    expect(content).toMatchObject({ kind: 'error', message: SKILLS_UNEXPECTED_READ_MESSAGE, scanId, entryId: 'k0' });
    expect(JSON.stringify(content)).not.toContain(SECRET);
    expectNoSensitiveLogs(logger);
  });

  it('reveal: ok -> showItemInFolder only; not-on-disk / outside-skill-root -> typed errors', async () => {
    const results = [
      { ok: true as const, absolutePath: `${SECRET}/resolved/SKILL.md` },
      { ok: false as const, reason: 'not-on-disk' as const },
      { ok: false as const, reason: 'outside-skill-root' as const },
    ];
    const { service, showItemInFolder, resolveRevealPath } = setup({ resolveRevealPath: async () => results.shift()! });
    const { scanId } = await listReady(service);
    await service.reveal({ scanId, entryId: 'k0' });
    expect(resolveRevealPath).toHaveBeenCalledWith(expect.objectContaining({ absolutePath: record(0).absolutePath }));
    expect(showItemInFolder).toHaveBeenCalledWith(`${SECRET}/resolved/SKILL.md`);
    const codeOf = async () => {
      try {
        await service.reveal({ scanId, entryId: 'k0' });
        return 'ok';
      } catch (err) {
        const result = toIpcFailure(err);
        return result.ok ? 'ok' : result.error.code;
      }
    };
    expect(await codeOf()).toBe('NOT_ON_DISK');
    expect(await codeOf()).toBe('OUTSIDE_SKILL_ROOT');
    expect(showItemInFolder).toHaveBeenCalledTimes(1);
  });

  it('reveal: an unexpected failure gives a generic message (never a path)', async () => {
    const { service, showItemInFolder, logger } = setup({
      resolveRevealPath: async () => Promise.reject(new Error(`ENOENT ${SECRET}`)),
    });
    const { scanId } = await listReady(service);
    const err = await service.reveal({ scanId, entryId: 'k0' }).catch((e: unknown) => e);
    expect((err as Error).message).not.toContain(SECRET);
    expect(toIpcFailure(err)).toEqual({ ok: false, error: { code: 'INTERNAL_ERROR', message: 'Internal error' } });
    expect(showItemInFolder).not.toHaveBeenCalled();
    expectNoSensitiveLogs(logger);
  });
});

describe('SkillsService.watch', () => {
  it('watches the latest scan roots (scanning first if needed), coalesces events and notifies only that window', async () => {
    vi.useFakeTimers();
    const { service, scan, watchers, watchFactory, advance } = setup({
      scan: async () => ready(1, [record(0)], [`${SECRET}/root-a`, `${SECRET}/root-b`]),
    });
    const sent1: SkillsInvalidatedEvent[] = [];
    const sent2: SkillsInvalidatedEvent[] = [];
    await service.watch({ active: true, projectId: null }, 1, (e) => sent1.push(e));
    expect(scan).toHaveBeenCalledTimes(1);
    expect(watchFactory.mock.calls.map((c) => c[0])).toEqual([`${SECRET}/root-a`, `${SECRET}/root-b`]);
    await service.watch({ active: true, projectId: PID }, 2, (e) => sent2.push(e));
    expect(watchers).toHaveLength(4);

    // Burst of events on window 1's watchers -> one invalidation after the debounce.
    watchers[0]!.fire();
    watchers[1]!.fire();
    watchers[0]!.fire();
    await vi.advanceTimersByTimeAsync(499);
    expect(sent1).toHaveLength(0);
    advance(500);
    await vi.advanceTimersByTimeAsync(1);
    expect(sent1).toEqual([{ projectId: null, at: 10_500 }]);
    expect(sent2).toHaveLength(0);
    // The scope cache was invalidated: the next list scans again.
    const before = scan.mock.calls.length;
    await service.list({ projectId: null });
    expect(scan).toHaveBeenCalledTimes(before + 1);
  });

  it('re-arms when the next scan of the scope returns different roots', async () => {
    let roots = [`${SECRET}/a`, `${SECRET}/b`];
    const { service, watchers } = setup({ scan: async () => ready(1, [record(0)], roots) });
    await service.watch({ active: true, projectId: null }, 1, () => undefined);
    expect(watchers.map((w) => w.root)).toEqual([`${SECRET}/a`, `${SECRET}/b`]);
    roots = [`${SECRET}/b`, `${SECRET}/c`];
    await service.list({ projectId: null, force: true });
    expect(watchers[0]!.close).toHaveBeenCalledTimes(1);
    expect(watchers[1]!.close).not.toHaveBeenCalled();
    expect(watchers.map((w) => w.root)).toEqual([`${SECRET}/a`, `${SECRET}/b`, `${SECRET}/c`]);
    // Same roots again: nothing re-created.
    await service.list({ projectId: null, force: true });
    expect(watchers).toHaveLength(3);
  });

  it('uses the roots of an existing ready scan without scanning again', async () => {
    const { service, scan, watchers } = setup();
    await listReady(service);
    await service.watch({ active: true, projectId: null }, 1, () => undefined);
    expect(scan).toHaveBeenCalledTimes(1);
    expect(watchers.map((w) => w.root)).toEqual([`${SECRET}/root-a`]);
  });

  it('deactivate, window destroyed and dispose close every watcher and timer', async () => {
    vi.useFakeTimers();
    const { service, watchers } = setup({ scan: async () => ready(1, [record(0)], [`${SECRET}/a`, `${SECRET}/b`]) });
    const sent: SkillsInvalidatedEvent[] = [];
    await service.watch({ active: true, projectId: null }, 1, (e) => sent.push(e));
    watchers[0]!.fire();
    await service.watch({ active: false, projectId: null }, 1, () => undefined);
    expect(watchers.slice(0, 2).every((w) => w.close.mock.calls.length === 1)).toBe(true);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sent).toHaveLength(0);

    await service.watch({ active: true, projectId: null }, 2, (e) => sent.push(e));
    service.releaseSender(2);
    expect(watchers.slice(2, 4).every((w) => w.close.mock.calls.length === 1)).toBe(true);

    await service.watch({ active: true, projectId: null }, 3, (e) => sent.push(e));
    await service.watch({ active: true, projectId: PID }, 4, (e) => sent.push(e));
    watchers[4]!.fire();
    service.dispose();
    expect(watchers.every((w) => w.close.mock.calls.length === 1)).toBe(true);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sent).toHaveLength(0);
    // After dispose, a new watch request watches nothing.
    await service.watch({ active: true, projectId: null }, 5, () => undefined);
    expect(watchers).toHaveLength(8);
  });

  it('switching scope for a window closes the previous scope watchers', async () => {
    const { service, watchers } = setup();
    await service.watch({ active: true, projectId: null }, 1, () => undefined);
    await service.watch({ active: true, projectId: PID }, 1, () => undefined);
    expect(watchers[0]!.close).toHaveBeenCalledTimes(1);
    expect(watchers).toHaveLength(2);
    expect(watchers[1]!.close).not.toHaveBeenCalled();
  });

  it('a watcher error or a failing watch is tolerated: that watcher only is dropped', async () => {
    vi.useFakeTimers();
    const { service, watchers, logger } = setup({
      watchThrowsFor: `${SECRET}/c`,
      scan: async () => ready(1, [record(0)], [`${SECRET}/a`, `${SECRET}/b`, `${SECRET}/c`]),
    });
    const sent: SkillsInvalidatedEvent[] = [];
    await service.watch({ active: true, projectId: null }, 1, (e) => sent.push(e));
    expect(watchers).toHaveLength(2);
    watchers[0]!.error(Object.assign(new Error(`EMFILE ${SECRET}/a`), { code: 'EMFILE' }));
    expect(watchers[0]!.close).toHaveBeenCalledTimes(1);
    watchers[1]!.fire();
    await vi.advanceTimersByTimeAsync(500);
    expect(sent).toHaveLength(1);
    service.dispose();
    expect(watchers[0]!.close).toHaveBeenCalledTimes(1);
    expect(watchers[1]!.close).toHaveBeenCalledTimes(1);
    expectNoSensitiveLogs(logger);
  });

  it('a throwing sender never breaks the service', async () => {
    vi.useFakeTimers();
    const { service, watchers } = setup();
    await service.watch({ active: true, projectId: null }, 1, () => {
      throw new Error('destroyed');
    });
    watchers[0]!.fire();
    await vi.advanceTimersByTimeAsync(500);
    await expect(service.list({ projectId: null })).resolves.toMatchObject({ state: 'ready' });
  });

  it('watch of an unknown project rejects and watches nothing', async () => {
    const { service, watchers } = setup();
    await expect(service.watch({ active: true, projectId: OTHER }, 1, () => undefined)).rejects.toMatchObject({
      name: 'ProjectNotFoundError',
    });
    expect(watchers).toHaveLength(0);
  });

  it('logs never contain a path or a skill name', async () => {
    vi.useFakeTimers();
    const { service, watchers, logger } = setup();
    await service.watch({ active: true, projectId: PID }, 1, () => undefined);
    watchers[0]!.fire();
    await vi.advanceTimersByTimeAsync(500);
    const { scanId } = await listReady(service, PID);
    await service.read({ scanId, entryId: 'k0' }, 1);
    await service.reveal({ scanId, entryId: 'k0' });
    service.dispose();
    expect((logger.info as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(0);
    expectNoSensitiveLogs(logger);
  });
});
