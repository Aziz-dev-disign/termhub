import type { TerminalTheme } from '@termhub/shared';

import { BUILTIN_TERMINAL_THEMES, MAX_THEME_FILE_BYTES, TerminalThemeSchema } from './appearance-contract';
import { settings as enSettings } from './i18n/messages/en/settings';

/** `useMessages().settings.themeFile` (relative imports: unit-tested without the `@renderer` alias). */
export type ThemeFileTexts = (typeof enSettings)['themeFile'];

/**
 * Settings lot 2: pure helpers for custom themes (ids, copies, JSON import).
 * Imported files are only ever parsed as JSON and validated with the shared
 * Zod schema: nothing in them is executed, and a theme can only carry colors,
 * a name and a type.
 */

const MAX_ID_LENGTH = 64;

/** Lower-case slug usable as a theme id (`ThemeIdSchema`), never empty. */
export function slugifyThemeName(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_ID_LENGTH)
    .replace(/-+$/g, '');
  return slug === '' ? 'custom-theme' : slug;
}

/** `base`, or `base-2`, `base-3`… : the first id not in `taken`. */
export function uniqueThemeId(base: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  if (!used.has(base)) return base;
  for (let n = 2; ; n += 1) {
    const suffix = `-${n}`;
    const candidate = `${base.slice(0, MAX_ID_LENGTH - suffix.length).replace(/-+$/g, '')}${suffix}`;
    if (!used.has(candidate)) return candidate;
  }
}

/** Every id in use: built-ins and custom themes. */
export function takenThemeIds(customThemes: readonly TerminalTheme[]): string[] {
  return [...BUILTIN_TERMINAL_THEMES.map((t) => t.id), ...customThemes.map((t) => t.id)];
}

/** A new custom draft copied from `source` (any theme), with a unique id. */
export function duplicateTheme(source: TerminalTheme, customThemes: readonly TerminalTheme[]): TerminalTheme {
  const name = `${source.name} Copy`.slice(0, 64);
  return {
    ...source,
    id: uniqueThemeId(slugifyThemeName(name), takenThemeIds(customThemes)),
    name,
    colors: { ...source.colors, ansi: [...source.colors.ansi] },
  };
}

export type ThemeFileParse =
  | {
      ok: true;
      theme: TerminalTheme;
      /** The file's id is already used (built-in or custom): `theme.id` was replaced by a free one. */
      renamedFrom: string | null;
    }
  | { ok: false; errors: string[] };

/**
 * Validates an imported theme file. `byteLength` is the file size as
 * reported by the file input (checked before reading anything else). An id
 * collision is never an overwrite: the theme gets a new free id and the
 * caller shows it. Messages are in the language of `texts` (English by
 * default); the schema's own issue messages (zod) stay in English.
 */
export function parseThemeFile(
  text: string,
  byteLength: number,
  customThemes: readonly TerminalTheme[],
  texts: ThemeFileTexts = enSettings.themeFile,
): ThemeFileParse {
  if (byteLength > MAX_THEME_FILE_BYTES) {
    return {
      ok: false,
      errors: [texts.tooLarge(byteLength, MAX_THEME_FILE_BYTES)],
    };
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, errors: [texts.notJson] };
  }
  const parsed = TerminalThemeSchema.safeParse(data);
  if (!parsed.success) {
    const errors = parsed.error.issues.slice(0, 8).map((issue) => {
      const where = issue.path.length > 0 ? issue.path.join('.') : texts.file;
      return `${where}: ${issue.message}`;
    });
    if (parsed.error.issues.length > 8) errors.push(texts.more(parsed.error.issues.length - 8));
    return { ok: false, errors };
  }
  const theme = parsed.data;
  const taken = takenThemeIds(customThemes);
  if (!taken.includes(theme.id)) return { ok: true, theme, renamedFrom: null };
  return { ok: true, theme: { ...theme, id: uniqueThemeId(theme.id, taken) }, renamedFrom: theme.id };
}
