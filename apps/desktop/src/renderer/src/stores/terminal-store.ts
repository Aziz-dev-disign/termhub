import { create } from 'zustand';
import type { IpcResult, TerminalExitedEvent, Unsubscribe } from '@termhub/shared';

import { fromThrown, preloadMissing, toAppError, type AppError } from '@renderer/lib/app-error';
import { getTermHubApi } from '@renderer/lib/termhub-api';
import { discardTerminalData, startTerminalDataBus } from '@renderer/lib/terminal-data-bus';
import { getMessages } from '@renderer/stores/language-store';

export type { AppError } from '@renderer/lib/app-error';

/**
 * Status of ONE pane's visual client.
 * - idle:      nothing requested yet.
 * - attaching: an attach request is queued or running.
 * - attached:  a tmux control client is attached (`client` is set).
 * - detached:  no client, the tmux session is still alive (user Detach, or the
 *              pane's tab is hidden — then `suspended` is true).
 * - exited:    the client went away on its own, the tmux session is alive.
 * - ended:     the tmux session itself is gone. No re-attach.
 * - error:     the last attach failed (never retried automatically).
 */
export type TerminalStatus = 'idle' | 'attaching' | 'attached' | 'detached' | 'exited' | 'ended' | 'error';

export interface TerminalSize {
  cols: number;
  rows: number;
}

export interface AttachedClient {
  clientId: string;
  sessionName: string;
  /**
   * Size sent with `attach()`. The engine's attach snapshot (history + screen
   * drawn with absolute positions) is built for exactly this size, so the
   * TerminalView must create xterm at this size before writing any data, then
   * fit to its container (which resizes tmux too).
   */
  attachSize: TerminalSize;
}

/** Terminal-layer state of one workspace pane. */
export interface PaneClient {
  /** tmux session the pane is about: being attached, attached, or last shown. */
  sessionName: string | null;
  client: AttachedClient | null;
  status: TerminalStatus;
  /** Set when the client exited on its own (or the session ended under it). */
  lastExit: TerminalExitedEvent | null;
  /** Error of the last attach of this pane. */
  error: AppError | null;
  /** Detached because its tab is hidden: re-attached when the tab is shown again. */
  suspended: boolean;
  /** An operation is queued or running for this pane. */
  busy: boolean;
}

/**
 * The session listing lives in the sessions store. The terminal store only
 * signals that tmux state may have changed (attach, detach, exit, stop)
 * through this hook, registered by the sessions store (no import cycle).
 */
let sessionsRefresher: (() => void) | null = null;
export function setSessionsRefresher(refresher: (() => void) | null): void {
  sessionsRefresher = refresher;
}

export type EndResult<T> = { ok: true; data: T } | { ok: false; error: AppError };

interface TerminalState {
  /** paneId -> its client state. Only panes the terminal layer knows about. */
  panes: Record<string, PaneClient>;
  /** Active workspace pane (set by the workspace store); drives `terminalSize`. */
  activePaneId: string | null;
  /** Last global error (shown by the ErrorBanner). */
  lastError: AppError | null;
  /** Size of the active pane; used for create/restart requests. */
  terminalSize: TerminalSize;

  /** Subscribes to terminal events. */
  init: () => Unsubscribe;
  refreshSessions: () => void;
  /**
   * Shows `sessionName` in `paneId`: detaches the pane's previous client (if
   * any), then attaches. Serialized per pane; the latest request of a pane
   * wins (stale results are rolled back). Never touches other panes.
   */
  attachPane: (paneId: string, sessionName: string) => Promise<void>;
  /** User "Detach": the pane keeps its session and shows "Not attached". */
  detachPane: (paneId: string) => Promise<void>;
  /**
   * Replaces the pane's client with a new one attached at the pane's current
   * (measured) size: the attach snapshot is then drawn for exactly the size
   * the terminal shows. Used when the terminal fitted to a size different
   * from its attach size. Detach + attach only: tmux and the processes are
   * untouched.
   */
  reattachPane: (paneId: string) => Promise<void>;
  /** The pane's tab is hidden: detach, remember to re-attach when shown. */
  suspendPane: (paneId: string) => Promise<void>;
  /** The pane closed or changed target: detach and forget its state. */
  releasePane: (paneId: string) => Promise<void>;
  /**
   * Destructive: kills an UNLINKED managed tmux session. Call only after user
   * confirmation. Resolves to null on success, the error otherwise.
   */
  killSession: (sessionName: string) => Promise<AppError | null>;
  /**
   * Runs a destructive request that ends the tmux session `sessionName`
   * (e.g. `sessions.stop`) inside the queue of the pane showing it, so no
   * pending attach runs after it and the client is released cleanly. Call
   * only after user confirmation.
   */
  endSession: <T>(sessionName: string, request: () => Promise<IpcResult<T>>) => Promise<EndResult<T>>;
  setActivePane: (paneId: string | null) => void;
  /**
   * Size of a pane, used for its next attach. 'measured' comes from a fitted
   * xterm and is authoritative; an 'estimate' (pane without terminal yet) is
   * ignored once the pane has been measured: the attach snapshot is drawn for
   * the attach size, so it must equal the size the terminal will fit to.
   */
  setPaneSize: (paneId: string, size: TerminalSize, source?: 'measured' | 'estimate') => void;
  showError: (error: AppError) => void;
  clearError: () => void;
}

const DEFAULT_SIZE: TerminalSize = { cols: 80, rows: 24 };

const IDLE_PANE: PaneClient = {
  sessionName: null,
  client: null,
  status: 'idle',
  lastExit: null,
  error: null,
  suspended: false,
  busy: false,
};

/** Clients we are detaching on purpose: their exit must not be shown as a crash. */
const intentionalDetaches = new Set<string>();

/**
 * Clients whose first output has not arrived yet. tmux registers a client
 * only once it is really attached, and it draws the screen right after: the
 * first output is the earliest point where the listing reports accurate
 * client counts.
 */
const awaitingFirstOutput = new Set<string>();

/** Last size per pane (not rendered: kept out of the store state). */
const paneSizes = new Map<string, TerminalSize>();
/** Panes whose size comes from a fitted terminal (estimates no longer apply). */
const measuredPanes = new Set<string>();

/**
 * One operation chain per pane: attach/detach/stop of a pane run one at a
 * time (no orphan client, no mixed output), panes run independently. Each
 * request takes a token from a GLOBAL sequence; an operation whose token is
 * no longer its pane's latest is skipped or rolled back (stale result).
 */
interface PaneQueue {
  chain: Promise<void>;
  latest: number;
  pending: number;
}
const queues = new Map<string, PaneQueue>();
let tokenSeq = 0;

function queueOf(paneId: string): PaneQueue {
  let queue = queues.get(paneId);
  if (!queue) {
    queue = { chain: Promise.resolve(), latest: 0, pending: 0 };
    queues.set(paneId, queue);
  }
  return queue;
}

function nextToken(paneId: string): number {
  const token = ++tokenSeq;
  queueOf(paneId).latest = token;
  return token;
}

const isStale = (paneId: string, token: number): boolean => queues.get(paneId)?.latest !== token;

function clampSize(size: TerminalSize): TerminalSize {
  return {
    cols: Math.min(1000, Math.max(2, Math.floor(size.cols))),
    rows: Math.min(500, Math.max(1, Math.floor(size.rows))),
  };
}

/** The tmux session no longer exists: the pane shows "ended", never an attach error. */
function isSessionGone(code: string): boolean {
  return code === 'SESSION_NOT_FOUND';
}

export const useTerminalStore = create<TerminalState>()((set, get) => {
  function patchPane(paneId: string, patch: Partial<PaneClient>): void {
    set((s) => {
      const current = s.panes[paneId];
      if (!current) return { panes: { ...s.panes, [paneId]: { ...IDLE_PANE, ...patch } } };
      return { panes: { ...s.panes, [paneId]: { ...current, ...patch } } };
    });
  }

  function forgetPane(paneId: string): void {
    set((s) => {
      if (!(paneId in s.panes)) return s;
      const panes = { ...s.panes };
      delete panes[paneId];
      return { panes };
    });
  }

  function enqueue(paneId: string, op: () => Promise<void>): Promise<void> {
    const queue = queueOf(paneId);
    queue.pending += 1;
    if (get().panes[paneId]) patchPane(paneId, { busy: true });
    const run = queue.chain.then(op).catch(() => {
      // Each op reports its own errors; keep the chain alive.
    });
    queue.chain = run.finally(() => {
      queue.pending -= 1;
      if (queue.pending > 0) return;
      if (get().panes[paneId]) patchPane(paneId, { busy: false });
      else if (queues.get(paneId) === queue) queues.delete(paneId);
    });
    return queue.chain;
  }

  function paneOfClient(clientId: string): string | null {
    for (const [paneId, pane] of Object.entries(get().panes)) {
      if (pane.client?.clientId === clientId) return paneId;
    }
    return null;
  }

  /** Detaches the pane's client (inside its queue). Returns false on failure. */
  async function detachClient(paneId: string): Promise<boolean> {
    const api = getTermHubApi();
    const client = get().panes[paneId]?.client;
    if (!api || !client) return true;
    intentionalDetaches.add(client.clientId);
    try {
      const result = await api.terminal.detach({ clientId: client.clientId });
      if (!result.ok) {
        intentionalDetaches.delete(client.clientId);
        set({ lastError: toAppError('detach', result) });
        return false;
      }
    } catch (cause) {
      intentionalDetaches.delete(client.clientId);
      set({ lastError: fromThrown('detach', cause) });
      return false;
    }
    discardTerminalData(client.clientId);
    awaitingFirstOutput.delete(client.clientId);
    if (get().panes[paneId]?.client?.clientId === client.clientId) patchPane(paneId, { client: null });
    return true;
  }

  /** Detaches a client attached for a request that got superseded (or whose pane closed). */
  async function dropOrphan(clientId: string): Promise<void> {
    const api = getTermHubApi();
    intentionalDetaches.add(clientId);
    discardTerminalData(clientId);
    awaitingFirstOutput.delete(clientId);
    try {
      await api?.terminal.detach({ clientId });
    } catch {
      // The client may already be gone; nothing else to do.
    }
    discardTerminalData(clientId);
  }

  async function runAttach(paneId: string, sessionName: string, token: number): Promise<void> {
    const api = getTermHubApi();
    if (!api) {
      set({ lastError: preloadMissing('attach') });
      return;
    }
    if (isStale(paneId, token)) return;

    if (get().panes[paneId]?.client?.sessionName === sessionName) {
      patchPane(paneId, { status: 'attached' });
      return;
    }

    // One client per pane: detach the previous one first.
    if (!(await detachClient(paneId))) {
      if (!isStale(paneId, token)) {
        patchPane(paneId, { status: get().panes[paneId]?.client ? 'attached' : 'error' });
      }
      return;
    }
    if (isStale(paneId, token)) return;

    patchPane(paneId, { status: 'attaching', lastExit: null, error: null, sessionName });
    const attachSize = clampSize(paneSizes.get(paneId) ?? get().terminalSize);
    try {
      const result = await api.terminal.attach({ sessionName, ...attachSize });
      if (!result.ok) {
        if (isStale(paneId, token)) return;
        if (isSessionGone(result.error.code)) {
          // Killed outside TermHub (or stopped meanwhile): an ended session, not a failure.
          patchPane(paneId, { status: 'ended', error: null });
          get().refreshSessions();
          return;
        }
        const error = toAppError('attach', result);
        patchPane(paneId, { status: 'error', error });
        set({ lastError: error });
        return;
      }
      const stale = isStale(paneId, token) || !get().panes[paneId];
      if (stale) {
        await dropOrphan(result.data.clientId);
        return;
      }
      awaitingFirstOutput.add(result.data.clientId);
      patchPane(paneId, {
        client: { clientId: result.data.clientId, sessionName: result.data.sessionName, attachSize },
        sessionName: result.data.sessionName,
        status: 'attached',
        suspended: false,
      });
    } catch (cause) {
      if (isStale(paneId, token)) return;
      const error = fromThrown('attach', cause);
      patchPane(paneId, { status: 'error', error });
      set({ lastError: error });
    }
  }

  async function runEnd<T>(
    paneId: string | null,
    sessionName: string,
    token: number,
    request: () => Promise<IpcResult<T>>,
  ): Promise<EndResult<T>> {
    let result: IpcResult<T>;
    try {
      result = await request();
    } catch (cause) {
      return { ok: false, error: fromThrown('stop', cause) };
    }
    if (!result.ok) return { ok: false, error: toAppError('stop', result) };
    if (paneId !== null && get().panes[paneId]) {
      const client = get().panes[paneId]?.client;
      if (client?.sessionName === sessionName) {
        // Its exit event is expected; it no longer belongs to the pane.
        discardTerminalData(client.clientId);
        awaitingFirstOutput.delete(client.clientId);
        patchPane(paneId, { client: null });
      }
      if (!isStale(paneId, token)) {
        patchPane(paneId, { status: 'ended', sessionName, lastExit: null, suspended: false });
      }
    }
    return { ok: true, data: result.data };
  }

  return {
    panes: {},
    activePaneId: null,
    lastError: null,
    terminalSize: DEFAULT_SIZE,

    init: () => {
      const api = getTermHubApi();
      if (!api) {
        set({ lastError: preloadMissing('system') });
        return () => {};
      }

      const unsubscribers: Unsubscribe[] = [
        startTerminalDataBus(api),
        api.terminal.onData(({ clientId }) => {
          if (awaitingFirstOutput.delete(clientId)) get().refreshSessions();
        }),
        api.terminal.onAttached(({ clientId, sessionName }) => {
          // `attach()` already applied the state; this only confirms it.
          const paneId = paneOfClient(clientId);
          if (paneId !== null) patchPane(paneId, { status: 'attached', sessionName });
        }),
        api.terminal.onDetached(({ clientId, sessionName }) => {
          discardTerminalData(clientId);
          awaitingFirstOutput.delete(clientId);
          const paneId = paneOfClient(clientId);
          if (paneId !== null) {
            patchPane(paneId, { client: null, status: 'detached', sessionName });
            get().refreshSessions();
          }
        }),
        api.terminal.onExited((event) => {
          discardTerminalData(event.clientId);
          awaitingFirstOutput.delete(event.clientId);
          if (intentionalDetaches.delete(event.clientId)) return;
          const paneId = paneOfClient(event.clientId);
          if (paneId !== null) {
            patchPane(paneId, {
              client: null,
              status: event.sessionAlive ? 'exited' : 'ended',
              lastExit: event,
              sessionName: event.sessionName,
              suspended: false,
            });
          }
          get().refreshSessions();
        }),
        api.terminal.onError(({ clientId, message }) => {
          if (clientId === null || paneOfClient(clientId) !== null) {
            set({ lastError: { context: 'terminal', code: 'TERMINAL_ERROR', message } });
          }
        }),
      ];

      return () => {
        for (const unsubscribe of unsubscribers) unsubscribe();
      };
    },

    refreshSessions: () => {
      sessionsRefresher?.();
    },

    attachPane: async (paneId, sessionName) => {
      if (!getTermHubApi()) {
        set({ lastError: preloadMissing('attach') });
        return;
      }
      const pane = get().panes[paneId];
      // Already attached / being attached to it: no-op (repeated syncs).
      if (
        pane &&
        !pane.suspended &&
        pane.sessionName === sessionName &&
        (pane.status === 'attaching' || (pane.status === 'attached' && pane.client?.sessionName === sessionName))
      ) {
        return;
      }
      const token = nextToken(paneId);
      patchPane(paneId, { sessionName, status: 'attaching', suspended: false, error: null, lastExit: null });
      await enqueue(paneId, () => runAttach(paneId, sessionName, token));
      get().refreshSessions();
    },

    detachPane: async (paneId) => {
      const pane = get().panes[paneId];
      if (!pane || (!pane.client && pane.status !== 'attaching')) return;
      const token = nextToken(paneId);
      await enqueue(paneId, async () => {
        if (isStale(paneId, token)) return;
        if (await detachClient(paneId)) patchPane(paneId, { status: 'detached', suspended: false });
      });
      get().refreshSessions();
    },

    reattachPane: async (paneId) => {
      const sessionName = get().panes[paneId]?.client?.sessionName;
      if (!sessionName) return;
      const token = nextToken(paneId);
      patchPane(paneId, { status: 'attaching' });
      await enqueue(paneId, async () => {
        if (isStale(paneId, token)) return;
        if (!(await detachClient(paneId))) {
          if (!isStale(paneId, token)) patchPane(paneId, { status: get().panes[paneId]?.client ? 'attached' : 'error' });
          return;
        }
        await runAttach(paneId, sessionName, token);
      });
      get().refreshSessions();
    },

    suspendPane: async (paneId) => {
      const pane = get().panes[paneId];
      if (!pane || pane.suspended || (!pane.client && pane.status !== 'attaching')) return;
      const token = nextToken(paneId);
      patchPane(paneId, { suspended: true });
      await enqueue(paneId, async () => {
        if (isStale(paneId, token)) return;
        if (await detachClient(paneId)) patchPane(paneId, { status: 'detached' });
      });
      get().refreshSessions();
    },

    releasePane: async (paneId) => {
      if (!get().panes[paneId] && !queues.has(paneId)) return;
      const token = nextToken(paneId); // cancels pending attaches; their results are dropped
      await enqueue(paneId, async () => {
        // Best effort: even when the detach fails the client must not stay attached.
        await detachClient(paneId);
        const leftover = get().panes[paneId]?.client;
        if (leftover) {
          await dropOrphan(leftover.clientId);
          patchPane(paneId, { client: null });
        }
        // A newer request (the pane got a new target) owns the state now.
        if (!isStale(paneId, token)) forgetPane(paneId);
      });
      get().refreshSessions();
    },

    killSession: async (sessionName) => {
      const api = getTermHubApi();
      if (!api) return preloadMissing('stop');
      const result = await get().endSession(sessionName, () =>
        api.terminal.killSession({ sessionName, confirm: true }),
      );
      return result.ok ? null : result.error;
    },

    endSession: async <T>(sessionName: string, request: () => Promise<IpcResult<T>>): Promise<EndResult<T>> => {
      if (!getTermHubApi()) return { ok: false, error: preloadMissing('stop') };
      set({ lastError: null });
      const paneId =
        Object.entries(get().panes).find(
          ([, pane]) => pane.sessionName === sessionName || pane.client?.sessionName === sessionName,
        )?.[0] ?? null;
      let outcome: EndResult<T> = {
        ok: false,
        error: { context: 'stop', code: 'IPC_FAILURE', message: getMessages().terminal.stopDidNotRun },
      };
      if (paneId === null) {
        outcome = await runEnd(null, sessionName, 0, request);
      } else {
        const token = nextToken(paneId); // a pending attach must not run after this
        await enqueue(paneId, async () => {
          outcome = await runEnd(paneId, sessionName, token, request);
        });
      }
      get().refreshSessions();
      return outcome;
    },

    setActivePane: (paneId) => {
      if (get().activePaneId === paneId) return;
      const size = paneId !== null ? paneSizes.get(paneId) : undefined;
      set(size ? { activePaneId: paneId, terminalSize: size } : { activePaneId: paneId });
    },

    setPaneSize: (paneId, size, source = 'measured') => {
      if (source === 'estimate' && measuredPanes.has(paneId)) return;
      if (source === 'measured') measuredPanes.add(paneId);
      const clamped = clampSize(size);
      paneSizes.set(paneId, clamped);
      if (get().activePaneId !== paneId) return;
      const current = get().terminalSize;
      if (current.cols !== clamped.cols || current.rows !== clamped.rows) set({ terminalSize: clamped });
    },

    showError: (error) => set({ lastError: error }),
    clearError: () => set({ lastError: null }),
  };
});

/** Size known for a pane (measured or estimated), if any. */
export function paneSizeOf(paneId: string): TerminalSize | undefined {
  return paneSizes.get(paneId);
}

/** Forgets the size of a pane that no longer exists in the layout. */
export function forgetPaneSize(paneId: string): void {
  paneSizes.delete(paneId);
  measuredPanes.delete(paneId);
}
