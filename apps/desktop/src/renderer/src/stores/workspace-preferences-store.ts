import { create } from 'zustand';
import type { IpcResult, TermHubApi, Unsubscribe } from '@termhub/shared';
import {
  DEFAULT_WORKSPACE_PREFERENCES,
  type SetWorkspacePreferencesRequest,
  type WorkspacePreferences,
} from '@termhub/shared/workspace-preferences';

import { fromThrown, preloadMissing, toAppError, type AppError } from '@renderer/lib/app-error';
import { getTermHubApi } from '@renderer/lib/termhub-api';

/**
 * Settings lot 5 (Workspace & Sessions, Agents & CLI). Main is the source of
 * truth (SQLite); this store mirrors the last preferences Main sent (get,
 * every `set` result, `workspace-preferences:changed` from any window).
 *
 * Until they are loaded — or when they cannot be — `preferences` holds the
 * defaults, which are TermHub's behavior before these settings existed;
 * `error` says why.
 */

export type ActionResult<T> = { ok: true; data: T } | { ok: false; error: AppError };

export type WorkspacePreferencesPatch = SetWorkspacePreferencesRequest['patch'];

interface WorkspacePreferencesStoreState {
  preferences: WorkspacePreferences;
  /** True once preferences were received from Main. */
  loaded: boolean;
  /** Error of the last load (defaults are in use while `loaded` is false). */
  error: AppError | null;

  /** Subscribes to `workspace-preferences:changed` and starts the first load. Returns the cleanup. */
  init: () => Unsubscribe;
  /** Resolves once the first load finished (successfully or not). Starts it if needed. */
  ensureLoaded: () => Promise<WorkspacePreferences>;
  load: () => Promise<ActionResult<WorkspacePreferences>>;
  /** Saves a partial patch (`enabledAgents` merged per agent by Main). A failure leaves the mirror unchanged. */
  setPreferences: (patch: WorkspacePreferencesPatch) => Promise<ActionResult<WorkspacePreferences>>;
}

const CTX = 'workspace-preferences' as const;

async function invoke<T>(run: (api: TermHubApi) => Promise<IpcResult<T>>): Promise<ActionResult<T>> {
  const api = getTermHubApi();
  if (!api) return { ok: false, error: preloadMissing(CTX) };
  try {
    const result = await run(api);
    return result.ok ? { ok: true, data: result.data } : { ok: false, error: toAppError(CTX, result) };
  } catch (cause) {
    return { ok: false, error: fromThrown(CTX, cause) };
  }
}

let firstLoad: Promise<WorkspacePreferences> | null = null;

export const useWorkspacePreferencesStore = create<WorkspacePreferencesStoreState>()((set, get) => {
  function apply(preferences: WorkspacePreferences): void {
    set({ preferences, loaded: true, error: null });
  }

  return {
    preferences: DEFAULT_WORKSPACE_PREFERENCES,
    loaded: false,
    error: null,

    init: () => {
      const api = getTermHubApi();
      if (!api) {
        set({ error: preloadMissing(CTX) });
        return () => undefined;
      }
      const unsubscribe = api.workspacePreferences.onChanged((prefs) => apply(prefs));
      void get().ensureLoaded();
      return unsubscribe;
    },

    ensureLoaded: () => {
      firstLoad ??= get()
        .load()
        .then(() => get().preferences);
      return firstLoad;
    },

    load: async () => {
      const result = await invoke((api) => api.workspacePreferences.get());
      if (result.ok) apply(result.data);
      else set({ error: result.error });
      return result;
    },

    setPreferences: async (patch) => {
      const result = await invoke((api) => api.workspacePreferences.set({ patch }));
      if (result.ok) apply(result.data);
      return result;
    },
  };
});

/** Tests only: forget the memoized first load. */
export function resetWorkspacePreferencesStoreForTests(): void {
  firstLoad = null;
  useWorkspacePreferencesStore.setState({ preferences: DEFAULT_WORKSPACE_PREFERENCES, loaded: false, error: null });
}
