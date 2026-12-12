import type { ChangeEntry, ChangesListing, ChangesRepository, FileDiff, TermHubApi } from '@termhub/shared';
import { describe, expect, it, vi } from 'vitest';

import { createChangesStore } from './changes-store';

const PROJECT = '11111111-1111-4111-8111-111111111111';
const SCAN_A = '22222222-2222-4222-8222-222222222222';
const SCAN_B = '33333333-3333-4333-8333-333333333333';

function entry(over: Partial<ChangeEntry> & Pick<ChangeEntry, 'id' | 'path'>): ChangeEntry {
  return {
    area: 'unstaged',
    kind: 'modified',
    originalPath: null,
    conflict: null,
    lines: { added: 1, deleted: 0 },
    binary: false,
    fingerprint: `fp-${over.path}`,
    ...over,
  };
}

function repo(scanId: string, entries: ChangeEntry[], checkedAt = 1000): ChangesRepository {
  return {
    state: 'repository',
    projectId: PROJECT,
    scanId,
    root: '/repo',
    branch: 'main',
    headOid: 'abcdef1234',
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

function textDiff(scanId: string, e: ChangeEntry): FileDiff {
  return {
    kind: 'text',
    scanId,
    entryId: e.id,
    fingerprint: e.fingerprint,
    checkedAt: 1,
    base: { kind: 'worktree-vs-index' },
    hunks: [],
    modeChange: null,
    symlink: false,
    truncated: false,
    encoding: 'utf8',
  };
}

type Listed = { ok: true; data: ChangesListing } | { ok: false; error: { code: string; message: string } };

function setup() {
  const lists: Listed[] = [];
  const diffs: ((req: { scanId: string; entryId: string }) => FileDiff)[] = [];
  const list = vi.fn(async () => {
    const next = lists.shift();
    if (!next) throw new Error('no listing queued');
    return next;
  });
  const diff = vi.fn(async (req: { projectId: string; scanId: string; entryId: string }) => {
    const next = diffs.shift();
    if (!next) throw new Error('no diff queued');
    return { ok: true as const, data: next(req) };
  });
  const reveal = vi.fn(async () => ({ ok: true as const, data: undefined }));
  const api = { changes: { list, diff, reveal } } as unknown as TermHubApi;
  const store = createChangesStore({ getApi: () => api, now: () => 5000 });
  const flush = async (): Promise<void> => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  };
  return { store, lists, diffs, list, diff, reveal, flush };
}

const A = entry({ id: 'e0', path: 'a.ts' });
const B = entry({ id: 'e1', path: 'b.ts' });

describe('changes store', () => {
  it('loads a listing (loading -> ready) and records its success time', async () => {
    const t = setup();
    t.lists.push({ ok: true, data: repo(SCAN_A, [A, B]) });
    const pending = t.store.getState().refresh(PROJECT);
    expect(t.store.getState().projects[PROJECT]?.status).toBe('loading');
    await pending;
    const state = t.store.getState().projects[PROJECT];
    expect(state?.status).toBe('ready');
    expect(state?.lastSuccessAt).toBe(5000);
    expect(t.list).toHaveBeenCalledWith({ projectId: PROJECT });
  });

  it('a forced refresh asks Main to bypass its cache', async () => {
    const t = setup();
    t.lists.push({ ok: true, data: repo(SCAN_A, [A]) });
    await t.store.getState().refresh(PROJECT, { force: true });
    expect(t.list).toHaveBeenCalledWith({ projectId: PROJECT, force: true });
  });

  it('keeps the last data, flagged as failed, when a refresh fails', async () => {
    const t = setup();
    t.lists.push({ ok: true, data: repo(SCAN_A, [A]) });
    await t.store.getState().refresh(PROJECT);
    t.lists.push({ ok: false, error: { code: 'IPC_FAILURE', message: 'boom' } });
    const pending = t.store.getState().refresh(PROJECT);
    expect(t.store.getState().projects[PROJECT]?.status).toBe('refreshing');
    await pending;
    const state = t.store.getState().projects[PROJECT];
    expect(state?.status).toBe('error');
    expect(state?.data?.state).toBe('repository');
    expect(state?.lastError?.code).toBe('IPC_FAILURE');
  });

  it('a Git error after good data keeps the data and reports the failure', async () => {
    const t = setup();
    t.lists.push({ ok: true, data: repo(SCAN_A, [A]) });
    await t.store.getState().refresh(PROJECT);
    t.lists.push({ ok: true, data: { state: 'error', projectId: PROJECT, reason: 'git timed out', checkedAt: 9 } });
    await t.store.getState().refresh(PROJECT);
    const state = t.store.getState().projects[PROJECT];
    expect(state?.data?.state).toBe('repository');
    expect(state?.status).toBe('error');
    expect(state?.lastError).toEqual({ code: 'GIT_ERROR', message: 'git timed out' });
  });

  it('selects by key, fetches the diff with the scan entry id, keeps it when the fingerprint is unchanged', async () => {
    const t = setup();
    t.lists.push({ ok: true, data: repo(SCAN_A, [A, B]) });
    await t.store.getState().refresh(PROJECT);
    t.diffs.push((req) => textDiff(req.scanId, B));
    t.store.getState().select(PROJECT, { area: 'unstaged', path: 'b.ts' });
    await t.flush();
    expect(t.diff).toHaveBeenLastCalledWith({ projectId: PROJECT, scanId: SCAN_A, entryId: 'e1' });
    expect(t.store.getState().projects[PROJECT]?.diff.status).toBe('ready');

    // New scan: b.ts moved to e0 with the same fingerprint -> no refetch.
    const B2 = { ...B, id: 'e0' };
    t.lists.push({ ok: true, data: repo(SCAN_B, [B2]) });
    await t.store.getState().refresh(PROJECT);
    await t.flush();
    expect(t.diff).toHaveBeenCalledTimes(1);
    expect(t.store.getState().projects[PROJECT]?.selected).toEqual({ area: 'unstaged', path: 'b.ts' });
  });

  it('refetches with the new entry id when the fingerprint changed, showing the old diff as outdated meanwhile', async () => {
    const t = setup();
    t.lists.push({ ok: true, data: repo(SCAN_A, [A, B]) });
    await t.store.getState().refresh(PROJECT);
    t.diffs.push((req) => textDiff(req.scanId, B));
    t.store.getState().select(PROJECT, { area: 'unstaged', path: 'b.ts' });
    await t.flush();

    const B2 = { ...B, id: 'e0', fingerprint: 'fp-new' };
    let release: (() => void) | undefined;
    t.diff.mockImplementationOnce(
      (req) =>
        new Promise((resolve) => {
          release = () => resolve({ ok: true, data: textDiff(req.scanId, B2) });
        }),
    );
    t.lists.push({ ok: true, data: repo(SCAN_B, [B2]) });
    await t.store.getState().refresh(PROJECT);
    await t.flush();
    const during = t.store.getState().projects[PROJECT]?.diff;
    expect(during?.status).toBe('loading');
    expect(during?.fingerprint).toBe('fp-new');
    expect(during?.diff?.kind === 'text' && during.diff.fingerprint).toBe('fp-b.ts');
    expect(t.diff).toHaveBeenLastCalledWith({ projectId: PROJECT, scanId: SCAN_B, entryId: 'e0' });
    release?.();
    await t.flush();
    const after = t.store.getState().projects[PROJECT]?.diff;
    expect(after?.status).toBe('ready');
    expect(after?.diff?.kind === 'text' && after.diff.fingerprint).toBe('fp-new');
  });

  it('drops the selection with a notice when the selected file disappeared', async () => {
    const t = setup();
    t.lists.push({ ok: true, data: repo(SCAN_A, [A, B]) });
    await t.store.getState().refresh(PROJECT);
    t.diffs.push((req) => textDiff(req.scanId, B));
    t.store.getState().select(PROJECT, { area: 'unstaged', path: 'b.ts' });
    await t.flush();
    t.lists.push({ ok: true, data: repo(SCAN_B, [A]) });
    await t.store.getState().refresh(PROJECT);
    const state = t.store.getState().projects[PROJECT];
    expect(state?.selected).toBeNull();
    expect(state?.selectionGone).toBe(true);
    expect(state?.diff.status).toBe('idle');
    t.store.getState().dismissSelectionGone(PROJECT);
    expect(t.store.getState().projects[PROJECT]?.selectionGone).toBe(false);
  });

  it('on a stale diff lists again (forced) and retries once', async () => {
    const t = setup();
    t.lists.push({ ok: true, data: repo(SCAN_A, [A]) });
    await t.store.getState().refresh(PROJECT);
    const A2 = { ...A, fingerprint: 'fp-2' };
    t.diffs.push((req) => ({ kind: 'stale', scanId: req.scanId, entryId: req.entryId }));
    t.lists.push({ ok: true, data: repo(SCAN_B, [A2]) });
    t.diffs.push((req) => textDiff(req.scanId, A2));
    t.store.getState().select(PROJECT, { area: 'unstaged', path: 'a.ts' });
    await t.flush();
    await t.flush();
    expect(t.list).toHaveBeenLastCalledWith({ projectId: PROJECT, force: true });
    expect(t.diff).toHaveBeenCalledTimes(2);
    expect(t.diff).toHaveBeenLastCalledWith({ projectId: PROJECT, scanId: SCAN_B, entryId: 'e0' });
    expect(t.store.getState().projects[PROJECT]?.diff.status).toBe('ready');
  });

  it('gives up after a second stale answer', async () => {
    const t = setup();
    t.lists.push({ ok: true, data: repo(SCAN_A, [A]) });
    await t.store.getState().refresh(PROJECT);
    t.diffs.push((req) => ({ kind: 'stale', scanId: req.scanId, entryId: req.entryId }));
    t.lists.push({ ok: true, data: repo(SCAN_B, [A]) });
    t.diffs.push((req) => ({ kind: 'stale', scanId: req.scanId, entryId: req.entryId }));
    t.store.getState().select(PROJECT, { area: 'unstaged', path: 'a.ts' });
    await t.flush();
    await t.flush();
    expect(t.diff).toHaveBeenCalledTimes(2);
    const diff = t.store.getState().projects[PROJECT]?.diff;
    expect(diff?.status).toBe('error');
    expect(diff?.error?.code).toBe('STALE_RETRY');
  });

  it('ignores cancelled answers and answers to older requests', async () => {
    const t = setup();
    t.lists.push({ ok: true, data: repo(SCAN_A, [A, B]) });
    await t.store.getState().refresh(PROJECT);
    let releaseA: (() => void) | undefined;
    t.diff.mockImplementationOnce(
      (req) =>
        new Promise((resolve) => {
          releaseA = () => resolve({ ok: true, data: { kind: 'cancelled', scanId: req.scanId, entryId: req.entryId } });
        }),
    );
    t.store.getState().select(PROJECT, { area: 'unstaged', path: 'a.ts' });
    t.diffs.push((req) => textDiff(req.scanId, B));
    t.store.getState().select(PROJECT, { area: 'unstaged', path: 'b.ts' });
    await t.flush();
    releaseA?.();
    await t.flush();
    const state = t.store.getState().projects[PROJECT];
    expect(state?.selected?.path).toBe('b.ts');
    expect(state?.diff.status).toBe('ready');
    expect(state?.diff.diff?.kind === 'text' && state.diff.diff.entryId).toBe('e1');
  });

  it('reveal sends ids only and refreshes on STALE_SCAN', async () => {
    const t = setup();
    t.lists.push({ ok: true, data: repo(SCAN_A, [A]) });
    await t.store.getState().refresh(PROJECT);
    expect(await t.store.getState().reveal(PROJECT, { area: 'unstaged', path: 'a.ts' })).toBeNull();
    expect(t.reveal).toHaveBeenCalledWith({ projectId: PROJECT, scanId: SCAN_A, entryId: 'e0' });

    t.reveal.mockResolvedValueOnce({ ok: false, error: { code: 'STALE_SCAN', message: 'stale' } } as never);
    t.lists.push({ ok: true, data: repo(SCAN_B, [A]) });
    const error = await t.store.getState().reveal(PROJECT, { area: 'unstaged', path: 'a.ts' });
    expect(error?.code).toBe('STALE_SCAN');
    await t.flush();
    expect(t.list).toHaveBeenLastCalledWith({ projectId: PROJECT, force: true });
  });

  it('reports a missing preload as an error state', async () => {
    const store = createChangesStore({ getApi: () => null, now: () => 0 });
    await store.getState().refresh(PROJECT);
    expect(store.getState().projects[PROJECT]?.lastError?.code).toBe('PRELOAD_MISSING');
    expect(store.getState().projects[PROJECT]?.status).toBe('error');
  });

  it('filters: toggles kinds, collapsed groups and clears', () => {
    const t = setup();
    const s = () => t.store.getState();
    s().toggleKind('added');
    s().toggleKind('deleted');
    s().toggleKind('added');
    expect(s().kinds).toEqual(['deleted']);
    s().setQuery('src');
    s().clearFilters();
    expect(s().kinds).toEqual([]);
    expect(s().query).toBe('');
    s().toggleCollapsed('staged');
    expect(s().collapsed).toEqual(['staged']);
    s().toggleCollapsed('staged');
    expect(s().collapsed).toEqual([]);
  });
});
