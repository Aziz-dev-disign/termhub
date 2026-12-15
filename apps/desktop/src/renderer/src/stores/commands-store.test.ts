import type { CommandsListing, TermHubApi } from '@termhub/shared';
import { describe, expect, it, vi } from 'vitest';

import { createCommandsStore } from './commands-store';

function listing(agent: 'claude-code' | 'codex', ids: string[], checkedAt = 1): CommandsListing {
  return {
    agent,
    installation: { status: 'available', version: '2.1.345', path: '/x' },
    meta: { agent, verifiedOn: '2026-12-15', localVersionAtVerification: '2.1.345', docs: [] },
    help: { state: 'ok', options: 1, subcommands: 1 },
    versionDrift: false,
    entries: ids.map((id) => ({ id }) as never),
    checkedAt,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

function api(list: (req: { agent: string; refresh?: boolean }) => Promise<unknown>): TermHubApi {
  return { commands: { list } } as unknown as TermHubApi;
}

describe('commands store', () => {
  it('lists per agent and sends only { agent } or { agent, refresh }', async () => {
    const list = vi.fn(async (req: { agent: string }) => ({ ok: true, data: listing(req.agent as 'codex', ['a']) }));
    const store = createCommandsStore({ getApi: () => api(list), now: () => 5 });
    await store.getState().list('codex');
    await store.getState().list('claude-code', { refresh: true });
    expect(list.mock.calls.map((c) => c[0])).toEqual([{ agent: 'codex' }, { agent: 'claude-code', refresh: true }]);
    expect(store.getState().listings.codex.status).toBe('ready');
    expect(store.getState().listings['claude-code'].data?.entries).toHaveLength(1);
  });

  it('drops an older answer that arrives after a refresh', async () => {
    const first = deferred<unknown>();
    const second = deferred<unknown>();
    const answers = [first, second];
    const store = createCommandsStore({ getApi: () => api(() => answers.shift()!.promise), now: () => 1 });
    const a = store.getState().list('codex');
    const b = store.getState().list('codex', { refresh: true });
    second.resolve({ ok: true, data: listing('codex', ['new'], 2) });
    await b;
    first.resolve({ ok: true, data: listing('codex', ['old'], 1) });
    await a;
    expect(store.getState().listings.codex.data?.entries.map((e) => e.id)).toEqual(['new']);
  });

  it('keeps the last good listing on failure and marks it as not current', async () => {
    let fail = false;
    const store = createCommandsStore({
      getApi: () => api(async () => (fail ? { ok: false, error: { code: 'INTERNAL_ERROR', message: 'boom' } } : { ok: true, data: listing('codex', ['a']) })),
      now: () => 9,
    });
    await store.getState().list('codex');
    fail = true;
    await store.getState().list('codex', { refresh: true });
    const state = store.getState().listings.codex;
    expect(state.status).toBe('error');
    expect(state.data?.entries).toHaveLength(1);
    expect(state.lastError).toMatchObject({ code: 'INTERNAL_ERROR', at: 9 });
  });

  it('reports a missing preload instead of throwing', async () => {
    const store = createCommandsStore({ getApi: () => null, now: () => 1 });
    await store.getState().list('codex');
    expect(store.getState().listings.codex.lastError?.code).toBe('PRELOAD_MISSING');
  });

  it('rejects an answer for another agent', async () => {
    const store = createCommandsStore({ getApi: () => api(async () => ({ ok: true, data: listing('claude-code', ['a']) })), now: () => 1 });
    await store.getState().list('codex');
    expect(store.getState().listings.codex.status).toBe('error');
    expect(store.getState().listings.codex.data).toBeNull();
  });

  it('keeps the selection by id and flags it when gone', async () => {
    let ids = ['a', 'b'];
    const store = createCommandsStore({ getApi: () => api(async () => ({ ok: true, data: listing('codex', ids) })), now: () => 1 });
    await store.getState().list('codex');
    store.getState().select('codex', 'b');
    await store.getState().list('codex', { refresh: true });
    expect(store.getState().selected.codex).toBe('b');
    ids = ['a'];
    await store.getState().list('codex', { refresh: true });
    expect(store.getState().selected.codex).toBeNull();
    expect(store.getState().selectionGone.codex).toBe(true);
    store.getState().dismissSelectionGone('codex');
    expect(store.getState().selectionGone.codex).toBe(false);
  });

  it('toggles filters per catalog and clears them with the search', () => {
    const store = createCommandsStore({ getApi: () => null, now: () => 1 });
    const s = store.getState();
    s.toggleKind('codex', 'slash-command');
    s.toggleEffect('codex', 'destructive');
    s.toggleHideUnavailable('codex');
    s.setQuery('x');
    expect(store.getState().filters.codex.kinds).toEqual(['slash-command']);
    expect(store.getState().filters['claude-code'].kinds).toEqual([]);
    s.toggleKind('codex', 'slash-command');
    expect(store.getState().filters.codex.kinds).toEqual([]);
    s.clearFilters('codex');
    expect(store.getState().query).toBe('');
    expect(store.getState().filters.codex.effects).toEqual([]);
    expect(store.getState().filters.codex.hideUnavailable).toBe(false);
  });
});
