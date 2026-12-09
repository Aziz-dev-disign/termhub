import { z } from 'zod';

/**
 * Settings lot 6 — Language (TERMHUB_SETTINGS_PREFERENCES.md §3.1).
 *
 * - `system` (default) follows the macOS preferred languages
 *   (`app.getPreferredSystemLanguages()` in Main): the first one TermHub
 *   supports wins; English is the fallback.
 * - Changing the language applies at once (no restart): renderer, native
 *   menu and Main dialogs.
 * - TermHub's own interface only: terminal output, shell commands, CLI
 *   output, project / session names and other user content are never
 *   translated.
 */

export const SUPPORTED_LANGUAGES = ['en', 'fr'] as const;
export type Language = (typeof SUPPORTED_LANGUAGES)[number];

export const LanguagePreferenceSchema = z.enum(['system', ...SUPPORTED_LANGUAGES]);
export type LanguagePreference = z.infer<typeof LanguagePreferenceSchema>;

export const DEFAULT_LANGUAGE_PREFERENCE: LanguagePreference = 'system';
export const FALLBACK_LANGUAGE: Language = 'en';

/** Native names, shown untranslated in the picker. */
export const LANGUAGE_NATIVE_NAME: Readonly<Record<Language, string>> = Object.freeze({
  en: 'English',
  fr: 'Français',
});

export interface LanguageState {
  preference: LanguagePreference;
  /** Effective language after resolving 'system'. */
  resolved: Language;
}

export const SetLanguageRequestSchema = z.object({ preference: LanguagePreferenceSchema }).strict();
export type SetLanguageRequest = z.infer<typeof SetLanguageRequestSchema>;

/**
 * First supported language among BCP 47 tags in preference order
 * ('fr-FR', 'fr', 'en-BF' …), else the fallback. Pure (Main and tests).
 */
export function resolveSystemLanguage(preferred: readonly string[]): Language {
  for (const tag of preferred) {
    const base = tag.toLowerCase().split(/[-_]/)[0];
    const match = SUPPORTED_LANGUAGES.find((lang) => lang === base);
    if (match) return match;
  }
  return FALLBACK_LANGUAGE;
}

export function resolveLanguage(preference: LanguagePreference, systemPreferred: readonly string[]): Language {
  return preference === 'system' ? resolveSystemLanguage(systemPreferred) : preference;
}
