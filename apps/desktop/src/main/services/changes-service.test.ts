import { describe, expect, it, vi } from 'vitest';
import type { TermHubDatabase } from '@termhub/database';
import type { ChangesScan, GitChangesClient, ScannedEntry } from '@termhub/git';
import type { FileDiff } from '@termhub/shared';
import { toIpcFailure } from '../ipc/error-mapping';
import type { Logger } from '../logger';
import { CHANGES_CANCELLED_LIST_REASON, ChangesService } from './changes-service';

const PID = '3b241101-e2bb-4255-8caf-4136c566a962';
const PID2 = '9c858901-8a57-4791-81fe-4c455b099bc9';
const OTHER = '00000000-0000-4000-8000-000000000000';
const SECRET_PATH = '/Users/someone/secret-project';

type ChangesResult = Awaited<ReturnType<GitChangesClient['changes']>>;
type DiffResult = Awaited<ReturnType<GitChangesClient['fileDiff']>>;

function entry(path: string, overrides: Partial<ScannedEntry> = {}): ScannedEntry {
  return {
    area: 'unstaged',
    kind: 'modified',
    path,
    originalPath: null,
    conflict: null,
    lines: { added: 1, deleted: 0 },
    binary: false,
    fingerprint: `fp:${path}`,
    ...overrides,
  };
}

function repoScan(directory: string, checkedAt: number, entries: ScannedEntry[] = [entry('src/a.ts'), entry('b.md')]): ChangesScan {
  return {
    state: 'repository',
    root: directory,
    branch: 'main',
    headOid: 'abc1234',
    detached: false,
    initial: false,
    entries,
    counts: { conflicted: 0, staged: 0, unstaged: entries.length, untracked: 0 },
    totals: { added: entries.length, deleted: 0 },
    lineCounts: 'complete',
    truncated: false,
    checkedAt,
  };
}

const textDiff = (fingerprint = 'engine-fp'): DiffResult => ({
  kind: 'text',
  base: { kind: 'worktree-vs-index' },
  hunks: [],
  modeChange: null,
  symlink: false,
  truncated: false,
  encoding: 'utf8',
  fingerprint,
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

function setup(
  options: {
    changes?: (directory: string, opts?: { signal?: AbortSignal; force?: boolean }) => Promise<ChangesResult>;
    fileDiff?: GitChangesClient['fileDiff'];
    resolveRevealPath?: GitChangesClient['resolveRevealPath'];
    databaseOpen?: boolean;
    scansPerProject?: number;
    scansTotal?: number;
  } = {},
) {
  let now = 10_000;
  let scanCounter = 0;
  const projects = new Map([
    [PID, { id: PID, path: `${SECRET_PATH}/app` }],
    [PID2, { id: PID2, path: `${SECRET_PATH}/other` }],
  ]);
  const db = { projects: { get: (id: string) => projects.get(id) ?? null } } as unknown as TermHubDatabase;
  const provider = { database: options.databaseOpen === false ? null : db };
  const changes = vi.fn(options.changes ?? (async (directory: string) => repoScan(directory, now)));
  const fileDiff = vi.fn<GitChangesClient['fileDiff']>(options.fileDiff ?? (async () => textDiff()));
  const resolveRevealPath = vi.fn<GitChangesClient['resolveRevealPath']>(
    options.resolveRevealPath ?? (async (root, rel) => ({ ok: true, absolutePath: `${root}/${rel}` })),
  );
  const client: GitChangesClient = { changes, fileDiff, resolveRevealPath };
  const logger: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const showItemInFolder = vi.fn();
  const service = new ChangesService({
    database: provider,
    client,
    logger,
    showItemInFolder,
    now: () => now,
    newScanId: () => `00000000-0000-4000-8000-${String(++scanCounter).padStart(12, '0')}`,
    ...(options.scansPerProject !== undefined ? { scansPerProject: options.scansPerProject } : {}),
    ...(options.scansTotal !== undefined ? { scansTotal: options.scansTotal } : {}),
  });
  return { service, changes, fileDiff, resolveRevealPath, logger, showItemInFolder, projects, advance: (ms: number) => (now += ms) };
}

async function listRepo(service: ChangesService, projectId = PID, force = false) {
  const listing = await service.list({ projectId, force });
  if (listing.state !== 'repository') throw new Error(`expected repository, got ${listing.state}`);
  return listing;
}

describe('ChangesService.list', () => {
  it('resolves the project path from the database and assigns a scan id, entry ids and the project id', async () => {
    const { service, changes } = setup();
    const listing = await listRepo(service);
    expect(changes).toHaveBeenCalledWith(`${SECRET_PATH}/app`, expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(listing.projectId).toBe(PID);
    expect(listing.scanId).toBe('00000000-0000-4000-8000-000000000001');
    expect(listing.entries.map((e) => [e.id, e.path, e.fingerprint])).toEqual([
      ['e0', 'src/a.ts', 'fp:src/a.ts'],
      ['e1', 'b.md', 'fp:b.md'],
    ]);
    expect(listing).toMatchObject({ branch: 'main', headOid: 'abc1234', counts: { unstaged: 2 }, truncated: false });
  });

  it('cache hit returns the same scan (same scanId); miss after CHANGES_CACHE_MS; force bypasses it', async () => {
    const { service, changes, advance } = setup();
    const first = await listRepo(service);
    advance(1_000);
    expect(await listRepo(service)).toBe(first);
    expect(changes).toHaveBeenCalledTimes(1);
    const forced = await listRepo(service, PID, true);
    expect(forced.scanId).not.toBe(first.scanId);
    expect(changes).toHaveBeenCalledTimes(2);
    expect(changes.mock.calls[1]?.[1]).toMatchObject({ force: true });
    advance(1_500);
    const expired = await listRepo(service);
    expect(expired.scanId).not.toBe(forced.scanId);
    expect(changes).toHaveBeenCalledTimes(3);
  });

  it('shares one in-flight run per project, even with force; other projects run separately', async () => {
    const gate = deferred<void>();
    const { service, changes } = setup({
      changes: async (directory) => {
        await gate.promise;
        return repoScan(directory, 1);
      },
    });
    const a = service.list({ projectId: PID });
    const b = service.list({ projectId: PID, force: true });
    const c = service.list({ projectId: PID2 });
    await Promise.resolve();
    await Promise.resolve();
    gate.resolve();
    const [ra, rb, rc] = await Promise.all([a, b, c]);
    expect(ra).toBe(rb);
    expect(rc).not.toBe(ra);
    expect(changes).toHaveBeenCalledTimes(2);
  });

  it.each([
    [{ state: 'not-repository', checkedAt: 5 }, { state: 'not-repository', projectId: PID, checkedAt: 5 }],
    [{ state: 'missing', checkedAt: 5 }, { state: 'missing', projectId: PID, checkedAt: 5 }],
    [
      { state: 'unavailable', reason: 'Git is not installed.', checkedAt: 5 },
      { state: 'unavailable', projectId: PID, reason: 'Git is not installed.', checkedAt: 5 },
    ],
    [
      { state: 'error', reason: 'Git timed out.', checkedAt: 5 },
      { state: 'error', projectId: PID, reason: 'Git timed out.', checkedAt: 5 },
    ],
    [{ state: 'cancelled', checkedAt: 5 }, { state: 'error', projectId: PID, reason: CHANGES_CANCELLED_LIST_REASON, checkedAt: 5 }],
  ] as const)('maps the %o state', async (scan, expected) => {
    const { service } = setup({ changes: async () => scan });
    await expect(service.list({ projectId: PID })).resolves.toEqual(expected);
  });

  it('a throwing client becomes an error state with a fixed reason', async () => {
    const { service } = setup({ changes: async () => Promise.reject(new Error(`fatal: ${SECRET_PATH}`)) });
    const listing = await service.list({ projectId: PID });
    expect(listing.state).toBe('error');
    expect(JSON.stringify(listing)).not.toContain(SECRET_PATH);
  });

  it('logs failures with state and duration only (never a path, branch or git output)', async () => {
    const { service, logger } = setup({
      changes: async () => ({ state: 'error', reason: `fatal: bad repo ${SECRET_PATH}`, checkedAt: 1 }),
    });
    await service.list({ projectId: PID });
    expect(logger.warn).toHaveBeenCalledWith('changes list failed', { state: 'error', durationMs: 0 });
    const logged = JSON.stringify([vi.mocked(logger.warn).mock.calls, vi.mocked(logger.info).mock.calls, vi.mocked(logger.error).mock.calls]);
    expect(logged).not.toContain(SECRET_PATH);
    expect(logged).not.toContain('main');
  });

  it('unknown project -> PROJECT_NOT_FOUND; database unavailable -> DATABASE_UNAVAILABLE; git never run', async () => {
    const { service, changes } = setup();
    const err = await service.list({ projectId: OTHER }).catch((e: unknown) => e);
    expect(toIpcFailure(err)).toMatchObject({ ok: false, error: { code: 'PROJECT_NOT_FOUND' } });
    const closed = setup({ databaseOpen: false });
    const dbErr = await closed.service.list({ projectId: PID }).catch((e: unknown) => e);
    expect(toIpcFailure(dbErr)).toMatchObject({ ok: false, error: { code: 'DATABASE_UNAVAILABLE' } });
    expect(changes).not.toHaveBeenCalled();
    expect(closed.changes).not.toHaveBeenCalled();
  });

  it('caps entries defensively at MAX_CHANGES_ENTRIES and marks the listing truncated', async () => {
    const many = Array.from({ length: 5_003 }, (_, i) => entry(`f${i}`));
    const { service } = setup({ changes: async (d) => repoScan(d, 1, many) });
    const listing = await listRepo(service);
    expect(listing.entries).toHaveLength(5_000);
    expect(listing.entries.at(-1)?.id).toBe('e4999');
    expect(listing.truncated).toBe(true);
  });
});

describe('ChangesService scan registry', () => {
  it('keeps the last scans per project: an evicted scan -> stale diff / STALE_SCAN reveal', async () => {
    const { service, fileDiff } = setup({ scansPerProject: 2 });
    const s1 = await listRepo(service, PID, true);
    const s2 = await listRepo(service, PID, true);
    const s3 = await listRepo(service, PID, true);
    await expect(service.diff({ projectId: PID, scanId: s1.scanId, entryId: 'e0' }, 1)).resolves.toEqual({
      kind: 'stale',
      scanId: s1.scanId,
      entryId: 'e0',
    });
    const err = await service.reveal({ projectId: PID, scanId: s1.scanId, entryId: 'e0' }).catch((e: unknown) => e);
    expect(toIpcFailure(err)).toMatchObject({ ok: false, error: { code: 'STALE_SCAN' } });
    for (const scan of [s2, s3]) {
      await expect(service.diff({ projectId: PID, scanId: scan.scanId, entryId: 'e0' }, 1)).resolves.toMatchObject({ kind: 'text' });
    }
    expect(fileDiff).toHaveBeenCalledTimes(2);
  });

  it('keeps at most scansTotal overall (oldest evicted first, across projects)', async () => {
    const { service } = setup({ scansPerProject: 2, scansTotal: 3 });
    const a1 = await listRepo(service, PID, true);
    const b1 = await listRepo(service, PID2, true);
    const a2 = await listRepo(service, PID, true);
    const b2 = await listRepo(service, PID2, true);
    expect((await service.diff({ projectId: PID, scanId: a1.scanId, entryId: 'e0' }, 1)).kind).toBe('stale');
    for (const [pid, scan] of [[PID2, b1], [PID, a2], [PID2, b2]] as const) {
      expect((await service.diff({ projectId: pid, scanId: scan.scanId, entryId: 'e0' }, 1)).kind).toBe('text');
    }
  });

  it('a cached listing whose scan was evicted is not served (it would only yield stale diffs)', async () => {
    const { service, changes } = setup({ scansPerProject: 2, scansTotal: 1 });
    const a = await listRepo(service, PID);
    await listRepo(service, PID2); // evicts a's scan
    const again = await listRepo(service, PID);
    expect(again.scanId).not.toBe(a.scanId);
    expect(changes).toHaveBeenCalledTimes(3);
  });

  it.each([
    ['unknown scan', { projectId: PID, scanId: OTHER, entryId: 'e0' }],
    ['other project', { projectId: PID2, scanId: 'SCAN', entryId: 'e0' }],
    ['entry out of range', { projectId: PID, scanId: 'SCAN', entryId: 'e2' }],
    ['non canonical entry id', { projectId: PID, scanId: 'SCAN', entryId: 'e01' }],
  ])('%s -> stale diff, STALE_SCAN reveal, git never run', async (_label, req) => {
    const { service, fileDiff, resolveRevealPath, showItemInFolder } = setup();
    const listing = await listRepo(service);
    const request = { ...req, scanId: req.scanId === 'SCAN' ? listing.scanId : req.scanId };
    await expect(service.diff(request, 1)).resolves.toEqual({ kind: 'stale', scanId: request.scanId, entryId: request.entryId });
    const err = await service.reveal(request).catch((e: unknown) => e);
    expect(toIpcFailure(err)).toMatchObject({ ok: false, error: { code: 'STALE_SCAN' } });
    expect(fileDiff).not.toHaveBeenCalled();
    expect(resolveRevealPath).not.toHaveBeenCalled();
    expect(showItemInFolder).not.toHaveBeenCalled();
  });

  it('a removed or relocated project makes its scans stale', async () => {
    const { service, projects } = setup();
    const listing = await listRepo(service);
    const req = { projectId: PID, scanId: listing.scanId, entryId: 'e0' };
    projects.set(PID, { id: PID, path: '/moved/elsewhere' });
    expect((await service.diff(req, 1)).kind).toBe('stale');
    projects.delete(PID);
    expect((await service.diff(req, 1)).kind).toBe('stale');
  });
});

describe('ChangesService.diff', () => {
  it('passes the scanned entry, root and headOid; adds identity with the scanned fingerprint', async () => {
    const { service, fileDiff, advance } = setup();
    const listing = await listRepo(service);
    advance(42);
    const diff = await service.diff({ projectId: PID, scanId: listing.scanId, entryId: 'e1' }, 7);
    expect(fileDiff).toHaveBeenCalledWith(entry('b.md'), {
      root: `${SECRET_PATH}/app`,
      headOid: 'abc1234',
      signal: expect.any(AbortSignal),
    });
    expect(diff).toEqual({
      kind: 'text',
      base: { kind: 'worktree-vs-index' },
      hunks: [],
      modeChange: null,
      symlink: false,
      truncated: false,
      encoding: 'utf8',
      scanId: listing.scanId,
      entryId: 'e1',
      fingerprint: 'fp:b.md',
      checkedAt: 10_042,
    });
  });

  it.each<[string, DiffResult, Partial<FileDiff>]>([
    ['binary', { kind: 'binary', base: { kind: 'untracked' }, fingerprint: 'x' }, { kind: 'binary', base: { kind: 'untracked' } }],
    [
      'too-large',
      { kind: 'too-large', base: { kind: 'index-vs-head', headOid: null }, bytes: 99, fingerprint: 'x' },
      { kind: 'too-large', bytes: 99 },
    ],
    ['conflict', { kind: 'conflict', conflict: 'both-modified', fingerprint: 'x' }, { kind: 'conflict', conflict: 'both-modified' }],
    ['engine stale', { kind: 'stale' }, { kind: 'stale' }],
    ['engine cancelled', { kind: 'cancelled' }, { kind: 'cancelled' }],
  ])('maps %s', async (_label, result, expected) => {
    const { service } = setup({ fileDiff: async () => result });
    const listing = await listRepo(service);
    const diff = await service.diff({ projectId: PID, scanId: listing.scanId, entryId: 'e0' }, 1);
    expect(diff).toMatchObject({ ...expected, scanId: listing.scanId, entryId: 'e0' });
    if (diff.kind !== 'stale' && diff.kind !== 'cancelled') expect(diff).toMatchObject({ fingerprint: 'fp:src/a.ts' });
  });

  it('errors (with or without base, or thrown) carry the identity and a user-safe reason; logged without path', async () => {
    for (const fileDiff of [
      async (): Promise<DiffResult> => ({ kind: 'error', reason: 'Git is not installed.', base: null }),
      async (): Promise<DiffResult> => ({ kind: 'error', reason: 'Git timed out.', fingerprint: 'x' }),
      async (): Promise<DiffResult> => Promise.reject(new Error(`EACCES ${SECRET_PATH}/app/src/a.ts`)),
    ]) {
      const { service, logger } = setup({ fileDiff });
      const listing = await listRepo(service);
      const diff = await service.diff({ projectId: PID, scanId: listing.scanId, entryId: 'e0' }, 1);
      expect(diff).toMatchObject({ kind: 'error', scanId: listing.scanId, entryId: 'e0', fingerprint: 'fp:src/a.ts', checkedAt: 10_000 });
      expect(diff).not.toHaveProperty('base');
      expect(JSON.stringify(diff)).not.toContain(SECRET_PATH);
      expect(logger.warn).toHaveBeenCalledWith('changes diff failed', { state: 'error', durationMs: 0 });
      expect(JSON.stringify(vi.mocked(logger.warn).mock.calls)).not.toContain(SECRET_PATH);
    }
  });

  it('a newer request from the same window aborts the previous one, which resolves cancelled', async () => {
    const signals: AbortSignal[] = [];
    const gates: Array<ReturnType<typeof deferred<DiffResult>>> = [];
    const { service } = setup({
      fileDiff: async (_entry, opts) => {
        if (opts.signal) signals.push(opts.signal);
        const gate = deferred<DiffResult>();
        gates.push(gate);
        return gate.promise;
      },
    });
    const listing = await listRepo(service);
    const first = service.diff({ projectId: PID, scanId: listing.scanId, entryId: 'e0' }, 1);
    await vi.waitFor(() => expect(gates).toHaveLength(1));
    const second = service.diff({ projectId: PID, scanId: listing.scanId, entryId: 'e1' }, 1);
    await vi.waitFor(() => expect(gates).toHaveLength(2));
    expect(signals[0]?.aborted).toBe(true);
    expect(signals[1]?.aborted).toBe(false);
    // Even if the engine still answers for the first one, it is reported cancelled.
    gates[0]?.resolve(textDiff());
    gates[1]?.resolve(textDiff());
    await expect(first).resolves.toEqual({ kind: 'cancelled', scanId: listing.scanId, entryId: 'e0' });
    await expect(second).resolves.toMatchObject({ kind: 'text', entryId: 'e1' });
  });

  it('different windows do not cancel each other; releaseSender aborts that window only', async () => {
    const signals = new Map<string, AbortSignal>();
    const gates: Array<ReturnType<typeof deferred<DiffResult>>> = [];
    const { service } = setup({
      fileDiff: async (e, opts) => {
        if (opts.signal) signals.set(e.path, opts.signal);
        const gate = deferred<DiffResult>();
        gates.push(gate);
        return gate.promise;
      },
    });
    const listing = await listRepo(service);
    const w1 = service.diff({ projectId: PID, scanId: listing.scanId, entryId: 'e0' }, 1);
    const w2 = service.diff({ projectId: PID, scanId: listing.scanId, entryId: 'e1' }, 2);
    await vi.waitFor(() => expect(gates).toHaveLength(2));
    expect(signals.get('src/a.ts')?.aborted).toBe(false);
    expect(signals.get('b.md')?.aborted).toBe(false);
    service.releaseSender(2);
    expect(signals.get('b.md')?.aborted).toBe(true);
    expect(signals.get('src/a.ts')?.aborted).toBe(false);
    for (const gate of gates) gate.resolve(textDiff());
    await expect(w1).resolves.toMatchObject({ kind: 'text' });
    await expect(w2).resolves.toMatchObject({ kind: 'cancelled' });
  });

  it('dispose aborts running diffs and lists and forgets the scans', async () => {
    const signals: AbortSignal[] = [];
    const listGate = deferred<void>();
    let calls = 0;
    const { service } = setup({
      changes: async (d, opts) => {
        calls += 1;
        if (calls === 1) return repoScan(d, 1);
        if (opts?.signal) signals.push(opts.signal);
        await listGate.promise;
        return { state: 'cancelled', checkedAt: 2 };
      },
      fileDiff: async (_e, opts) => {
        if (opts.signal) signals.push(opts.signal);
        return new Promise<DiffResult>(() => undefined);
      },
    });
    const listing = await listRepo(service);
    void service.diff({ projectId: PID, scanId: listing.scanId, entryId: 'e0' }, 1);
    const pendingList = service.list({ projectId: PID2 });
    await vi.waitFor(() => expect(signals).toHaveLength(2));
    service.dispose();
    expect(signals.every((s) => s.aborted)).toBe(true);
    listGate.resolve();
    await expect(pendingList).resolves.toMatchObject({ state: 'error', reason: CHANGES_CANCELLED_LIST_REASON });
    expect((await service.diff({ projectId: PID, scanId: listing.scanId, entryId: 'e0' }, 1)).kind).toBe('stale');
  });
});

describe('ChangesService.reveal', () => {
  it('resolves the scanned entry under the scan root and shows it in Finder (nothing else)', async () => {
    const { service, resolveRevealPath, showItemInFolder } = setup();
    const listing = await listRepo(service);
    await expect(service.reveal({ projectId: PID, scanId: listing.scanId, entryId: 'e0' })).resolves.toBeUndefined();
    expect(resolveRevealPath).toHaveBeenCalledWith(`${SECRET_PATH}/app`, 'src/a.ts');
    expect(showItemInFolder).toHaveBeenCalledWith(`${SECRET_PATH}/app/src/a.ts`);
  });

  it.each([
    ['outside-repository', 'OUTSIDE_REPOSITORY'],
    ['not-on-disk', 'NOT_ON_DISK'],
  ] as const)('%s -> %s with a path-free message; Finder never asked', async (reason, code) => {
    const { service, showItemInFolder } = setup({ resolveRevealPath: async () => ({ ok: false, reason }) });
    const listing = await listRepo(service);
    const err = await service.reveal({ projectId: PID, scanId: listing.scanId, entryId: 'e0' }).catch((e: unknown) => e);
    const result = toIpcFailure(err);
    expect(result).toMatchObject({ ok: false, error: { code } });
    expect(JSON.stringify(result)).not.toContain('src/a.ts');
    expect(showItemInFolder).not.toHaveBeenCalled();
  });

  it('a throwing resolver -> INTERNAL_ERROR without the filesystem message; logged without path', async () => {
    const { service, showItemInFolder, logger } = setup({
      resolveRevealPath: async () => Promise.reject(new Error(`ENOENT: ${SECRET_PATH}/app/src/a.ts`)),
    });
    const listing = await listRepo(service);
    const err = await service.reveal({ projectId: PID, scanId: listing.scanId, entryId: 'e0' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).not.toContain(SECRET_PATH);
    expect(toIpcFailure(err)).toMatchObject({ ok: false, error: { code: 'INTERNAL_ERROR' } });
    expect(JSON.stringify(vi.mocked(logger.warn).mock.calls)).not.toContain(SECRET_PATH);
    expect(showItemInFolder).not.toHaveBeenCalled();
  });

  it('the service source never calls openPath / openExternal', async () => {
    const { readFile } = await import('node:fs/promises');
    const source = await readFile(new URL('./changes-service.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/openPath|openExternal|from 'electron'/);
  });
});
