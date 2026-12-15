import { create, type StoreApi, type UseBoundStore } from 'zustand';
import type { TermHubApi } from '@termhub/shared';
import { INSPECTOR_REFRESH_INTERVAL_MS } from '@termhub/shared/constants';
import type { InspectorSnapshot } from '@termhub/shared/inspector';

// Relative imports: this store is unit-tested (with a fake API) without the `@renderer` alias.
import { getTermHubApi, PRELOAD_MISSING_MESSAGE } from '../lib/termhub-api';

/**
 * Agent Inspector (Agent Intelligence phase 4, READ-ONLY).
 *
 * Holds the latest snapshot of the ONE session the panel is showing.
 * Freshness rules (never show an old answer as current):
 * - every request gets a per-session sequence number; an answer is applied
 *   only if it is the latest request issued for that session AND the panel is
 *   still showing that session (switching session or closing drops in-flight
 *   answers);
 * - the timer skips a tick while a request is pending for the session;
 * - a failed request keeps the last good snapshot (`status: 'error'`,
 *   `lastError`): the panel marks it as out of date, never blank, never fresh.
 */

export type InspectorStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface InspectorFetchError {
  code: string;
  message: string;
  /** Epoch ms of the failure. */
  at: number;
}

export type InspectorRequestKind = 'open' | 'timer' | 'event' | 'manual';

export interface InspectorState {
  /** Session the panel is showing (null: closed / no session). */
  sessionId: string | null;
  snapshot: InspectorSnapshot | null;
  status: InspectorStatus;
  lastError: InspectorFetchError | null;
  /** The session no longer exists (SESSION_NOT_FOUND). */
  notFound: boolean;

  /** Shows `sessionId` (null: closes). Drops in-flight answers; fetches when a session is given. */
  show: (sessionId: string | null) => Promise<void>;
  /** Requests a snapshot of the shown session. `manual` re-runs the agent detection (refresh: true). */
  request: (kind: InspectorRequestKind) => Promise<void>;
}

export interface InspectorStoreDeps {
  getApi: () => TermHubApi | null;
  now: () => number;
}

export const SESSION_NOT_FOUND = 'SESSION_NOT_FOUND';

type ApiResult = { ok: true; data: InspectorSnapshot } | { ok: false; error: InspectorFetchError };

export function createInspectorStore(deps: InspectorStoreDeps): UseBoundStore<StoreApi<InspectorState>> {
  return create<InspectorState>()((set, get) => {
    /** Latest request number issued per session. */
    const latest = new Map<string, number>();
    /** Requests in flight per session. */
    const pending = new Map<string, number>();

    async function call(sessionId: string, refresh: boolean): Promise<ApiResult> {
      const api = deps.getApi();
      // `inspector` may be absent at runtime if the preload is older than the renderer.
      if (!api || !api.inspector) {
        return { ok: false, error: { code: 'PRELOAD_MISSING', message: PRELOAD_MISSING_MESSAGE, at: deps.now() } };
      }
      try {
        const result = await api.inspector.snapshot(refresh ? { sessionId, refresh: true } : { sessionId });
        if (!result.ok) return { ok: false, error: { code: result.error.code, message: result.error.message, at: deps.now() } };
        if (result.data.sessionId !== sessionId) {
          return {
            ok: false,
            error: { code: 'INTERNAL_ERROR', message: 'The snapshot received is not the one requested.', at: deps.now() },
          };
        }
        return { ok: true, data: result.data };
      } catch (cause) {
        return {
          ok: false,
          error: { code: 'IPC_FAILURE', message: cause instanceof Error ? cause.message : String(cause), at: deps.now() },
        };
      }
    }

    return {
      sessionId: null,
      snapshot: null,
      status: 'idle',
      lastError: null,
      notFound: false,

      show: (sessionId) => {
        if (get().sessionId === sessionId && sessionId !== null) return get().request('open');
        // Whatever was in flight (for the previous session) must never be applied.
        const previous = get().sessionId;
        if (previous !== null) latest.set(previous, (latest.get(previous) ?? 0) + 1);
        set({ sessionId, snapshot: null, status: sessionId === null ? 'idle' : 'loading', lastError: null, notFound: false });
        return sessionId === null ? Promise.resolve() : get().request('open');
      },

      request: async (kind) => {
        const sessionId = get().sessionId;
        if (sessionId === null) return;
        if (kind === 'timer' && (pending.get(sessionId) ?? 0) > 0) return; // one in flight is enough
        const seq = (latest.get(sessionId) ?? 0) + 1;
        latest.set(sessionId, seq);
        pending.set(sessionId, (pending.get(sessionId) ?? 0) + 1);
        // First load only: later requests keep the snapshot visible.
        if (get().snapshot === null) set({ status: 'loading' });
        const result = await call(sessionId, kind === 'manual');
        pending.set(sessionId, Math.max(0, (pending.get(sessionId) ?? 1) - 1));
        // Superseded by a later request, or the panel moved on / closed.
        if (latest.get(sessionId) !== seq || get().sessionId !== sessionId) return;
        if (result.ok) {
          set({ snapshot: result.data, status: 'ready', lastError: null, notFound: false });
          return;
        }
        if (result.error.code === SESSION_NOT_FOUND) {
          set({ snapshot: null, status: 'error', lastError: result.error, notFound: true });
          return;
        }
        set({ status: 'error', lastError: result.error });
      },
    };
  });
}

export const useInspectorStore = createInspectorStore({ getApi: getTermHubApi, now: () => Date.now() });

// ---------------------------------------------------------------------------
// Watching (timer + window activity + sessions:changed)
// ---------------------------------------------------------------------------

export interface InspectorWatchEnv {
  /** The window is visible AND focused. */
  isActive: () => boolean;
  /** Subscribes to visibility/focus changes. Returns the cleanup. */
  onActivityChange: (listener: () => void) => () => void;
  /** Subscribes to `sessions:changed`. Returns the cleanup. */
  onSessionsChanged: (listener: () => void) => () => void;
  setInterval: (handler: () => void, ms: number) => unknown;
  clearInterval: (handle: unknown) => void;
}

export function browserWatchEnv(): InspectorWatchEnv {
  return {
    isActive: () => document.visibilityState === 'visible' && document.hasFocus(),
    onActivityChange: (listener) => {
      window.addEventListener('focus', listener);
      window.addEventListener('blur', listener);
      document.addEventListener('visibilitychange', listener);
      return () => {
        window.removeEventListener('focus', listener);
        window.removeEventListener('blur', listener);
        document.removeEventListener('visibilitychange', listener);
      };
    },
    onSessionsChanged: (listener) => getTermHubApi()?.sessions.onChanged(listener) ?? (() => {}),
    setInterval: (handler, ms) => setInterval(handler, ms),
    clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
  };
}

/**
 * Shows `sessionId` in `store` and keeps it fresh while watched: refresh now,
 * every INSPECTOR_REFRESH_INTERVAL_MS while the window is visible and focused
 * (no timer otherwise), on focus regained, and on sessions:changed. The
 * returned cleanup stops everything and closes the panel's session.
 */
export function watchInspector(
  store: UseBoundStore<StoreApi<InspectorState>>,
  sessionId: string,
  env: InspectorWatchEnv = browserWatchEnv(),
  intervalMs: number = INSPECTOR_REFRESH_INTERVAL_MS,
): () => void {
  let timer: unknown = null;
  let disposed = false;
  const stopTimer = (): void => {
    if (timer !== null) env.clearInterval(timer);
    timer = null;
  };
  const sync = (): void => {
    if (disposed) return;
    if (env.isActive()) {
      if (timer === null) {
        timer = env.setInterval(() => void store.getState().request('timer'), intervalMs);
        // Back from the background: the data may be old.
        void store.getState().request('event');
      }
    } else stopTimer();
  };
  void store.getState().show(sessionId);
  const offActivity = env.onActivityChange(sync);
  const offSessions = env.onSessionsChanged(() => {
    if (!disposed) void store.getState().request('event');
  });
  if (env.isActive()) timer = env.setInterval(() => void store.getState().request('timer'), intervalMs);
  return () => {
    disposed = true;
    stopTimer();
    offActivity();
    offSessions();
    if (store.getState().sessionId === sessionId) void store.getState().show(null);
  };
}
