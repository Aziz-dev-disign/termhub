import { create } from 'zustand';
import type {
  AppearanceState,
  DeleteCustomThemeRequest,
  ExportThemeResult,
  IpcResult,
  SaveCustomThemeRequest,
  SetProjectAppearanceRequest,
  SetSessionAppearanceRequest,
  TerminalAppearanceOverrides,
  TerminalBehavior,
  TermHubApi,
  Unsubscribe,
} from '@termhub/shared';

import { DEFAULT_TERMINAL_APPEARANCE, DEFAULT_TERMINAL_BEHAVIOR } from '@renderer/lib/appearance-contract';
import { fromThrown, preloadMissing, toAppError, type AppError } from '@renderer/lib/app-error';
import { getTermHubApi } from '@renderer/lib/termhub-api';

/**
 * Settings lot 2: terminal appearance (Session > Project > Global) and
 * behavior. Main is the source of truth (SQLite preferences + override
 * columns); this store mirrors the last state it sent, from `getState`, from
 * every mutation result and from `appearance:changed` (all windows).
 *
 * Until the state is loaded — or when it cannot be (no database) — `state`
 * holds the defaults, which are the original TermHub look: terminals work
 * and look as before, and `error` says why settings are unavailable.
 */

export type ActionResult<T> = { ok: true; data: T } | { ok: false; error: AppError };

export const DEFAULT_APPEARANCE_STATE: AppearanceState = Object.freeze({
  global: DEFAULT_TERMINAL_APPEARANCE,
  behavior: DEFAULT_TERMINAL_BEHAVIOR,
  customThemes: [],
  projectOverrides: {},
  sessionOverrides: {},
});

interface AppearanceStoreState {
  state: AppearanceState;
  /** True once a state was received from Main. */
  loaded: boolean;
  /** Error of the last load or mutation (terminals keep the last known / default look). */
  error: AppError | null;

  /** Loads the state and subscribes to `appearance:changed`. Returns the cleanup. */
  init: () => Unsubscribe;
  load: () => Promise<void>;
  setGlobal: (patch: TerminalAppearanceOverrides) => Promise<ActionResult<AppearanceState>>;
  setBehavior: (patch: Partial<TerminalBehavior>) => Promise<ActionResult<AppearanceState>>;
  setProject: (req: SetProjectAppearanceRequest) => Promise<ActionResult<AppearanceState>>;
  setSession: (req: SetSessionAppearanceRequest) => Promise<ActionResult<AppearanceState>>;
  saveTheme: (req: SaveCustomThemeRequest) => Promise<ActionResult<AppearanceState>>;
  deleteTheme: (req: DeleteCustomThemeRequest) => Promise<ActionResult<AppearanceState>>;
  exportTheme: (themeId: string) => Promise<ActionResult<ExportThemeResult>>;
  clearError: () => void;
}

const CTX = 'appearance' as const;

export const useAppearanceStore = create<AppearanceStoreState>()((set, get) => {
  /** Runs one API call; a successful AppearanceState replaces the mirror. */
  async function mutate(
    call: (api: TermHubApi) => Promise<IpcResult<AppearanceState>>,
  ): Promise<ActionResult<AppearanceState>> {
    const api = getTermHubApi();
    if (!api) {
      const error = preloadMissing(CTX);
      set({ error });
      return { ok: false, error };
    }
    try {
      const result = await call(api);
      if (!result.ok) {
        const error = toAppError(CTX, result);
        set({ error });
        return { ok: false, error };
      }
      set({ state: result.data, loaded: true, error: null });
      return { ok: true, data: result.data };
    } catch (cause) {
      const error = fromThrown(CTX, cause);
      set({ error });
      return { ok: false, error };
    }
  }

  return {
    state: DEFAULT_APPEARANCE_STATE,
    loaded: false,
    error: null,

    init: () => {
      const api = getTermHubApi();
      if (!api) {
        set({ error: preloadMissing(CTX) });
        return () => undefined;
      }
      const unsubscribe = api.appearance.onChanged((state) => set({ state, loaded: true, error: null }));
      void get().load();
      return unsubscribe;
    },

    load: async () => {
      await mutate((api) => api.appearance.getState());
    },

    setGlobal: (patch) => mutate((api) => api.appearance.setGlobal({ patch })),
    setBehavior: (patch) => mutate((api) => api.appearance.setBehavior({ patch })),
    setProject: (req) => mutate((api) => api.appearance.setProject(req)),
    setSession: (req) => mutate((api) => api.appearance.setSession(req)),
    saveTheme: (req) => mutate((api) => api.appearance.saveTheme(req)),
    deleteTheme: (req) => mutate((api) => api.appearance.deleteTheme(req)),

    exportTheme: async (themeId) => {
      const api = getTermHubApi();
      if (!api) return { ok: false, error: preloadMissing(CTX) };
      try {
        const result = await api.appearance.exportTheme({ themeId });
        if (!result.ok) return { ok: false, error: toAppError(CTX, result) };
        return { ok: true, data: result.data };
      } catch (cause) {
        return { ok: false, error: fromThrown(CTX, cause) };
      }
    },

    clearError: () => set({ error: null }),
  };
});
