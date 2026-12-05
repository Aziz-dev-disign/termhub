import { create } from 'zustand';
import type { TerminalExitedEvent, TmuxSessionInfo, Unsubscribe } from '@termhub/shared';

import { fromThrown, preloadMissing, toAppError, type AppError } from '@renderer/lib/app-error';
import { getTermHubApi } from '@renderer/lib/termhub-api';
import { discardTerminalData, startTerminalDataBus } from '@renderer/lib/terminal-data-bus';

export type { AppError } from '@renderer/lib/app-error';

export type TerminalStatus = 'idle' | 'attaching' | 'attached' | 'detached' | 'exited' | 'error';

export interface CurrentClient {
  clientId: string;
  sessionName: string;
}

export interface TerminalSize {
  cols: number;
  rows: number;
}

interface TerminalState {
  sessions: TmuxSessionInfo[];
  sessionsLoading: boolean;
  /** True once the session list has been fetched successfully at least once. */
  sessionsLoaded: boolean;
  /** The visual client currently attached, if any. */
  currentClient: CurrentClient | null;
  /** Session of the most recent client, used by "Re-attach". */
  lastSessionName: string | null;
  status: TerminalStatus;
  /** Set when the current client's PTY exited on its own. */
  lastExit: TerminalExitedEvent | null;
  lastError: AppError | null;
  /** True while a create/attach/detach request is in flight. */
  busy: boolean;
  /** Last size measured by TerminalView; used for create/attach requests. */
  terminalSize: TerminalSize;

  /** Subscribes to terminal events and loads the session list. */
  init: () => Unsubscribe;
  refreshSessions: () => Promise<void>;
  createSessionAndAttach: () => Promise<void>;
  attach: (sessionName: string) => Promise<void>;
  detach: () => Promise<void>;
  reattach: () => Promise<void>;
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

export const useTerminalStore = create<TerminalState>()((set, get) => ({
  sessions: [],
  sessionsLoading: false,
  sessionsLoaded: false,
  currentClient: null,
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
        if (awaitingFirstOutput.delete(clientId)) void get().refreshSessions();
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
          void get().refreshSessions();
        }
      }),
      api.terminal.onExited((event) => {
        discardTerminalData(event.clientId);
        awaitingFirstOutput.delete(event.clientId);
        if (intentionalDetaches.delete(event.clientId)) return;
        if (get().currentClient?.clientId === event.clientId) {
          set({
            currentClient: null,
            status: 'exited',
            lastExit: event,
            lastSessionName: event.sessionName,
          });
          void get().refreshSessions();
        }
      }),
      api.terminal.onError(({ clientId, message }) => {
        const isCurrent = clientId === null || get().currentClient?.clientId === clientId;
        if (isCurrent) {
          set({ lastError: { context: 'terminal', code: 'TERMINAL_ERROR', message } });
        }
      }),
    ];

    void get().refreshSessions();

    return () => {
      for (const unsubscribe of unsubscribers) unsubscribe();
    };
  },

  refreshSessions: async () => {
    const api = getTermHubApi();
    if (!api) {
      set({ lastError: preloadMissing('sessions') });
      return;
    }
    set({ sessionsLoading: true });
    try {
      const result = await api.terminal.listSessions();
      if (result.ok) {
        const sessions = [...result.data].sort((a, b) => a.createdAt - b.createdAt);
        set({ sessions, sessionsLoaded: true });
      } else {
        set({ lastError: toAppError('sessions', result) });
      }
    } catch (cause) {
      set({ lastError: fromThrown('sessions', cause) });
    } finally {
      set({ sessionsLoading: false });
    }
  },

  createSessionAndAttach: async () => {
    const api = getTermHubApi();
    if (!api) {
      set({ lastError: preloadMissing('create') });
      return;
    }
    if (get().busy) return;
    set({ busy: true, lastError: null });
    try {
      const result = await api.terminal.createSession({ ...get().terminalSize });
      if (!result.ok) {
        set({ status: 'error', lastError: toAppError('create', result) });
        return;
      }
      set({ busy: false });
      await get().attach(result.data.sessionName);
    } catch (cause) {
      set({ status: 'error', lastError: fromThrown('create', cause) });
    } finally {
      set({ busy: false });
      void get().refreshSessions();
    }
  },

  attach: async (sessionName) => {
    const api = getTermHubApi();
    if (!api) {
      set({ lastError: preloadMissing('attach') });
      return;
    }
    const { busy, currentClient } = get();
    if (busy) return;
    if (currentClient?.sessionName === sessionName) return;

    // One visual client at a time in Phase 0: detach the current one first.
    if (currentClient) {
      await get().detach();
      if (get().currentClient) return; // detach failed; error already shown
    }

    set({ busy: true, status: 'attaching', lastError: null, lastExit: null });
    try {
      const result = await api.terminal.attach({ sessionName, ...get().terminalSize });
      if (result.ok) {
        awaitingFirstOutput.add(result.data.clientId);
        set({
          currentClient: { clientId: result.data.clientId, sessionName: result.data.sessionName },
          lastSessionName: result.data.sessionName,
          status: 'attached',
        });
      } else {
        set({ status: 'error', lastError: toAppError('attach', result) });
      }
    } catch (cause) {
      set({ status: 'error', lastError: fromThrown('attach', cause) });
    } finally {
      set({ busy: false });
      void get().refreshSessions();
    }
  },

  detach: async () => {
    const api = getTermHubApi();
    if (!api) {
      set({ lastError: preloadMissing('detach') });
      return;
    }
    const { busy, currentClient } = get();
    if (busy || !currentClient) return;

    set({ busy: true, lastError: null });
    intentionalDetaches.add(currentClient.clientId);
    try {
      const result = await api.terminal.detach({ clientId: currentClient.clientId });
      if (result.ok) {
        discardTerminalData(currentClient.clientId);
        set({
          currentClient: null,
          status: 'detached',
          lastSessionName: currentClient.sessionName,
        });
      } else {
        intentionalDetaches.delete(currentClient.clientId);
        set({ lastError: toAppError('detach', result) });
      }
    } catch (cause) {
      intentionalDetaches.delete(currentClient.clientId);
      set({ lastError: fromThrown('detach', cause) });
    } finally {
      set({ busy: false });
      void get().refreshSessions();
    }
  },

  reattach: async () => {
    const { lastSessionName } = get();
    if (lastSessionName) await get().attach(lastSessionName);
  },

  setTerminalSize: (size) => {
    const current = get().terminalSize;
    if (current.cols !== size.cols || current.rows !== size.rows) {
      set({ terminalSize: size });
    }
  },

  clearError: () => set({ lastError: null }),
}));
