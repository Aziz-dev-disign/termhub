import { create } from 'zustand';
import type {
  GeneralPreferences,
  GeneralState,
  IpcResult,
  LoginItemStatus,
  TermHubApi,
  Unsubscribe,
} from '@termhub/shared';
import { DEFAULT_GENERAL_PREFERENCES } from '@termhub/shared/general';

import { fromThrown, preloadMissing, toAppError, type AppError } from '@renderer/lib/app-error';
import { getTermHubApi } from '@renderer/lib/termhub-api';

/**
 * Settings lot 3 (General). Main is the source of truth: preferences live in
 * SQLite and the launch-at-login state is read from macOS on every
 * `getState`. This store mirrors the last state Main sent (getState, every
 * mutation result, `general:changed` from any window).
 *
 * Until the state is loaded — or when it cannot be — `preferences` holds the
 * defaults (restore the workspace, confirm quitting and session deletion),
 * which is TermHub's behavior before this setting existed; `error` says why.
 *
 * The workspace restore and the project selection restore wait for the
 * first load (`ensureLoaded`) so they never decide on a guessed value.
 */

export type ActionResult<T> = { ok: true; data: T } | { ok: false; error: AppError };

interface GeneralStoreState {
  preferences: GeneralPreferences;
  /** null until Main answered once. */
  loginItem: LoginItemStatus | null;
  /** True once a state was received from Main. */
  loaded: boolean;
  /** Error of the last load (defaults are in use while `loaded` is false). */
  error: AppError | null;

  /** Subscribes to `general:changed` and starts the first load. Returns the cleanup. */
  init: () => Unsubscribe;
  /** Resolves once the first load finished (successfully or not). Starts it if needed. */
  ensureLoaded: () => Promise<GeneralPreferences>;
  /** Reads the state again (the login item may have changed in System Settings). */
  load: () => Promise<ActionResult<GeneralState>>;
  setPreferences: (patch: Partial<GeneralPreferences>) => Promise<ActionResult<GeneralState>>;
  setLaunchAtLogin: (enabled: boolean) => Promise<ActionResult<GeneralState>>;
  openLoginItemsSettings: () => Promise<ActionResult<{ opened: true }>>;
}

const CTX = 'general' as const;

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

let firstLoad: Promise<GeneralPreferences> | null = null;

export const useGeneralStore = create<GeneralStoreState>()((set, get) => {
  function apply(state: GeneralState): void {
    set({ preferences: state.preferences, loginItem: state.loginItem, loaded: true, error: null });
  }

  /** Mutations: a failure is returned to the caller (shown inline), the mirror is unchanged. */
  async function mutate(run: (api: TermHubApi) => Promise<IpcResult<GeneralState>>): Promise<ActionResult<GeneralState>> {
    const result = await invoke(run);
    if (result.ok) apply(result.data);
    return result;
  }

  return {
    preferences: DEFAULT_GENERAL_PREFERENCES,
    loginItem: null,
    loaded: false,
    error: null,

    init: () => {
      const api = getTermHubApi();
      if (!api) {
        set({ error: preloadMissing(CTX) });
        return () => undefined;
      }
      const unsubscribe = api.general.onChanged((state) => apply(state));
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
      const result = await invoke((api) => api.general.getState());
      if (result.ok) apply(result.data);
      else set({ error: result.error });
      return result;
    },

    setPreferences: (patch) => mutate((api) => api.general.setPreferences({ patch })),
    setLaunchAtLogin: (enabled) => mutate((api) => api.general.setLaunchAtLogin({ enabled })),
    openLoginItemsSettings: () => invoke((api) => api.general.openLoginItemsSettings()),
  };
});

/** Tests only: forget the memoized first load. */
export function resetGeneralStoreForTests(): void {
  firstLoad = null;
  useGeneralStore.setState({
    preferences: DEFAULT_GENERAL_PREFERENCES,
    loginItem: null,
    loaded: false,
    error: null,
  });
}
