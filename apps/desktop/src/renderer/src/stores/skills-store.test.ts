import type { SkillContent, SkillEntry, SkillsInvalidatedEvent, SkillsListing, SkillsReady, TermHubApi } from '@termhub/shared';
import { describe, expect, it, vi } from 'vitest';

import { skillKeyOf } from '../lib/skills-filter';
import { createSkillsStore } from './skills-store';

const PROJECT = '11111111-1111-4111-8111-111111111111';
const OTHER = '44444444-4444-4444-8444-444444444444';
const SCAN_A = '22222222-2222-4222-8222-222222222222';
const SCAN_B = '33333333-3333-4333-8333-333333333333';

function entry(over: Partial<SkillEntry> & Pick<SkillEntry, 'id' | 'name'>): SkillEntry {
  return {
    agent: 'claude-code',
    format: 'claude-skill',
    scope: 'user',
    source: 'documented',
    compatibility: 'confirmed',
    nameOrigin: 'frontmatter',
    invocation: `/${over.name}`,
    description: null,
    path: `/home/u/.claude/skills/${over.name}/SKILL.md`,
    symlinkTarget: null,
    modifiedAt: 1,
    size: 10,
    fingerprint: `fp-${over.name}`,
    fields: ['name'],
    supportingFiles: { scripts: 0, references: 0, assets: 0, other: 0, truncated: false },
    duplicateOf: [],
    shadowedBy: null,
    identicalTo: [],
    change: 'unchanged',
    state: 'ok',
    warnings: [],
    ...over,
  };
}

function ready(scanId: string, entries: SkillEntry[], projectId: string | null = PROJECT, checkedAt = 1000): SkillsReady {
  return {
    state: 'ready',
    projectId,
    scanId,
    checkedAt,
    indexedBefore: null,
    entries,
    removed: [],
    locations: [],
    notIndexed: [],
    truncated: false,
    agents: [],
  };
}

function markdown(scanId: string, e: SkillEntry, body = 'Body'): SkillContent {
  return { kind: 'markdown', scanId, entryId: e.id, fingerprint: e.fingerprint, checkedAt: 1, body, frontmatter: null, truncated: false, invalidUtf8: false };
}

type Listed = { ok: true; data: SkillsListing } | { ok: false; error: { code: string; message: string } };
type ReadAnswer = (req: { scanId: string; entryId: string }) => SkillContent | Promise<SkillContent>;

function setup() {
  const lists: Listed[] = [];
  const reads: ReadAnswer[] = [];
  const listeners = new Set<(event: SkillsInvalidatedEvent) => void>();
  const list = vi.fn(async (_req: { projectId: string | null; force?: boolean }) => {
    const next = lists.shift();
    if (!next) throw new Error('no listing queued');
    return next;
  });
  const read = vi.fn(async (req: { scanId: string; entryId: string }) => {
    const next = reads.shift();
    if (!next) throw new Error('no read queued');
    return { ok: true as const, data: await next(req) };
  });
  const reveal = vi.fn(async () => ({ ok: true as const, data: undefined }));
  const watch = vi.fn(async () => ({ ok: true as const, data: undefined }));
  const onInvalidated = vi.fn((listener: (event: SkillsInvalidatedEvent) => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  });
  const api = { skills: { list, read, reveal, watch, onInvalidated } } as unknown as TermHubApi;
  const store = createSkillsStore({ getApi: () => api, now: () => 5000 });
  const flush = async (): Promise<void> => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  };
  const emit = (event: SkillsInvalidatedEvent): void => {
    for (const listener of [...listeners]) listener(event);
  };
  return { store, lists, reads, list, read, reveal, watch, onInvalidated, listeners, emit, flush };
}

const A = entry({ id: 'k0', name: 'alpha' });
const B = entry({ id: 'k1', name: 'beta' });
const keyA = skillKeyOf(A);

describe('skills store', () => {
  it('lists a scope (idle -> loading -> ready) and records its success time', async () => {
    const t = setup();
    expect(t.store.getState().scopes[PROJECT]).toBeUndefined();
    t.lists.push({ ok: true, data: ready(SCAN_A, [A, B]) });
    const pending = t.store.getState().list(PROJECT);
    expect(t.store.getState().scopes[PROJECT]?.status).toBe('loading');
    await pending;
    const s = t.store.getState().scopes[PROJECT];
    expect(s?.status).toBe('ready');
    expect(s?.data?.entries).toHaveLength(2);
    expect(s?.lastSuccessAt).toBe(5000);
    expect(t.list).toHaveBeenCalledWith({ projectId: PROJECT });
  });

  it('global scope is keyed separately and requested with projectId null; force is passed through', async () => {
    const t = setup();
    t.lists.push({ ok: true, data: ready(SCAN_A, [A], null) });
    await t.store.getState().list(null, { force: true });
    expect(t.list).toHaveBeenCalledWith({ projectId: null, force: true });
    expect(t.store.getState().scopes.global?.status).toBe('ready');
    expect(t.store.getState().scopes[PROJECT]).toBeUndefined();
  });

  it('keeps the last good listing on an IPC failure, flagged as error with its time', async () => {
    const t = setup();
    t.lists.push({ ok: true, data: ready(SCAN_A, [A]) });
    await t.store.getState().list(PROJECT);
    t.lists.push({ ok: false, error: { code: 'INTERNAL_ERROR', message: 'boom' } });
    await t.store.getState().list(PROJECT);
    const s = t.store.getState().scopes[PROJECT];
    expect(s?.status).toBe('error');
    expect(s?.data?.scanId).toBe(SCAN_A);
    expect(s?.lastError).toEqual({ code: 'INTERNAL_ERROR', message: 'boom', at: 5000 });
  });

  it('keeps the last good listing when Main answers state:error (scan failure)', async () => {
    const t = setup();
    t.lists.push({ ok: true, data: ready(SCAN_A, [A]) });
    await t.store.getState().list(PROJECT);
    t.lists.push({ ok: true, data: { state: 'error', projectId: PROJECT, message: 'timeout', checkedAt: 4000 } });
    await t.store.getState().list(PROJECT);
    const s = t.store.getState().scopes[PROJECT];
    expect(s?.status).toBe('error');
    expect(s?.data?.scanId).toBe(SCAN_A);
    expect(s?.lastError).toMatchObject({ code: 'SCAN_FAILED', message: 'timeout', at: 4000 });
  });

  it('reports a failed first listing without data, and a missing preload', async () => {
    const t = setup();
    t.list.mockRejectedValueOnce(new Error('channel closed'));
    await t.store.getState().list(PROJECT);
    expect(t.store.getState().scopes[PROJECT]).toMatchObject({ status: 'error', data: null, lastError: { code: 'IPC_FAILURE' } });

    const store = createSkillsStore({ getApi: () => null, now: () => 1 });
    await store.getState().list(PROJECT);
    expect(store.getState().scopes[PROJECT]?.lastError?.code).toBe('PRELOAD_MISSING');
    expect(store.getState().watch(PROJECT)).toBeTypeOf('function');
  });

  it('reads the selected skill and keeps the selection by key across listings (no re-read when unchanged)', async () => {
    const t = setup();
    t.lists.push({ ok: true, data: ready(SCAN_A, [A, B]) });
    await t.store.getState().list(PROJECT);
    t.reads.push((req) => markdown(req.scanId, A));
    t.store.getState().select(PROJECT, keyA);
    await t.flush();
    expect(t.read).toHaveBeenCalledWith({ scanId: SCAN_A, entryId: 'k0' });
    expect(t.store.getState().scopes[PROJECT]?.detail).toMatchObject({ status: 'ready', key: keyA, fingerprint: 'fp-alpha' });

    // New scan: ids shifted, same fingerprint -> selection kept, no read.
    const A2 = { ...A, id: 'k5' };
    t.lists.push({ ok: true, data: ready(SCAN_B, [B, A2]) });
    await t.store.getState().list(PROJECT);
    await t.flush();
    expect(t.read).toHaveBeenCalledTimes(1);
    expect(t.store.getState().scopes[PROJECT]?.selected).toBe(keyA);
    expect(t.store.getState().scopes[PROJECT]?.detail.status).toBe('ready');
  });

  it('marks the detail outdated and re-reads when the fingerprint changed', async () => {
    const t = setup();
    t.lists.push({ ok: true, data: ready(SCAN_A, [A]) });
    await t.store.getState().list(PROJECT);
    t.reads.push((req) => markdown(req.scanId, A, 'old'));
    t.store.getState().select(PROJECT, keyA);
    await t.flush();

    const changed = { ...A, id: 'k3', fingerprint: 'fp-alpha-2' };
    let release: (c: SkillContent) => void = () => undefined;
    t.reads.push(() => new Promise<SkillContent>((resolve) => (release = resolve)));
    t.lists.push({ ok: true, data: ready(SCAN_B, [changed]) });
    await t.store.getState().list(PROJECT);
    await t.flush();
    const during = t.store.getState().scopes[PROJECT]?.detail;
    expect(during?.status).toBe('loading');
    expect(during?.fingerprint).toBe('fp-alpha-2');
    // The previous content is still shown (as outdated), never as current.
    expect(during?.content).toMatchObject({ kind: 'markdown', body: 'old', fingerprint: 'fp-alpha' });
    expect(t.read).toHaveBeenLastCalledWith({ scanId: SCAN_B, entryId: 'k3' });

    release(markdown(SCAN_B, changed, 'new'));
    await t.flush();
    expect(t.store.getState().scopes[PROJECT]?.detail).toMatchObject({ status: 'ready', content: { body: 'new', fingerprint: 'fp-alpha-2' } });
  });

  it('drops the selection with selectionGone when the skill disappears', async () => {
    const t = setup();
    t.lists.push({ ok: true, data: ready(SCAN_A, [A, B]) });
    await t.store.getState().list(PROJECT);
    t.reads.push((req) => markdown(req.scanId, A));
    t.store.getState().select(PROJECT, keyA);
    await t.flush();
    t.lists.push({ ok: true, data: ready(SCAN_B, [B]) });
    await t.store.getState().list(PROJECT);
    const s = t.store.getState().scopes[PROJECT];
    expect(s?.selected).toBeNull();
    expect(s?.selectionGone).toBe(true);
    expect(s?.detail.status).toBe('idle');
    t.store.getState().dismissSelectionGone(PROJECT);
    expect(t.store.getState().scopes[PROJECT]?.selectionGone).toBe(false);
  });

  it('ignores a late read answer for a previous selection', async () => {
    const t = setup();
    t.lists.push({ ok: true, data: ready(SCAN_A, [A, B]) });
    await t.store.getState().list(PROJECT);
    let releaseA: (c: SkillContent) => void = () => undefined;
    t.reads.push(() => new Promise<SkillContent>((resolve) => (releaseA = resolve)));
    t.reads.push((req) => markdown(req.scanId, B, 'b'));
    t.store.getState().select(PROJECT, keyA);
    t.store.getState().select(PROJECT, skillKeyOf(B));
    await t.flush();
    releaseA(markdown(SCAN_A, A, 'a'));
    await t.flush();
    const detail = t.store.getState().scopes[PROJECT]?.detail;
    expect(detail?.key).toBe(skillKeyOf(B));
    expect(detail?.content).toMatchObject({ body: 'b' });
  });

  it('a stale answer lists again (forced) and retries once; a second stale is an error', async () => {
    const t = setup();
    t.lists.push({ ok: true, data: ready(SCAN_A, [A]) });
    await t.store.getState().list(PROJECT);
    t.reads.push((req) => ({ kind: 'stale', scanId: req.scanId, entryId: req.entryId, fingerprint: A.fingerprint, checkedAt: 1 }));
    t.lists.push({ ok: true, data: ready(SCAN_B, [A]) });
    t.reads.push((req) => ({ kind: 'stale', scanId: req.scanId, entryId: req.entryId, fingerprint: A.fingerprint, checkedAt: 1 }));
    t.store.getState().select(PROJECT, keyA);
    await t.flush();
    await t.flush();
    expect(t.list).toHaveBeenLastCalledWith({ projectId: PROJECT, force: true });
    expect(t.read).toHaveBeenCalledTimes(2);
    expect(t.read).toHaveBeenLastCalledWith({ scanId: SCAN_B, entryId: 'k0' });
    expect(t.store.getState().scopes[PROJECT]?.detail).toMatchObject({ status: 'error', error: { code: 'STALE_RETRY' } });
  });

  it('a read answer with another fingerprint than the listed entry is treated as stale', async () => {
    const t = setup();
    t.lists.push({ ok: true, data: ready(SCAN_A, [A]) });
    await t.store.getState().list(PROJECT);
    t.reads.push((req) => ({ ...markdown(req.scanId, A), fingerprint: 'other' }));
    const A2 = { ...A, fingerprint: 'other' };
    t.lists.push({ ok: true, data: ready(SCAN_B, [A2]) });
    t.reads.push((req) => markdown(req.scanId, A2, 'fresh'));
    t.store.getState().select(PROJECT, keyA);
    await t.flush();
    await t.flush();
    expect(t.store.getState().scopes[PROJECT]?.detail).toMatchObject({ status: 'ready', fingerprint: 'other', content: { body: 'fresh' } });
  });

  it('caches read results by (scanId, entryId, fingerprint)', async () => {
    const t = setup();
    t.lists.push({ ok: true, data: ready(SCAN_A, [A, B]) });
    await t.store.getState().list(PROJECT);
    t.reads.push((req) => markdown(req.scanId, A, 'a'));
    t.reads.push((req) => markdown(req.scanId, B, 'b'));
    t.store.getState().select(PROJECT, keyA);
    await t.flush();
    t.store.getState().select(PROJECT, skillKeyOf(B));
    await t.flush();
    t.store.getState().select(PROJECT, keyA);
    await t.flush();
    expect(t.read).toHaveBeenCalledTimes(2);
    expect(t.store.getState().scopes[PROJECT]?.detail).toMatchObject({ status: 'ready', content: { body: 'a' } });
  });

  it('reveals by (scanId, entryId) of the current listing; STALE_SCAN lists again', async () => {
    const t = setup();
    t.lists.push({ ok: true, data: ready(SCAN_A, [A]) });
    await t.store.getState().list(PROJECT);
    expect(await t.store.getState().reveal(PROJECT, keyA)).toBeNull();
    expect(t.reveal).toHaveBeenCalledWith({ scanId: SCAN_A, entryId: 'k0' });

    t.reveal.mockResolvedValueOnce({ ok: false, error: { code: 'STALE_SCAN', message: 'old' } } as never);
    t.lists.push({ ok: true, data: ready(SCAN_B, [A]) });
    const error = await t.store.getState().reveal(PROJECT, keyA);
    expect(error?.code).toBe('STALE_SCAN');
    await t.flush();
    expect(t.list).toHaveBeenLastCalledWith({ projectId: PROJECT, force: true });
    expect(await t.store.getState().reveal(PROJECT, 'claude-code|claude-skill|/nope')).toMatchObject({ code: 'STALE_SCAN' });
  });

  it('watch: activates Main watching, re-lists (forced) the CURRENT scope on invalidation only, and cleans up', async () => {
    const t = setup();
    const stop = t.store.getState().watch(PROJECT);
    expect(t.watch).toHaveBeenCalledWith({ active: true, projectId: PROJECT });
    expect(t.listeners.size).toBe(1);

    t.emit({ projectId: OTHER, at: 1 });
    await t.flush();
    expect(t.list).not.toHaveBeenCalled();

    t.lists.push({ ok: true, data: ready(SCAN_A, [A]) });
    t.emit({ projectId: PROJECT, at: 2 });
    await t.flush();
    expect(t.list).toHaveBeenCalledTimes(1);
    expect(t.list).toHaveBeenLastCalledWith({ projectId: PROJECT, force: true });

    stop();
    expect(t.watch).toHaveBeenLastCalledWith({ active: false, projectId: PROJECT });
    expect(t.listeners.size).toBe(0);
    t.emit({ projectId: PROJECT, at: 3 });
    await t.flush();
    expect(t.list).toHaveBeenCalledTimes(1);
  });

  it('watch on the global scope ignores project events', async () => {
    const t = setup();
    const stop = t.store.getState().watch(null);
    expect(t.watch).toHaveBeenCalledWith({ active: true, projectId: null });
    t.emit({ projectId: PROJECT, at: 1 });
    await t.flush();
    expect(t.list).not.toHaveBeenCalled();
    t.lists.push({ ok: true, data: ready(SCAN_A, [A], null) });
    t.emit({ projectId: null, at: 2 });
    await t.flush();
    expect(t.list).toHaveBeenCalledWith({ projectId: null, force: true });
    stop();
  });

  it('a failing watch call never throws', async () => {
    const t = setup();
    t.watch.mockRejectedValueOnce(new Error('no'));
    const stop = t.store.getState().watch(PROJECT);
    await t.flush();
    expect(() => stop()).not.toThrow();
  });

  it('filters and view state', () => {
    const t = setup();
    const s = t.store.getState();
    s.toggleAgent('codex');
    s.toggleScope('project');
    s.toggleState('warning');
    s.toggleChange('removed');
    s.toggleDuplicates();
    s.setQuery('deploy');
    expect(t.store.getState()).toMatchObject({ agents: ['codex'], scopeFilter: ['project'], states: ['warning'], changes: ['removed'], duplicates: true, query: 'deploy' });
    s.toggleAgent('codex');
    expect(t.store.getState().agents).toEqual([]);
    s.clearFilters();
    expect(t.store.getState()).toMatchObject({ scopeFilter: [], states: [], changes: [], duplicates: false, query: '' });
    s.setScopeChoice('global');
    s.setContentMode('source');
    s.requestSearchFocus();
    expect(t.store.getState()).toMatchObject({ scopeChoice: 'global', contentMode: 'source', searchFocusRequest: 1 });
  });
});
