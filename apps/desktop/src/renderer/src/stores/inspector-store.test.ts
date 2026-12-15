import type { TermHubApi } from '@termhub/shared';
import type { InspectorSnapshot } from '@termhub/shared/inspector';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createInspectorStore, watchInspector, type InspectorWatchEnv } from './inspector-store';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

function snap(sessionId: string, checkedAt: number): InspectorSnapshot {
  return { sessionId, checkedAt, notices: [] } as unknown as InspectorSnapshot;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

type Req = { sessionId: string; refresh?: boolean };
function api(snapshot: (req: Req) => Promise<unknown>): TermHubApi {
  return { inspector: { snapshot } } as unknown as TermHubApi;
}
const okRes = (s: InspectorSnapshot) => ({ ok: true, data: s });

afterEach(() => vi.useRealTimers());

describe('inspector store', () => {
  it('sends only { sessionId } on open and { sessionId, refresh: true } on manual refresh', async () => {
    const snapshot = vi.fn(async (req: Req) => okRes(snap(req.sessionId, 1)));
    const store = createInspectorStore({ getApi: () => api(snapshot), now: () => 1 });
    await store.getState().show(A);
    await store.getState().request('manual');
    await store.getState().request('event');
    expect(snapshot.mock.calls.map((c) => c[0])).toEqual([{ sessionId: A }, { sessionId: A, refresh: true }, { sessionId: A }]);
    expect(store.getState().status).toBe('ready');
  });

  it('never lets a slow old response overwrite a newer one', async () => {
    const first = deferred<unknown>();
    const second = deferred<unknown>();
    const answers = [first, second];
    const store = createInspectorStore({ getApi: () => api(() => answers.shift()!.promise), now: () => 1 });
    const a = store.getState().show(A);
    const b = store.getState().request('manual');
    second.resolve(okRes(snap(A, 2)));
    await b;
    first.resolve(okRes(snap(A, 1)));
    await a;
    expect(store.getState().snapshot?.checkedAt).toBe(2);
  });

  it('discards an in-flight answer when the session changes', async () => {
    const first = deferred<unknown>();
    const second = deferred<unknown>();
    const answers = [first, second];
    const store = createInspectorStore({ getApi: () => api(() => answers.shift()!.promise), now: () => 1 });
    const a = store.getState().show(A);
    const b = store.getState().show(B);
    expect(store.getState().snapshot).toBeNull();
    first.resolve(okRes(snap(A, 1)));
    await a;
    expect(store.getState().snapshot).toBeNull();
    second.resolve(okRes(snap(B, 2)));
    await b;
    expect(store.getState().snapshot?.sessionId).toBe(B);
  });

  it('drops the old answer when switching back to the same session', async () => {
    const first = deferred<unknown>();
    const second = deferred<unknown>();
    const third = deferred<unknown>();
    const answers = [first, second, third];
    const store = createInspectorStore({ getApi: () => api(() => answers.shift()!.promise), now: () => 1 });
    const a1 = store.getState().show(A);
    void store.getState().show(B);
    const a2 = store.getState().show(A);
    third.resolve(okRes(snap(A, 3)));
    await a2;
    first.resolve(okRes(snap(A, 1)));
    await a1;
    expect(store.getState().snapshot?.checkedAt).toBe(3);
  });

  it('discards an in-flight answer when the panel closes', async () => {
    const first = deferred<unknown>();
    const store = createInspectorStore({ getApi: () => api(() => first.promise), now: () => 1 });
    const a = store.getState().show(A);
    await store.getState().show(null);
    first.resolve(okRes(snap(A, 1)));
    await a;
    expect(store.getState().snapshot).toBeNull();
    expect(store.getState().sessionId).toBeNull();
    expect(store.getState().status).toBe('idle');
  });

  it('skips a timer tick while a request is pending', async () => {
    const first = deferred<unknown>();
    const snapshot = vi.fn(() => first.promise);
    const store = createInspectorStore({ getApi: () => api(snapshot), now: () => 1 });
    const a = store.getState().show(A);
    await store.getState().request('timer');
    await store.getState().request('timer');
    expect(snapshot).toHaveBeenCalledTimes(1);
    first.resolve(okRes(snap(A, 1)));
    await a;
    await store.getState().request('timer');
    expect(snapshot).toHaveBeenCalledTimes(2);
  });

  it('keeps the last good snapshot on failure and reports the error', async () => {
    let fail = false;
    const store = createInspectorStore({
      getApi: () => api(async () => (fail ? { ok: false, error: { code: 'INTERNAL_ERROR', message: 'boom' } } : okRes(snap(A, 1)))),
      now: () => 9,
    });
    await store.getState().show(A);
    fail = true;
    await store.getState().request('event');
    expect(store.getState().snapshot?.checkedAt).toBe(1);
    expect(store.getState().status).toBe('error');
    expect(store.getState().lastError).toEqual({ code: 'INTERNAL_ERROR', message: 'boom', at: 9 });
    fail = false;
    await store.getState().request('event');
    expect(store.getState().status).toBe('ready');
    expect(store.getState().lastError).toBeNull();
  });

  it('turns an IPC rejection into an error and keeps the snapshot', async () => {
    let boom = false;
    const store = createInspectorStore({
      getApi: () =>
        api(async () => {
          if (boom) throw new Error('ipc down');
          return okRes(snap(A, 1));
        }),
      now: () => 1,
    });
    await store.getState().show(A);
    boom = true;
    await store.getState().request('manual');
    expect(store.getState().lastError?.code).toBe('IPC_FAILURE');
    expect(store.getState().snapshot).not.toBeNull();
  });

  it('reports SESSION_NOT_FOUND distinctly and clears the snapshot', async () => {
    const store = createInspectorStore({
      getApi: () => api(async () => ({ ok: false, error: { code: 'SESSION_NOT_FOUND', message: 'gone' } })),
      now: () => 1,
    });
    await store.getState().show(A);
    expect(store.getState().notFound).toBe(true);
    expect(store.getState().snapshot).toBeNull();
  });

  it('rejects a snapshot of another session', async () => {
    const store = createInspectorStore({ getApi: () => api(async () => okRes(snap(B, 1))), now: () => 1 });
    await store.getState().show(A);
    expect(store.getState().snapshot).toBeNull();
    expect(store.getState().status).toBe('error');
  });

  it('reports a missing preload API', async () => {
    const store = createInspectorStore({ getApi: () => null, now: () => 1 });
    await store.getState().show(A);
    expect(store.getState().lastError?.code).toBe('PRELOAD_MISSING');
  });
});

function fakeEnv() {
  const state = {
    active: true,
    sessionsListeners: new Set<() => void>(),
    activityListeners: new Set<() => void>(),
    intervals: new Map<number, () => void>(),
    nextId: 1,
  };
  const env: InspectorWatchEnv = {
    isActive: () => state.active,
    onActivityChange: (l) => {
      state.activityListeners.add(l);
      return () => state.activityListeners.delete(l);
    },
    onSessionsChanged: (l) => {
      state.sessionsListeners.add(l);
      return () => state.sessionsListeners.delete(l);
    },
    setInterval: (h) => {
      const id = state.nextId++;
      state.intervals.set(id, h);
      return id;
    },
    clearInterval: (id) => void state.intervals.delete(id as number),
  };
  return { state, env };
}

describe('watchInspector', () => {
  it('refreshes on open, on timer ticks, on sessions:changed and cleans up on unmount', async () => {
    const snapshot = vi.fn(async (req: Req) => okRes(snap(req.sessionId, 1)));
    const store = createInspectorStore({ getApi: () => api(snapshot), now: () => 1 });
    const { state, env } = fakeEnv();
    const stop = watchInspector(store, A, env, 10);
    await vi.waitFor(() => expect(snapshot).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(store.getState().status).toBe('ready'));
    expect(state.intervals.size).toBe(1);
    [...state.intervals.values()][0]!();
    await vi.waitFor(() => expect(snapshot).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(store.getState().status).toBe('ready'));
    [...state.sessionsListeners][0]!();
    await vi.waitFor(() => expect(snapshot).toHaveBeenCalledTimes(3));
    stop();
    expect(state.intervals.size).toBe(0);
    expect(state.sessionsListeners.size).toBe(0);
    expect(state.activityListeners.size).toBe(0);
    expect(store.getState().sessionId).toBeNull();
  });

  it('stops the timer while the window is hidden and restarts it (with a refresh) when back', async () => {
    const snapshot = vi.fn(async (req: Req) => okRes(snap(req.sessionId, 1)));
    const store = createInspectorStore({ getApi: () => api(snapshot), now: () => 1 });
    const { state, env } = fakeEnv();
    const stop = watchInspector(store, A, env, 10);
    await vi.waitFor(() => expect(snapshot).toHaveBeenCalledTimes(1));
    state.active = false;
    state.activityListeners.forEach((l) => l());
    expect(state.intervals.size).toBe(0);
    state.active = true;
    state.activityListeners.forEach((l) => l());
    expect(state.intervals.size).toBe(1);
    await vi.waitFor(() => expect(snapshot).toHaveBeenCalledTimes(2));
    stop();
  });

  it('does not start a timer when the window is not active at open', async () => {
    const store = createInspectorStore({ getApi: () => api(async (r) => okRes(snap(r.sessionId, 1))), now: () => 1 });
    const { state, env } = fakeEnv();
    state.active = false;
    const stop = watchInspector(store, A, env, 10);
    expect(state.intervals.size).toBe(0);
    stop();
  });

  it('ignores a late answer after cleanup', async () => {
    const first = deferred<unknown>();
    const store = createInspectorStore({ getApi: () => api(() => first.promise), now: () => 1 });
    const { env } = fakeEnv();
    const stop = watchInspector(store, A, env, 10);
    stop();
    first.resolve(okRes(snap(A, 1)));
    await Promise.resolve();
    expect(store.getState().snapshot).toBeNull();
  });
});
