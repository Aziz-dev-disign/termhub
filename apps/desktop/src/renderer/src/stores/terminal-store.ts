import { create } from 'zustand';
import type { IpcResult, TerminalExitedEvent, Unsubscribe } from '@termhub/shared';

import { fromThrown, preloadMissing, toAppError, type AppError } from '@renderer/lib/app-error';
import { getTermHubApi } from '@renderer/lib/termhub-api';
import { discardTerminalData, startTerminalDataBus } from '@renderer/lib/terminal-data-bus';

export type { AppError } from '@renderer/lib/app-error';

/**
 * - exited: the visual client went away but the tmux session is still alive
 *   (re-attach possible).
 * - ended: the tmux session itself is gone (stopped, or its last process
 *   exited). No re-attach.
 */
export type TerminalStatus = 'idle' | 'attaching' | 'attached' | 'detached' | 'exited' | 'ended' | 'error';

export interface CurrentClient {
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

export interface TerminalSize {
  cols: number;
  rows: number;
}

/**
 * The session listing lives in the sessions store (Phase 4). The terminal
 * store only signals that tmux state may have changed (attach, detach, exit,
 * stop) through this hook, registered by the sessions store; this keeps the
 * two stores free of an import cycle.
 */
let sessionsRefresher: (() => void) | null = null;
export function setSessionsRefresher(refresher: (() => void) | null): void {
  sessionsRefresher = refresher;
}

export type EndResult<T> = { ok: true; data: T } | { ok: false; error: AppError };

interface TerminalState {
  /** The visual client currently attached, if any. */
  currentClient: CurrentClient | null;
  /** Session the latest attach request targets (set while attaching). */
  targetSessionName: string | null;
  /** Session of the most recent client, used by "Re-attach". */
  lastSessionName: string | null;
  status: TerminalStatus;
  /** Set when the current client's PTY exited on its own. */
  lastExit: TerminalExitedEvent | null;
  lastError: AppError | null;
  /** True while an attach/detach/stop operation is queued or running. */
  busy: boolean;
  /** Last size measured by TerminalView; used for create/attach requests. */
  terminalSize: TerminalSize;

  /** Subscribes to terminal events. */
  init: () => Unsubscribe;
  /** Asks the sessions store to re-list (tmux state may have changed). */
  refreshSessions: () => void;
  /** Switches the view to `sessionName`. Serialized; the latest request wins. */
  attach: (sessionName: string) => Promise<void>;
  detach: () => Promise<void>;
  reattach: () => Promise<void>;
  /**
   * Destructive: kills an UNLINKED managed tmux session. Call only after user
   * confirmation. Resolves to null on success, the error otherwise.
   */
  killSession: (sessionName: string) => Promise<AppError | null>;
  /**
   * Runs a destructive request that ends the tmux session `sessionName`
   * (e.g. `sessions.stop`) inside the operation queue, so no pending attach
   * runs after it and the view's client is released cleanly. Call only after
   * user confirmation.
   */
  endSession: <T>(sessionName: string, request: () => Promise<IpcResult<T>>) => Promise<EndResult<T>>;
  /** Detaches the current client (if any) without changing the selection; used when a non-live session is shown. */
  release: () => Promise<void>;
  setTerminalSize: (size: TerminalSize) => void;
  clearError: () => void;
}

const DEFAULT_SIZE: TerminalSize = { cols: 80, rows: 24 };

/** Clients we are detaching on purpose: their exit must not be shown as a crash. */
const intentionalDetaches = new Set<string>();

/**
 * Clients whose first output has not arrived yet. tmux registers a client
 * only once it is really attached (after `attach()` resolved), and it draws
 * the screen right after: the first output is the earliest point where the
 * session list reports accurate client counts.
 */
const awaitingFirstOutput = new Set<string>();

/**
 * Attach/detach/stop operations run one at a time on this chain, so
 * two of them never interleave (no orphan client, no mixed output). Each
 * user request takes a new token; a queued or in-flight operation whose
 * token is no longer the latest is skipped or rolled back (stale result).
 */
let opChain: Promise<void> = Promise.resolve();
let latestToken = 0;
let queuedOps = 0;

export const useTerminalStore = create<TerminalState>()((set, get) => {
  function enqueue(op: () => Promise<void>): Promise<void> {
    queuedOps += 1;
    set({ busy: true });
    const run = opChain.then(op).catch(() => {
      // Each op reports its own errors; keep the chain alive.
    });
    opChain = run.finally(() => {
      queuedOps -= 1;
      if (queuedOps === 0) set({ busy: false });
    });
    return opChain;
  }

  const isStale = (token: number): boolean => token !== latestToken;

  /** Detaches the current client (inside the queue). Returns false on failure. */
  async function detachCurrent(): Promise<boolean> {
    const api = getTermHubApi();
    const current = get().currentClient;
    if (!api || !current) return true;
    intentionalDetaches.add(current.clientId);
    try {
      const result = await api.terminal.detach({ clientId: current.clientId });
      if (!result.ok) {
        intentionalDetaches.delete(current.clientId);
        set({ lastError: toAppError('detach', result) });
        return false;
      }
    } catch (cause) {
      intentionalDetaches.delete(current.clientId);
      set({ lastError: fromThrown('detach', cause) });
      return false;
    }
    discardTerminalData(current.clientId);
    awaitingFirstOutput.delete(current.clientId);
    if (get().currentClient?.clientId === current.clientId) {
      set({ currentClient: null, lastSessionName: current.sessionName });
    }
    return true;
  }

  /** Detaches a client that was attached for a request that got superseded. */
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

  /** Attach step (inside the queue). */
  async function runAttach(sessionName: string, token: number): Promise<void> {
    const api = getTermHubApi();
    if (!api) {
      set({ lastError: preloadMissing('attach') });
      return;
    }
    if (isStale(token)) return;

    if (get().currentClient?.sessionName === sessionName) {
      set({ status: 'attached', targetSessionName: null });
      return;
    }

    // One visual client at a time: detach the current one first.
    if (!(await detachCurrent())) {
      if (!isStale(token)) set({ status: get().currentClient ? 'attached' : 'error', targetSessionName: null });
      return;
    }
    if (isStale(token)) return; // a newer request will attach

    set({ status: 'attaching', lastExit: null, lastSessionName: sessionName });
    try {
      const attachSize = { ...get().terminalSize };
      const result = await api.terminal.attach({ sessionName, ...attachSize });
      if (!result.ok) {
        if (!isStale(token)) {
          set({ status: 'error', targetSessionName: null, lastError: toAppError('attach', result) });
        }
        return;
      }
      if (isStale(token)) {
        await dropOrphan(result.data.clientId);
        return;
      }
      awaitingFirstOutput.add(result.data.clientId);
      set({
        currentClient: { clientId: result.data.clientId, sessionName: result.data.sessionName, attachSize },
        lastSessionName: result.data.sessionName,
        targetSessionName: null,
        status: 'attached',
      });
    } catch (cause) {
      if (!isStale(token)) {
        set({ status: 'error', targetSessionName: null, lastError: fromThrown('attach', cause) });
      }
    }
  }

  /** Shared body of killSession / endSession (inside the queue). */
  async function runEnd<T>(
    sessionName: string,
    token: number,
    request: () => Promise<IpcResult<T>>,
  ): Promise<EndResult<T>> {
    const wasViewing = get().currentClient?.sessionName === sessionName || get().lastSessionName === sessionName;
    let result: IpcResult<T>;
    try {
      result = await request();
    } catch (cause) {
      return { ok: false, error: fromThrown('stop', cause) };
    }
    if (!result.ok) return { ok: false, error: toAppError('stop', result) };
    const current = get().currentClient;
    if (current?.sessionName === sessionName) {
      // Its exit event is expected; it no longer belongs to the view.
      discardTerminalData(current.clientId);
      awaitingFirstOutput.delete(current.clientId);
      set({ currentClient: null });
    }
    if (wasViewing && !isStale(token)) {
      set({ status: 'ended', lastSessionName: sessionName, targetSessionName: null, lastExit: null });
    }
    return { ok: true, data: result.data };
  }

  return {
    currentClient: null,
    targetSessionName: null,
    lastSessionName: null,
    status: 'idle',
    lastExit: null,
    lastError: null,
    busy: false,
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
          if (get().currentClient?.clientId === clientId) {
            set({ status: 'attached', lastSessionName: sessionName });
          }
        }),
        api.terminal.onDetached(({ clientId, sessionName }) => {
          discardTerminalData(clientId);
          awaitingFirstOutput.delete(clientId);
          if (get().currentClient?.clientId === clientId) {
            set({ currentClient: null, status: 'detached', lastSessionName: sessionName });
            get().refreshSessions();
          }
        }),
        api.terminal.onExited((event) => {
          discardTerminalData(event.clientId);
          awaitingFirstOutput.delete(event.clientId);
          if (intentionalDetaches.delete(event.clientId)) return;
          if (get().currentClient?.clientId === event.clientId) {
            set({
              currentClient: null,
              status: event.sessionAlive ? 'exited' : 'ended',
              lastExit: event,
              lastSessionName: event.sessionName,
            });
          }
          get().refreshSessions();
        }),
        api.terminal.onError(({ clientId, message }) => {
          const isCurrent = clientId === null || get().currentClient?.clientId === clientId;
          if (isCurrent) {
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

    attach: async (sessionName) => {
      if (!getTermHubApi()) {
        set({ lastError: preloadMissing('attach') });
        return;
      }
      const { currentClient, targetSessionName } = get();
      // Already showing it (and nothing else is pending): no-op.
      if (currentClient?.sessionName === sessionName && targetSessionName === null) return;
      if (targetSessionName === sessionName) return; // same request already pending

      const token = ++latestToken;
      set({
        targetSessionName: currentClient?.sessionName === sessionName ? null : sessionName,
        lastError: null,
      });
      await enqueue(() => runAttach(sessionName, token));
      get().refreshSessions();
    },

    detach: async () => {
      if (!getTermHubApi()) {
        set({ lastError: preloadMissing('detach') });
        return;
      }
      if (!get().currentClient && get().targetSessionName === null) return;
      const token = ++latestToken; // cancels pending attaches
      set({ targetSessionName: null, lastError: null });
      await enqueue(async () => {
        if (isStale(token)) return;
        const name = get().currentClient?.sessionName ?? get().lastSessionName;
        if (await detachCurrent()) {
          set({ status: 'detached', lastSessionName: name });
        }
      });
      get().refreshSessions();
    },

    reattach: async () => {
      const { lastSessionName, status } = get();
      if (lastSessionName && status !== 'ended') await get().attach(lastSessionName);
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
      const token = ++latestToken; // a pending attach must not run after this
      set({ lastError: null });
      let outcome: EndResult<T> = {
        ok: false,
        error: { context: 'stop', code: 'IPC_FAILURE', message: 'The stop request did not run.' },
      };
      await enqueue(async () => {
        outcome = await runEnd(sessionName, token, request);
      });
      get().refreshSessions();
      return outcome;
    },

    release: async () => {
      if (!getTermHubApi()) return;
      if (!get().currentClient && get().targetSessionName === null) return;
      const token = ++latestToken; // cancels pending attaches
      set({ targetSessionName: null });
      await enqueue(async () => {
        if (isStale(token)) return;
        if (await detachCurrent()) set({ status: 'idle', lastExit: null });
      });
      get().refreshSessions();
    },

    setTerminalSize: (size) => {
      const current = get().terminalSize;
      if (current.cols !== size.cols || current.rows !== size.rows) {
        set({ terminalSize: size });
      }
    },

    clearError: () => set({ lastError: null }),
  };
});
