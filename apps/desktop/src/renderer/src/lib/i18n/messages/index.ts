import type { Language } from '@termhub/shared/language';

import { en } from './en';
import { fr } from './fr';

/** Every interface string, by language. `fr` has exactly the shape of `en` (checked by TypeScript). */
export type Messages = typeof en;

export const MESSAGES: Readonly<Record<Language, Messages>> = Object.freeze({ en, fr });
