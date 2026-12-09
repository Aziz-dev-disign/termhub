import { create } from 'zustand';
import type { SystemInfo } from '@termhub/shared';

import { fromThrown, preloadMissing, toAppError, type AppError } from '@renderer/lib/app-error';
import { getTermHubApi } from '@renderer/lib/termhub-api';

interface SystemState {
  info: SystemInfo | null;
  error: AppError | null;
  loading: boolean;
  /** Fetches SystemInfo from Main. Safe to call repeatedly (refresh). */
  load: () => Promise<void>;
}

export const useSystemStore = create<SystemState>()((set, get) => ({
  info: null,
  error: null,
  loading: false,

  load: async () => {
    const api = getTermHubApi();
    if (!api) {
      set({ info: null, error: preloadMissing('system') });
      return;
    }
    if (get().loading) return;
    set({ loading: true });
    try {
      const result = await api.system.getInfo();
      if (result.ok) set({ info: result.data, error: null });
      else set({ info: null, error: toAppError('system', result) });
    } catch (cause) {
      set({ info: null, error: fromThrown('system', cause) });
    } finally {
      set({ loading: false });
    }
  },
}));

// ---------------------------------------------------------------------------
// Derived selectors
// ---------------------------------------------------------------------------

export type EngineStatus =
  | { state: 'loading' }
  | { state: 'ok'; version: string; path: string; socketName: string }
  /** `reason` picks the translated label (`m.layout.engine[reason]`); `detail` comes from Main (not translated). */
  | { state: 'error'; reason: 'engineUnavailable' | 'tmuxUnavailable'; detail: string };

/** tmux engine status derived from SystemInfo or its load error. */
export function deriveEngineStatus(s: Pick<SystemState, 'info' | 'error'>): EngineStatus {
  if (s.error) {
    return { state: 'error', reason: 'engineUnavailable', detail: `${s.error.code}: ${s.error.message}` };
  }
  if (!s.info) return { state: 'loading' };
  const { tmux, socketName } = s.info;
  if (tmux.available) {
    return { state: 'ok', version: tmux.version, path: tmux.path, socketName };
  }
  return { state: 'error', reason: 'tmuxUnavailable', detail: tmux.reason };
}

export type DatabaseState = 'loading' | 'ready' | 'error';

export function deriveDatabaseState(s: Pick<SystemState, 'info' | 'error'>): DatabaseState {
  if (s.error) return 'error';
  if (!s.info) return 'loading';
  return s.info.database.status;
}

/** Subscribes to the raw fields only; derived objects are rebuilt per render. */
export function useEngineStatus(): EngineStatus {
  const info = useSystemStore((s) => s.info);
  const error = useSystemStore((s) => s.error);
  return deriveEngineStatus({ info, error });
}

export function useDatabaseState(): DatabaseState {
  return useSystemStore(deriveDatabaseState);
}
