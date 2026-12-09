import { FALLBACK_LANGUAGE, type Language } from '@termhub/shared/language';
import { en, type MainMessages } from './en';
import { fr } from './fr';

export type { MainMessages } from './en';

/** Settings lot 6 — texts built in Main (menu, native dialogs), per language. */
export const MAIN_MESSAGES: Readonly<Record<Language, MainMessages>> = Object.freeze({ en, fr });

export function mainMessages(language: Language): MainMessages {
  return MAIN_MESSAGES[language] ?? MAIN_MESSAGES[FALLBACK_LANGUAGE];
}
