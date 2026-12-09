import {
  DEFAULT_LANGUAGE_PREFERENCE,
  FALLBACK_LANGUAGE,
  LanguagePreferenceSchema,
  resolveLanguage,
  resolveSystemLanguage,
  type Language,
  type LanguagePreference,
  type LanguageState,
  type SetLanguageRequest,
} from '@termhub/shared';
import { mainMessages, type MainMessages } from '../i18n';
import { describeError, type Logger } from '../logger';
import { requireDatabase, type DatabaseProvider } from './project-service';

/** `preferences` key of the interface language preference (global scope). */
export const LANGUAGE_PREFERENCE_KEY = 'ui.language';

export interface LanguageServiceDeps {
  database: DatabaseProvider;
  logger: Logger;
  /**
   * macOS preferred languages in order (BCP 47 tags): Electron's
   * `app.getPreferredSystemLanguages()`, or the TERMHUB_SYSTEM_LANGUAGES_FAKE
   * test hook. Read at every resolution.
   */
  systemLanguages: () => readonly string[];
  /** Sends the full new state to every window, after each successful set. */
  broadcast: (state: LanguageState) => void;
}

type ChangeListener = (state: LanguageState) => void;

/**
 * Settings lot 6 — interface language (System / English / Français).
 *
 * - Stored in `preferences` under `ui.language` (a bare preference string).
 *   An invalid stored value falls back to the default ('system') and is
 *   logged WITHOUT its content. No database: reads give the default, `set`
 *   fails with DATABASE_UNAVAILABLE.
 * - 'system' is resolved against the macOS preferred languages at call time.
 *   macOS emits no event when they change: a change made while TermHub runs
 *   is picked up at the next read (next `getState`, menu rebuild, dialog).
 * - `set` notifies Main listeners (native menu rebuild) then broadcasts
 *   `language:changed`. TermHub's own texts only: never terminal output,
 *   names, paths or other user content.
 */
export class LanguageService {
  private readonly listeners = new Set<ChangeListener>();

  constructor(private readonly deps: LanguageServiceDeps) {}

  getState(): LanguageState {
    const preference = this.getPreference();
    return { preference, resolved: this.resolve(preference) };
  }

  /** Effective language of TermHub's own texts right now. */
  getLanguage(): Language {
    return this.getState().resolved;
  }

  /** Main-side texts (menu, native dialogs) in the current language. */
  messages(): MainMessages {
    return mainMessages(this.getLanguage());
  }

  /** Stored preference; the default when the database is unavailable, unreadable or the value invalid. */
  getPreference(): LanguagePreference {
    const db = this.deps.database.database;
    if (!db) return DEFAULT_LANGUAGE_PREFERENCE;
    let stored: unknown;
    try {
      stored = db.preferences.get(LANGUAGE_PREFERENCE_KEY)?.value;
    } catch (err) {
      this.deps.logger.warn('language preference could not be read; using the default', { error: describeError(err) });
      return DEFAULT_LANGUAGE_PREFERENCE;
    }
    if (stored === undefined) return DEFAULT_LANGUAGE_PREFERENCE;
    const parsed = LanguagePreferenceSchema.safeParse(stored);
    if (parsed.success) return parsed.data;
    this.deps.logger.warn('stored preference is invalid; using the default', { key: LANGUAGE_PREFERENCE_KEY });
    return DEFAULT_LANGUAGE_PREFERENCE;
  }

  set(req: SetLanguageRequest): LanguageState {
    const db = requireDatabase(this.deps.database);
    db.preferences.set(LANGUAGE_PREFERENCE_KEY, req.preference);
    const state = this.getState();
    // The change is applied: a failed listener / notification must not report a failure.
    for (const listener of [...this.listeners]) {
      try {
        listener(state);
      } catch (err) {
        this.deps.logger.warn('language change listener failed', { error: describeError(err) });
      }
    }
    try {
      this.deps.broadcast(state);
    } catch (err) {
      this.deps.logger.warn('language broadcast failed', { error: err instanceof Error ? err.name : typeof err });
    }
    return state;
  }

  /** Main-side subscription (e.g. native menu rebuild), called on each successful `set`. */
  onChanged(listener: ChangeListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private resolve(preference: LanguagePreference): Language {
    if (preference !== 'system') return preference;
    return resolveLanguage(preference, readSystemLanguages(this.deps.systemLanguages, this.deps.logger));
  }
}

/** System languages, or none (-> English) when they cannot be read. Never throws. */
function readSystemLanguages(read: () => readonly string[], logger: Logger): readonly string[] {
  try {
    const languages = read();
    return Array.isArray(languages) ? languages.filter((tag): tag is string => typeof tag === 'string') : [];
  } catch (err) {
    logger.warn('system languages could not be read; using English', { error: describeError(err) });
    return [];
  }
}

/**
 * Language of a message shown before the language service exists or when it
 * cannot be used (startup failure, configuration error): the system's, else
 * English. Never throws.
 */
export function systemLanguageOrFallback(read: () => readonly string[]): Language {
  try {
    return resolveSystemLanguage(read());
  } catch {
    return FALLBACK_LANGUAGE;
  }
}
