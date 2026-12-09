import { create } from 'zustand';
import type { IpcResult, Language, LanguagePreference, LanguageState, TermHubApi, Unsubscribe } from '@termhub/shared';
import {
  DEFAULT_LANGUAGE_PREFERENCE,
  LanguagePreferenceSchema,
  resolveLanguage,
} from '@termhub/shared/language';

import { fromThrown, preloadMissing, toAppError, type AppError } from '@renderer/lib/app-error';
import { MESSAGES, type Messages } from '@renderer/lib/i18n/messages';
import { getTermHubApi } from '@renderer/lib/termhub-api';

/**
 * Settings lot 6 — interface language. Main is the source of truth (stored
 * preference + macOS preferred languages). Before React renders,
 * `bootstrapLanguage()` applies the last language cached in localStorage
 * ('system' resolved with navigator.languages until Main answers), so the
 * first frame is already in the right language. Changes apply at once.
 */

export type ActionResult<T> = { ok: true; data: T } | { ok: false; error: AppError };

interface LanguageStoreState {
  preference: LanguagePreference;
  resolved: Language;
  loaded: boolean;
  error: AppError | null;
  /** Subscribes to `language:changed` and loads the state. Returns the cleanup. */
  init: () => Unsubscribe;
  load: () => Promise<ActionResult<LanguageState>>;
  setPreference: (preference: LanguagePreference) => Promise<ActionResult<LanguageState>>;
}

const CTX = 'language' as const;
const CACHE_KEY = 'termhub.language.v1';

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

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

function browserLanguages(): readonly string[] {
  return typeof navigator !== 'undefined' ? navigator.languages : [];
}

function applyToDocument(lang: Language): void {
  if (typeof document !== 'undefined') document.documentElement.lang = lang;
}

function cache(state: LanguageState): void {
  try {
    storage()?.setItem(CACHE_KEY, JSON.stringify(state));
  } catch {
    // Cache only: Main stays the source of truth.
  }
}

function cachedState(): LanguageState | null {
  try {
    const raw = storage()?.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { preference?: unknown; resolved?: unknown };
    const preference = LanguagePreferenceSchema.safeParse(parsed.preference);
    const resolved = LanguagePreferenceSchema.exclude(['system']).safeParse(parsed.resolved);
    return preference.success && resolved.success ? { preference: preference.data, resolved: resolved.data } : null;
  } catch {
    return null;
  }
}

/** Before React renders: last known language (else the system's), on `<html lang>` too. */
export function bootstrapLanguage(): LanguageState {
  const state = cachedState() ?? {
    preference: DEFAULT_LANGUAGE_PREFERENCE,
    resolved: resolveLanguage(DEFAULT_LANGUAGE_PREFERENCE, browserLanguages()),
  };
  applyToDocument(state.resolved);
  useLanguageStore.setState({ preference: state.preference, resolved: state.resolved });
  return state;
}

export const useLanguageStore = create<LanguageStoreState>()((set, get) => {
  function apply(state: LanguageState): void {
    set({ preference: state.preference, resolved: state.resolved, loaded: true, error: null });
    applyToDocument(state.resolved);
    cache(state);
  }

  return {
    preference: DEFAULT_LANGUAGE_PREFERENCE,
    resolved: resolveLanguage(DEFAULT_LANGUAGE_PREFERENCE, browserLanguages()),
    loaded: false,
    error: null,

    init: () => {
      const api = getTermHubApi();
      if (!api) {
        set({ error: preloadMissing(CTX) });
        return () => undefined;
      }
      const unsubscribe = api.language.onChanged((state) => apply(state));
      void get().load();
      return unsubscribe;
    },

    load: async () => {
      const result = await invoke((api) => api.language.getState());
      if (result.ok) apply(result.data);
      else set({ error: result.error });
      return result;
    },

    setPreference: async (preference) => {
      const result = await invoke((api) => api.language.set({ preference }));
      if (result.ok) apply(result.data);
      return result;
    },
  };
});

/** React: messages of the current language (re-renders when it changes). */
export function useMessages(): Messages {
  return MESSAGES[useLanguageStore((s) => s.resolved)];
}

/** React: the current interface language (for Intl formatting). */
export function useLanguage(): Language {
  return useLanguageStore((s) => s.resolved);
}

/**
 * Outside React (stores, event handlers): messages of the current language
 * at call time. A string built here does not change if the language changes
 * later; prefer building texts at render time.
 */
export function getMessages(): Messages {
  return MESSAGES[useLanguageStore.getState().resolved];
}

export function getLanguage(): Language {
  return useLanguageStore.getState().resolved;
}
