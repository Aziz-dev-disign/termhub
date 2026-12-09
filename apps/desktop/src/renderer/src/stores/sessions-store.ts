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
import { sessionDeletionMode } from '@renderer/lib/general-settings';
import { getTermHubApi } from '@renderer/lib/termhub-api';
import { useGeneralStore } from '@renderer/stores/general-store';
import { useProjectsStore } from '@renderer/stores/projects-store';
import { setSessionsRefresher, useTerminalStore } from '@renderer/stores/terminal-store';
import { useUiStore } from '@renderer/stores/ui-store';
import { useWorkspaceStore } from '@renderer/stores/workspace-store';
import { getMessages } from '@renderer/stores/language-store';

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
  /** `agentAction`: preselected choice (Phase 8 "Resume conversation"); the user still confirms. */
  | { kind: 'restart'; sessionId: string; agentAction?: RestartAgentAction }
  /** `error`: a deletion without confirmation failed (shown by the dialog). */
  | { kind: 'delete'; sessionId: string; error?: AppError }
  | { kind: 'adopt'; sessionName: string }
  | { kind: 'stop-unlinked'; sessionName: string };

interface SessionsState {
  sessions: TermHubSession[];
  unlinked: TmuxSessionInfo[];
  /** false when tmux was unavailable for the last listing (statuses are the last known ones). */
  reconciled: boolean;
  databaseAvailable: boolean;
  /** Phase 8: session rows Main could not read (hidden from `sessions`, never deleted). */
  unreadableRecords: number;
  loading: boolean;
  /** True once a listing has been received at least once. */
  loaded: boolean;
  /** Error of the last listing request. */
  error: AppError | null;
  /**
   * TermHub session of the ACTIVE workspace pane (persisted with
   * workspace.selectSession). Phase 6: maintained by the workspace store.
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
  /**
   * Settings lot 3: the single entry point of every "Delete…" for a session.
   * Opens the confirmation dialog, except when Settings > General > Confirm
   * before deleting sessions is off AND the session is already stopped: then
   * its metadata is deleted at once. If that fails (e.g. SESSION_IS_LIVE,
   * Main having seen it come back), the dialog opens with the error.
   */
  requestDelete: (id: string) => Promise<void>;
  adopt: (req: AdoptSessionRequest) => Promise<ActionResult<TermHubSession>>;
  /**
   * Shows a session in the Workspace (`openSession(…, 'active-pane')`): a
   * session already in a pane is focused there; a live one is attached, a
   * non-live one shows the "ended" panel. Never restarts anything.
   */
  select: (sessionId: string) => Promise<void>;
  /** Shows an unlinked managed tmux session (no TermHub record) in the active pane. */
  selectUnlinked: (sessionName: string) => Promise<void>;
  /** Attaches the active pane if its session is live (explicit "Attach" action). */
  attachActive: () => Promise<void>;
  /** Workspace store only: the active pane's session changed. */
  setActiveSession: (sessionId: string | null) => void;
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
      unreadableRecords: listing.unreadableRecords,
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
    unreadableRecords: 0,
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
        // Opens in the pane whose picker asked for it, else the active pane.
        void useWorkspaceStore.getState().openCreatedSession(result.data.id);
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
        // The restarted session lives under a NEW tmux name: its pane (or the
        // active pane) attaches to it.
        void useWorkspaceStore.getState().openSession({ kind: 'session', sessionId: result.data.id });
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

    requestDelete: async (id) => {
      const session = get().sessions.find((x) => x.id === id);
      const { preferences } = useGeneralStore.getState();
      if (sessionDeletionMode(preferences, session) === 'dialog') {
        get().openDialog({ kind: 'delete', sessionId: id });
        return;
      }
      const result = await get().remove(id);
      if (!result.ok) get().openDialog({ kind: 'delete', sessionId: id, error: result.error });
    },

    adopt: async (req) => {
      const result = await call((api) => api.sessions.adopt(req));
      if (result.ok) {
        upsert(result.data);
        set((s) => ({ unlinked: s.unlinked.filter((x) => x.name !== req.sessionName) }));
        // A pane showing the unlinked session now shows the session record
        // (the workspace reconciles unlinked targets with the listing).
      }
      void get().load();
      return result;
    },

    select: async (sessionId) => {
      if (!get().sessions.some((x) => x.id === sessionId)) return;
      await useWorkspaceStore.getState().openSession({ kind: 'session', sessionId }, { placement: 'active-pane' });
    },

    selectUnlinked: async (sessionName) => {
      await useWorkspaceStore.getState().openSession({ kind: 'unlinked', tmuxName: sessionName }, { placement: 'active-pane' });
    },

    attachActive: async () => {
      await useWorkspaceStore.getState().attachPane();
    },

    setActiveSession: (sessionId) => setActive(sessionId),

    openDialog: (dialog) => set({ dialog }),
    closeDialog: () => set({ dialog: null }),
  };
});

function notFound(): AppError {
  return {
    context: 'session',
    code: 'SESSION_RECORD_NOT_FOUND',
    message: getMessages().sessions.errors.sessionNotFound,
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
