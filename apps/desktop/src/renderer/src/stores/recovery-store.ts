import { create } from 'zustand';
import type { IpcResult, RecoverDatabaseResult, TermHubApi, TermHubSession, Unsubscribe } from '@termhub/shared';

import { fromThrown, preloadMissing, toAppError, type AppError } from '@renderer/lib/app-error';
import {
  classifyRestartError,
  interruptedSessions,
  PLAIN_SHELL_RESTART,
  type GroupedRestartOutcome,
  type GroupedRestartPlanItem,
} from '@renderer/lib/recovery';
import { getTermHubApi } from '@renderer/lib/termhub-api';
import { useProjectsStore } from '@renderer/stores/projects-store';
import { useSessionsStore } from '@renderer/stores/sessions-store';
import { useSystemStore } from '@renderer/stores/system-store';
import { useTerminalStore } from '@renderer/stores/terminal-store';

/**
 * Phase 8 — restoration UI state: the "interrupted sessions" panel, the
 * grouped "Restart all as plain shells" action and the explicit recovery of
 * an unreadable database. Nothing here runs without a user click, except
 * showing the panel once per launch.
 */

export type GroupedRestartState =
  | { phase: 'idle' }
  | { phase: 'confirm' }
  | { phase: 'running'; done: number; total: number }
  | { phase: 'done'; outcomes: GroupedRestartOutcome[] };

export type DatabaseRecoveryState =
  | { phase: 'idle' }
  | { phase: 'running' }
  | { phase: 'error'; error: AppError }
  | { phase: 'done'; backupPath: string };

interface RecoveryState {
  panelOpen: boolean;
  /** The automatic once-per-launch check already ran. */
  autoChecked: boolean;
  groupedRestart: GroupedRestartState;
  databaseRecovery: DatabaseRecoveryState;
  /** The database error notice was dismissed for this launch (Settings still shows it). */
  databaseNoticeDismissed: boolean;

  /** Watches the sessions listing to open the panel once per launch. Returns the cleanup. */
  init: () => Unsubscribe;
  openPanel: () => void;
  dismissPanel: () => void;
  openGroupedRestart: () => void;
  closeGroupedRestart: () => void;
  /** Runs the confirmed plan sequentially; one failure never stops the others. */
  runGroupedRestart: (plan: readonly GroupedRestartPlanItem[]) => Promise<void>;
  /** Confirmed by the caller: sets the unreadable database aside and starts a new one. */
  recoverDatabase: () => Promise<void>;
  resetDatabaseRecoveryError: () => void;
  dismissDatabaseNotice: () => void;
}

async function invoke<T>(run: (api: TermHubApi) => Promise<IpcResult<T>>): Promise<
  { ok: true; data: T } | { ok: false; error: AppError }
> {
  const api = getTermHubApi();
  if (!api) return { ok: false, error: preloadMissing('session') };
  try {
    const result = await run(api);
    return result.ok ? { ok: true, data: result.data } : { ok: false, error: toAppError('session', result) };
  } catch (cause) {
    return { ok: false, error: fromThrown('session', cause) };
  }
}

async function restartOne(session: TermHubSession): Promise<GroupedRestartOutcome> {
  const { terminalSize } = useTerminalStore.getState();
  const result = await invoke((api) =>
    api.sessions.restart({ id: session.id, ...PLAIN_SHELL_RESTART, ...terminalSize }),
  );
  if (result.ok) return { sessionId: session.id, name: session.name, outcome: 'restarted' };
  const reason = classifyRestartError(result.error.code);
  if (reason) {
    return { sessionId: session.id, name: session.name, outcome: 'skipped', reason, message: result.error.message };
  }
  return {
    sessionId: session.id,
    name: session.name,
    outcome: 'failed',
    code: result.error.code,
    message: result.error.message,
  };
}

export const useRecoveryStore = create<RecoveryState>()((set, get) => ({
  panelOpen: false,
  autoChecked: false,
  groupedRestart: { phase: 'idle' },
  databaseRecovery: { phase: 'idle' },
  databaseNoticeDismissed: false,

  init: () => {
    const check = (): void => {
      if (get().autoChecked) return;
      const s = useSessionsStore.getState();
      // Only a successful, reconciled listing from a readable database counts:
      // stale statuses (tmux unavailable) or an empty degraded listing do not.
      if (!s.loaded || s.error !== null || !s.databaseAvailable || !s.reconciled) return;
      set({ autoChecked: true, ...(interruptedSessions(s.sessions).length > 0 ? { panelOpen: true } : {}) });
    };
    check();
    const unsubscribe = useSessionsStore.subscribe(check);
    return unsubscribe;
  },

  openPanel: () => set({ panelOpen: true }),
  dismissPanel: () => {
    if (get().groupedRestart.phase === 'running') return;
    set({ panelOpen: false, groupedRestart: { phase: 'idle' } });
  },

  openGroupedRestart: () => {
    if (get().groupedRestart.phase === 'running') return;
    set({ groupedRestart: { phase: 'confirm' } });
  },
  closeGroupedRestart: () => {
    if (get().groupedRestart.phase === 'running') return;
    set({ groupedRestart: { phase: 'idle' } });
  },

  runGroupedRestart: async (plan) => {
    if (get().groupedRestart.phase !== 'confirm') return;
    const toRestart = plan.filter((item) => item.action === 'restart');
    const outcomes: GroupedRestartOutcome[] = [];
    let attempted = 0;
    set({ groupedRestart: { phase: 'running', done: 0, total: toRestart.length } });
    for (const item of plan) {
      if (item.action === 'skip') {
        outcomes.push({ sessionId: item.session.id, name: item.session.name, outcome: 'skipped', reason: item.reason });
        continue;
      }
      // Sequential on purpose: a clear per-session result, no tmux burst.
      outcomes.push(await restartOne(item.session));
      attempted += 1;
      set({ groupedRestart: { phase: 'running', done: attempted, total: toRestart.length } });
    }
    set({ groupedRestart: { phase: 'done', outcomes } });
    // Visible panes showing a restarted session attach to it via the listing.
    void useSessionsStore.getState().load();
  },

  recoverDatabase: async () => {
    if (get().databaseRecovery.phase === 'running') return;
    set({ databaseRecovery: { phase: 'running' } });
    const result = await invoke<RecoverDatabaseResult>((api) => api.system.recoverDatabase({ confirm: true }));
    if (!result.ok) {
      set({ databaseRecovery: { phase: 'error', error: { ...result.error, context: 'system' } } });
      return;
    }
    set({ databaseRecovery: { phase: 'done', backupPath: result.data.backupPath }, databaseNoticeDismissed: false });
    const { database } = result.data;
    useSystemStore.setState((s) => (s.info ? { info: { ...s.info, database } } : {}));
    // Everything that was read from (or failed on) the old database is reloaded.
    // The workspace follows the sessions listing (panes of unknown sessions
    // become empty; live tmux sessions now appear as unlinked).
    await Promise.all([
      useSystemStore.getState().load(),
      useProjectsStore.getState().load(),
      useSessionsStore.getState().load(),
    ]);
  },

  resetDatabaseRecoveryError: () => {
    if (get().databaseRecovery.phase === 'error') set({ databaseRecovery: { phase: 'idle' } });
  },
  dismissDatabaseNotice: () => set({ databaseNoticeDismissed: true }),
}));
