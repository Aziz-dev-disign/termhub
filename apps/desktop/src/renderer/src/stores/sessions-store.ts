import { create } from 'zustand';
import type {
  AdoptSessionRequest,
  CreateTermHubSessionRequest,
  IpcResult,
  SessionsListing,
  TermHubApi,
  TermHubSession,
  TmuxSessionInfo,
  Unsubscribe,
} from '@termhub/shared';

import type { RestartAgentAction } from '@renderer/lib/agents';
import { fromThrown, preloadMissing, toAppError, type AppError } from '@renderer/lib/app-error';
import { isLiveSession } from '@renderer/lib/session-status';
import { getTermHubApi } from '@renderer/lib/termhub-api';
import { useProjectsStore } from '@renderer/stores/projects-store';
import { setSessionsRefresher, useTerminalStore } from '@renderer/stores/terminal-store';
import { useUiStore } from '@renderer/stores/ui-store';

/**
 * TermHub sessions (Phase 4). Main is the source of truth: it reconciles every
 * record against tmux on `sessions.list` (idempotent) and broadcasts
 * `sessions:changed` on every status/metadata change. This store only mirrors
 * the latest listing; it never infers a status on its own.
 */

export type ActionResult<T> = { ok: true; data: T } | { ok: false; error: AppError };

/** Which session dialog is open (one at a time). */
export type SessionDialogState =
  | { kind: 'new'; projectId: string | null }
  | { kind: 'rename'; sessionId: string }
  | { kind: 'stop'; sessionId: string }
  | { kind: 'restart'; sessionId: string }
  | { kind: 'delete'; sessionId: string }
  | { kind: 'adopt'; sessionName: string }
  | { kind: 'stop-unlinked'; sessionName: string };

interface SessionsState {
  sessions: TermHubSession[];
  unlinked: TmuxSessionInfo[];
  /** false when tmux was unavailable for the last listing (statuses are the last known ones). */
  reconciled: boolean;
  databaseAvailable: boolean;
  loading: boolean;
  /** True once a listing has been received at least once. */
  loaded: boolean;
  /** Error of the last listing request. */
  error: AppError | null;
  /**
   * TermHub session selected in the Workspace (persisted with
   * workspace.selectSession). NOT restored at startup and nothing is
   * attached at launch: workspace restoration is Phase 8.
   */
  activeSessionId: string | null;
  dialog: SessionDialogState | null;

  /** Subscribes to changes / focus / visibility and loads the listing. Returns the cleanup. */
  init: () => Unsubscribe;
  /** Re-lists. Concurrent calls share one request (plus one follow-up if asked meanwhile). */
  load: () => Promise<void>;
  /** Creates the session (record + tmux), selects it and attaches. */
  create: (req: CreateTermHubSessionRequest) => Promise<ActionResult<TermHubSession>>;
  rename: (id: string, name: string) => Promise<ActionResult<TermHubSession>>;
  /** Destructive (confirmed by the caller): kills the tmux session, keeps the metadata. */
  stop: (id: string) => Promise<ActionResult<TermHubSession>>;
  /**
   * Explicit relaunch of a non-live session, then attach to its NEW tmux
   * session. `agentAction` applies to agent sessions only (Main default: none).
   */
  restart: (
    id: string,
    options: { runStartupCommand: boolean; agentAction?: RestartAgentAction },
  ) => Promise<ActionResult<TermHubSession>>;
  /** Metadata only (confirmed by the caller); refused by Main while live. */
  remove: (id: string) => Promise<ActionResult<void>>;
  adopt: (req: AdoptSessionRequest) => Promise<ActionResult<TermHubSession>>;
  /**
   * Shows a session in the Workspace: a live one is attached (by its tmux
   * name), a non-live one shows the "ended" panel (any other client is
   * detached). Never restarts anything.
   */
  select: (sessionId: string) => Promise<void>;
  /** Attaches an unlinked managed tmux session (no TermHub record). */
  selectUnlinked: (sessionName: string) => Promise<void>;
  /** Attaches the active session if it is live (explicit "Attach" action). */
  attachActive: () => Promise<void>;
  openDialog: (dialog: SessionDialogState) => void;
  closeDialog: () => void;
}

const REFRESH_INTERVAL_MS = 10_000;

async function call<T>(run: (api: TermHubApi) => Promise<IpcResult<T>>): Promise<ActionResult<T>> {
  const api = getTermHubApi();
  if (!api) return { ok: false, error: preloadMissing('session') };
  try {
    const result = await run(api);
    return result.ok ? { ok: true, data: result.data } : { ok: false, error: toAppError('session', result) };
  } catch (cause) {
    return { ok: false, error: fromThrown('session', cause) };
  }
}

let inFlight: Promise<void> | null = null;
let reloadRequested = false;

export const useSessionsStore = create<SessionsState>()((set, get) => {
  /** Applies one updated record locally (Main's broadcast triggers a full re-list anyway). */
  function upsert(session: TermHubSession): void {
    set((s) => {
      const index = s.sessions.findIndex((x) => x.id === session.id);
      if (index === -1) return { sessions: [...s.sessions, session] };
      const sessions = [...s.sessions];
      sessions[index] = session;
      return { sessions };
    });
  }

  async function persistActive(sessionId: string | null): Promise<void> {
    // Persistence failure must not block the view; it only loses the selection on next launch.
    await call((api) => api.workspace.selectSession({ sessionId }));
  }

  function setActive(sessionId: string | null): void {
    if (get().activeSessionId === sessionId) return;
    set({ activeSessionId: sessionId });
    void persistActive(sessionId);
  }

  async function fetchListing(): Promise<void> {
    const result = await call((api) => api.sessions.list());
    if (!result.ok) {
      set({ error: { ...result.error, context: 'sessions' } });
      return;
    }
    const listing: SessionsListing = result.data;
    const { activeSessionId } = get();
    const activeGone = activeSessionId !== null && !listing.sessions.some((x) => x.id === activeSessionId);
    set({
      sessions: listing.sessions,
      unlinked: [...listing.unlinked].sort((a, b) => a.createdAt - b.createdAt),
      reconciled: listing.reconciled,
      databaseAvailable: listing.databaseAvailable,
      loaded: true,
      error: null,
      // Only drop a selection once the database answered: an unavailable
      // database lists no records but the selection may still be valid.
      ...(activeGone && listing.databaseAvailable ? { activeSessionId: null } : {}),
    });
  }

  return {
    sessions: [],
    unlinked: [],
    reconciled: true,
    databaseAvailable: true,
    loading: false,
    loaded: false,
    error: null,
    activeSessionId: null,
    dialog: null,

    init: () => {
      const api = getTermHubApi();
      if (!api) {
        set({ error: preloadMissing('sessions') });
        return () => {};
      }
      const load = (): void => void get().load();

      setSessionsRefresher(load);
      const unsubscribeChanged = api.sessions.onChanged(() => {
        load();
        // Project live/saved session counts are computed by Main at list time.
        void useProjectsStore.getState().load();
      });

      let timer: ReturnType<typeof setInterval> | undefined;
      const syncTimer = (): void => {
        if (document.visibilityState === 'visible') {
          timer ??= setInterval(load, REFRESH_INTERVAL_MS);
        } else if (timer !== undefined) {
          clearInterval(timer);
          timer = undefined;
        }
      };
      const onVisibility = (): void => {
        syncTimer();
        if (document.visibilityState === 'visible') load();
      };
      window.addEventListener('focus', load);
      document.addEventListener('visibilitychange', onVisibility);
      syncTimer();

      load();

      return () => {
        setSessionsRefresher(null);
        unsubscribeChanged();
        window.removeEventListener('focus', load);
        document.removeEventListener('visibilitychange', onVisibility);
        if (timer !== undefined) clearInterval(timer);
      };
    },

    load: () => {
      if (inFlight) {
        reloadRequested = true;
        return inFlight;
      }
      set({ loading: true });
      inFlight = (async () => {
        try {
          do {
            reloadRequested = false;
            await fetchListing();
          } while (reloadRequested);
        } finally {
          inFlight = null;
          set({ loading: false });
        }
      })();
      return inFlight;
    },

    create: async (req) => {
      const result = await call((api) => api.sessions.create(req));
      if (result.ok) {
        upsert(result.data);
        useUiStore.getState().navigate('workspace');
        setActive(result.data.id);
        void useTerminalStore.getState().attach(result.data.tmuxSessionName);
      }
      void get().load();
      return result;
    },

    rename: async (id, name) => {
      const result = await call((api) => api.sessions.rename({ id, name }));
      if (result.ok) upsert(result.data);
      return result;
    },

    stop: async (id) => {
      const session = get().sessions.find((x) => x.id === id);
      if (!session) return { ok: false, error: notFound() };
      const api = getTermHubApi();
      if (!api) return { ok: false, error: preloadMissing('session') };
      const result = await useTerminalStore
        .getState()
        .endSession(session.tmuxSessionName, () => api.sessions.stop({ id, confirm: true }));
      if (result.ok) upsert(result.data);
      void get().load();
      return result.ok ? result : { ok: false, error: { ...result.error, context: 'session' } };
    },

    restart: async (id, { runStartupCommand, agentAction }) => {
      const { terminalSize } = useTerminalStore.getState();
      const result = await call((api) =>
        api.sessions.restart({ id, runStartupCommand, ...(agentAction ? { agentAction } : {}), ...terminalSize }),
      );
      if (result.ok) {
        upsert(result.data);
        useUiStore.getState().navigate('workspace');
        setActive(result.data.id);
        // The restarted session lives under a NEW tmux name.
        void useTerminalStore.getState().attach(result.data.tmuxSessionName);
      }
      void get().load();
      return result;
    },

    remove: async (id) => {
      const result = await call((api) => api.sessions.delete({ id, confirm: true }));
      if (result.ok) {
        set((s) => ({ sessions: s.sessions.filter((x) => x.id !== id) }));
        if (get().activeSessionId === id) setActive(null);
      }
      void get().load();
      return result;
    },

    adopt: async (req) => {
      const result = await call((api) => api.sessions.adopt(req));
      if (result.ok) {
        upsert(result.data);
        set((s) => ({ unlinked: s.unlinked.filter((x) => x.name !== req.sessionName) }));
        // Keep showing it if it is the session on screen.
        const terminal = useTerminalStore.getState();
        const shown = terminal.targetSessionName ?? terminal.currentClient?.sessionName ?? null;
        if (shown === req.sessionName) setActive(result.data.id);
      }
      void get().load();
      return result;
    },

    select: async (sessionId) => {
      const session = get().sessions.find((x) => x.id === sessionId);
      if (!session) return;
      useUiStore.getState().navigate('workspace');
      setActive(sessionId);
      const terminal = useTerminalStore.getState();
      if (isLiveSession(session)) await terminal.attach(session.tmuxSessionName);
      else await terminal.release();
    },

    selectUnlinked: async (sessionName) => {
      useUiStore.getState().navigate('workspace');
      setActive(null);
      await useTerminalStore.getState().attach(sessionName);
    },

    attachActive: async () => {
      const { activeSessionId, sessions } = get();
      const session = sessions.find((x) => x.id === activeSessionId);
      if (session && isLiveSession(session)) await useTerminalStore.getState().attach(session.tmuxSessionName);
    },

    openDialog: (dialog) => set({ dialog }),
    closeDialog: () => set({ dialog: null }),
  };
});

function notFound(): AppError {
  return {
    context: 'session',
    code: 'SESSION_RECORD_NOT_FOUND',
    message: 'This session no longer exists. The list has been refreshed.',
  };
}

/** Sessions shown in the sidebar, in display order (selected project only, or all grouped by project). */
export function sidebarSessions(
  sessions: readonly TermHubSession[],
  selectedProjectId: string | null,
  projectOrder: readonly string[],
): TermHubSession[] {
  if (selectedProjectId !== null) return sessions.filter((x) => x.projectId === selectedProjectId);
  const rank = new Map(projectOrder.map((id, index) => [id, index]));
  return [...sessions].sort(
    (a, b) =>
      (rank.get(a.projectId) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.projectId) ?? Number.MAX_SAFE_INTEGER) ||
      a.createdAt - b.createdAt,
  );
}
