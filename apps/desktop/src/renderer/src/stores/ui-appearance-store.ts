import { create } from 'zustand';
import type { IpcResult, TermHubApi, UiAppearance, UiAppearanceState, Unsubscribe } from '@termhub/shared';

import { fromThrown, preloadMissing, toAppError, type AppError } from '@renderer/lib/app-error';
import { getTermHubApi } from '@renderer/lib/termhub-api';
import {
  applyDocumentAppearance,
  documentAppearance,
  initialAppearance,
  resolveTheme,
  writeCachedAppearance,
  type ResolvedTheme,
  type StorageLike,
} from '@renderer/lib/ui-appearance';

/**
 * Settings lot 4: appearance of the TermHub interface (theme, accent,
 * interface text size, animations). Main is the source of truth (SQLite
 * preferences; macOS light/dark through nativeTheme). This store mirrors
 * the last state Main sent and applies it to `<html>` at once.
 *
 * No flash at startup: `bootstrapUiAppearance()` runs in main.tsx before
 * React renders and applies the last appearance cached in localStorage
 * ('system' is resolved with prefers-color-scheme until Main answers).
 * `init()` then reconciles with Main and follows `ui-appearance:changed`.
 *
 * Only the interface changes: terminals keep their own theme (lot 2), and
 * nothing here reaches tmux, a process or a terminal.
 */

export type ActionResult<T> = { ok: true; data: T } | { ok: false; error: AppError };

interface UiAppearanceStoreState {
  appearance: UiAppearance;
  resolvedTheme: ResolvedTheme;
  /** True once a state was received from Main. */
  loaded: boolean;
  /** Error of the last load (the cached or default appearance stays applied). */
  error: AppError | null;

  /** Subscribes to `ui-appearance:changed` and loads the state. Returns the cleanup. */
  init: () => Unsubscribe;
  load: () => Promise<ActionResult<UiAppearanceState>>;
  /** Saves a change (applied as soon as Main confirms; every window follows). */
  set: (patch: Partial<UiAppearance>) => Promise<ActionResult<UiAppearanceState>>;
  /** Shows an unsaved value (e.g. while dragging the color picker); `set` or the next state replaces it. */
  preview: (patch: Partial<UiAppearance>) => void;
}

const CTX = 'ui-appearance' as const;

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

function storage(): StorageLike | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

function mediaMatches(query: string): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
}

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';
const DARK_SCHEME_QUERY = '(prefers-color-scheme: dark)';

/** Writes the appearance on `<html>` (attributes + accent / type-scale variables). */
function applyToDocument(appearance: UiAppearance, resolvedTheme: ResolvedTheme): void {
  if (typeof document === 'undefined') return;
  applyDocumentAppearance(
    document.documentElement,
    documentAppearance(appearance, resolvedTheme, mediaMatches(REDUCED_MOTION_QUERY)),
  );
}

/**
 * Startup, synchronously before the first render: the cached appearance (or
 * the defaults = the historical dark look). Returns what was applied.
 */
export function bootstrapUiAppearance(): { appearance: UiAppearance; resolvedTheme: ResolvedTheme } {
  const appearance = initialAppearance(storage());
  const resolvedTheme = resolveTheme(appearance.theme, mediaMatches(DARK_SCHEME_QUERY));
  applyToDocument(appearance, resolvedTheme);
  useUiAppearanceStore.setState({ appearance, resolvedTheme });
  return { appearance, resolvedTheme };
}

export const useUiAppearanceStore = create<UiAppearanceStoreState>()((set, get) => {
  function apply(state: UiAppearanceState): void {
    set({ appearance: state.appearance, resolvedTheme: state.resolvedTheme, loaded: true, error: null });
    applyToDocument(state.appearance, state.resolvedTheme);
    writeCachedAppearance(storage(), state.appearance);
  }

  return {
    appearance: initialAppearance(null),
    resolvedTheme: 'dark',
    loaded: false,
    error: null,

    init: () => {
      // 'system' animations follow macOS Reduce motion live.
      let stopMotion: () => void = () => undefined;
      if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
        const query = window.matchMedia(REDUCED_MOTION_QUERY);
        const onMotion = (): void => applyToDocument(get().appearance, get().resolvedTheme);
        query.addEventListener('change', onMotion);
        stopMotion = () => query.removeEventListener('change', onMotion);
      }
      const api = getTermHubApi();
      if (!api) {
        set({ error: preloadMissing(CTX) });
        return stopMotion;
      }
      const unsubscribe = api.uiAppearance.onChanged((state) => apply(state));
      void get().load();
      return () => {
        unsubscribe();
        stopMotion();
      };
    },

    load: async () => {
      const result = await invoke((api) => api.uiAppearance.getState());
      if (result.ok) apply(result.data);
      else set({ error: result.error });
      return result;
    },

    set: async (patch) => {
      const result = await invoke((api) => api.uiAppearance.set({ patch }));
      if (result.ok) apply(result.data);
      else applyToDocument(get().appearance, get().resolvedTheme); // drop an unsaved preview
      return result;
    },

    preview: (patch) => {
      const appearance = { ...get().appearance, ...patch };
      applyToDocument(appearance, get().resolvedTheme);
    },
  };
});
