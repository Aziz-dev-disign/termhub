import { z } from 'zod';

/**
 * Settings lot 2 — terminal appearance and behavior contract
 * (TERMHUB_SETTINGS_PREFERENCES.md §4.2–§4.8 and §5; decisions in
 * docs/SETTINGS_PLAN.md).
 *
 * - Appearance (theme, typography, cursor) has three scopes resolved per
 *   property: Session > Project > Global.
 * - Behavior (scrollback, scrolling, copy on selection, Option as Meta) is
 *   global only.
 * - Built-in themes are immutable; custom themes are created by copy or
 *   import and never overwrite another theme silently.
 * - Nothing here can carry a command, a path, an environment variable or
 *   any executable content: only colors, numbers, enums and short names.
 */

// ---------------------------------------------------------------------------
// Themes
// ---------------------------------------------------------------------------

/** `#RRGGBB` or `#RRGGBBAA` (alpha only where a translucent color makes sense, e.g. selection). */
export const HexColorSchema = z.string().regex(/^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/, 'expected #RRGGBB or #RRGGBBAA');

/** Lower-case slug: a theme id is never a path or a free string. */
export const ThemeIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, 'expected a lower-case id (a-z, 0-9, -)');

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/;

export const ThemeNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .refine((name) => !CONTROL_CHARS.test(name), 'control characters are not allowed');

export const TERMINAL_THEME_ANSI_COUNT = 16;

export const TerminalThemeColorsSchema = z
  .object({
    background: HexColorSchema,
    foreground: HexColorSchema,
    cursor: HexColorSchema,
    cursorAccent: HexColorSchema,
    selectionBackground: HexColorSchema,
    /** 0–7 standard ANSI colors, 8–15 bright colors. */
    ansi: z.array(HexColorSchema).length(TERMINAL_THEME_ANSI_COUNT),
  })
  .strict();
export type TerminalThemeColors = z.infer<typeof TerminalThemeColorsSchema>;

/** Also the JSON import/export format (§4.8). Unknown keys are rejected. */
export const TerminalThemeSchema = z
  .object({
    id: ThemeIdSchema,
    name: ThemeNameSchema,
    type: z.enum(['dark', 'light']),
    version: z.literal(1),
    colors: TerminalThemeColorsSchema,
  })
  .strict();
export type TerminalTheme = z.infer<typeof TerminalThemeSchema>;

/** Largest accepted theme file (import). */
export const MAX_THEME_FILE_BYTES = 16 * 1024;
export const MAX_CUSTOM_THEMES = 100;

export const DEFAULT_TERMINAL_THEME_ID = 'termhub';

function theme(id: string, name: string, type: 'dark' | 'light', colors: TerminalThemeColors): TerminalTheme {
  return { id, name, type, version: 1, colors };
}

/** Immutable built-in themes. `termhub` is the original TermHub palette (the default). */
export const BUILTIN_TERMINAL_THEMES: readonly TerminalTheme[] = Object.freeze([
  theme('termhub', 'TermHub', 'dark', {
    background: '#171719',
    foreground: '#F4F4F5',
    cursor: '#9B80F5',
    cursorAccent: '#171719',
    selectionBackground: '#9B80F559',
    ansi: [
      '#252529', '#F06C6C', '#55C58A', '#E5B567', '#6CA0F0', '#9B80F5', '#5FC4D0', '#D4D4D8',
      '#85858F', '#FF8A8A', '#74D9A2', '#F0CA8A', '#8DB8F7', '#B7A2F8', '#86D7E0', '#F4F4F5',
    ],
  }),
  theme('dracula', 'Dracula', 'dark', {
    background: '#282A36',
    foreground: '#F8F8F2',
    cursor: '#F8F8F2',
    cursorAccent: '#282A36',
    selectionBackground: '#44475A',
    ansi: [
      '#21222C', '#FF5555', '#50FA7B', '#F1FA8C', '#BD93F9', '#FF79C6', '#8BE9FD', '#F8F8F2',
      '#6272A4', '#FF6E6E', '#69FF94', '#FFFFA5', '#D6ACFF', '#FF92DF', '#A4FFFF', '#FFFFFF',
    ],
  }),
  theme('one-dark', 'One Dark', 'dark', {
    background: '#282C34',
    foreground: '#ABB2BF',
    cursor: '#528BFF',
    cursorAccent: '#282C34',
    selectionBackground: '#3E4451',
    ansi: [
      '#21252B', '#E06C75', '#98C379', '#E5C07B', '#61AFEF', '#C678DD', '#56B6C2', '#ABB2BF',
      '#5C6370', '#E06C75', '#98C379', '#E5C07B', '#61AFEF', '#C678DD', '#56B6C2', '#FFFFFF',
    ],
  }),
  theme('solarized-dark', 'Solarized Dark', 'dark', {
    background: '#002B36',
    foreground: '#839496',
    cursor: '#93A1A1',
    cursorAccent: '#002B36',
    selectionBackground: '#073642',
    ansi: [
      '#073642', '#DC322F', '#859900', '#B58900', '#268BD2', '#D33682', '#2AA198', '#EEE8D5',
      '#002B36', '#CB4B16', '#586E75', '#657B83', '#839496', '#6C71C4', '#93A1A1', '#FDF6E3',
    ],
  }),
  theme('github-light', 'GitHub Light', 'light', {
    background: '#FFFFFF',
    foreground: '#24292F',
    cursor: '#0969DA',
    cursorAccent: '#FFFFFF',
    selectionBackground: '#B6D7FF',
    ansi: [
      '#24292F', '#CF222E', '#116329', '#4D2D00', '#0969DA', '#8250DF', '#1B7C83', '#6E7781',
      '#57606A', '#A40E26', '#1A7F37', '#633C01', '#218BFF', '#A475F9', '#3192AA', '#8C959F',
    ],
  }),
  theme('ubuntu', 'Ubuntu', 'dark', {
    background: '#300A24',
    foreground: '#EEEEEC',
    cursor: '#BBBBBB',
    cursorAccent: '#300A24',
    selectionBackground: '#5E2750',
    ansi: [
      '#2E3436', '#CC0000', '#4E9A06', '#C4A000', '#3465A4', '#75507B', '#06989A', '#D3D7CF',
      '#555753', '#EF2929', '#8AE234', '#FCE94F', '#729FCF', '#AD7FA8', '#34E2E2', '#EEEEEC',
    ],
  }),
  theme('nord', 'Nord', 'dark', {
    background: '#2E3440',
    foreground: '#D8DEE9',
    cursor: '#D8DEE9',
    cursorAccent: '#2E3440',
    selectionBackground: '#434C5E',
    ansi: [
      '#3B4252', '#BF616A', '#A3BE8C', '#EBCB8B', '#81A1C1', '#B48EAD', '#88C0D0', '#E5E9F0',
      '#4C566A', '#BF616A', '#A3BE8C', '#EBCB8B', '#81A1C1', '#B48EAD', '#8FBCBB', '#ECEFF4',
    ],
  }),
]);

export function isBuiltinThemeId(id: string): boolean {
  return BUILTIN_TERMINAL_THEMES.some((t) => t.id === id);
}

/** Built-in first, then custom. */
export function findTerminalTheme(id: string, customThemes: readonly TerminalTheme[]): TerminalTheme | undefined {
  return BUILTIN_TERMINAL_THEMES.find((t) => t.id === id) ?? customThemes.find((t) => t.id === id);
}

/** Never undefined: an unknown id falls back to the default theme (no broken reference reaches xterm). */
export function resolveTerminalTheme(id: string, customThemes: readonly TerminalTheme[]): TerminalTheme {
  return findTerminalTheme(id, customThemes) ?? (BUILTIN_TERMINAL_THEMES[0] as TerminalTheme);
}

// ---------------------------------------------------------------------------
// Appearance (scoped: Global / Project / Session)
// ---------------------------------------------------------------------------

/** A font family NAME (no quotes, commas or CSS): the renderer adds the fallback stack. */
export const FontFamilyNameSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9 ._+-]{0,63}$/, 'expected a font name (letters, digits, space . _ + -)');

export const TERMINAL_FONT_SIZE_RANGE = { min: 10, max: 24 } as const;
export const TERMINAL_LINE_HEIGHT_RANGE = { min: 1, max: 2 } as const;
export const TERMINAL_LETTER_SPACING_RANGE = { min: -2, max: 5 } as const;

export const TerminalAppearanceSchema = z
  .object({
    themeId: ThemeIdSchema,
    fontFamily: FontFamilyNameSchema,
    fontSize: z.number().int().min(TERMINAL_FONT_SIZE_RANGE.min).max(TERMINAL_FONT_SIZE_RANGE.max),
    fontWeight: z.enum(['normal', 'medium', 'bold']),
    lineHeight: z.number().min(TERMINAL_LINE_HEIGHT_RANGE.min).max(TERMINAL_LINE_HEIGHT_RANGE.max),
    /** Pixels between characters. */
    letterSpacing: z.number().int().min(TERMINAL_LETTER_SPACING_RANGE.min).max(TERMINAL_LETTER_SPACING_RANGE.max),
    cursorStyle: z.enum(['block', 'underline', 'bar']),
    cursorBlink: z.boolean(),
  })
  .strict();
export type TerminalAppearance = z.infer<typeof TerminalAppearanceSchema>;
export type TerminalAppearanceKey = keyof TerminalAppearance;

/** Project / session overrides: any subset; a missing key is inherited. `{}` inherits everything. */
export const TerminalAppearanceOverridesSchema = TerminalAppearanceSchema.partial().strict();
export type TerminalAppearanceOverrides = z.infer<typeof TerminalAppearanceOverridesSchema>;

/** The look TermHub had before lot 2 (unchanged for existing users). */
export const DEFAULT_TERMINAL_APPEARANCE: TerminalAppearance = Object.freeze({
  themeId: DEFAULT_TERMINAL_THEME_ID,
  fontFamily: 'JetBrains Mono',
  fontSize: 13,
  fontWeight: 'normal',
  lineHeight: 1.15,
  letterSpacing: 0,
  cursorStyle: 'block',
  cursorBlink: true,
});

export const TERMINAL_APPEARANCE_KEYS: readonly TerminalAppearanceKey[] = Object.freeze(
  Object.keys(DEFAULT_TERMINAL_APPEARANCE) as TerminalAppearanceKey[],
);

export type AppearanceScope = 'global' | 'project' | 'session';

/** Where each effective value comes from (for "Inherited from …" labels). */
export type ResolvedTerminalAppearance = {
  value: TerminalAppearance;
  source: Record<TerminalAppearanceKey, AppearanceScope>;
};

/** Per property: Session > Project > Global. */
export function resolveTerminalAppearance(
  global: TerminalAppearance,
  project?: TerminalAppearanceOverrides | null,
  session?: TerminalAppearanceOverrides | null,
): ResolvedTerminalAppearance {
  const value = { ...global } as Record<TerminalAppearanceKey, unknown>;
  const source = {} as Record<TerminalAppearanceKey, AppearanceScope>;
  for (const key of TERMINAL_APPEARANCE_KEYS) {
    if (session && session[key] !== undefined) {
      value[key] = session[key];
      source[key] = 'session';
    } else if (project && project[key] !== undefined) {
      value[key] = project[key];
      source[key] = 'project';
    } else {
      source[key] = 'global';
    }
  }
  return { value: value as TerminalAppearance, source };
}

// ---------------------------------------------------------------------------
// Behavior (global only)
// ---------------------------------------------------------------------------

export const TERMINAL_SCROLLBACK_RANGE = { min: 1_000, max: 100_000 } as const;
export const TERMINAL_SCROLL_SENSITIVITY_RANGE = { min: 0.5, max: 10 } as const;

export const TerminalBehaviorSchema = z
  .object({
    /** Lines kept by the terminal view (applies to terminals opened afterwards; tmux history is separate). */
    scrollback: z.number().int().min(TERMINAL_SCROLLBACK_RANGE.min).max(TERMINAL_SCROLLBACK_RANGE.max),
    /** Multiplier of lines scrolled per wheel / trackpad step. */
    scrollSensitivity: z.number().min(TERMINAL_SCROLL_SENSITIVITY_RANGE.min).max(TERMINAL_SCROLL_SENSITIVITY_RANGE.max),
    smoothScrolling: z.boolean(),
    copyOnSelection: z.boolean(),
    optionAsMeta: z.boolean(),
  })
  .strict();
export type TerminalBehavior = z.infer<typeof TerminalBehaviorSchema>;

export const DEFAULT_TERMINAL_BEHAVIOR: TerminalBehavior = Object.freeze({
  scrollback: 10_000,
  scrollSensitivity: 1,
  smoothScrolling: false,
  copyOnSelection: false,
  optionAsMeta: true,
});

// ---------------------------------------------------------------------------
// IPC payloads
// ---------------------------------------------------------------------------

export interface AppearanceState {
  global: TerminalAppearance;
  behavior: TerminalBehavior;
  customThemes: TerminalTheme[];
  /** Only projects / sessions with at least one override. */
  projectOverrides: Record<string, TerminalAppearanceOverrides>;
  sessionOverrides: Record<string, TerminalAppearanceOverrides>;
}

const UuidSchema = z.uuid();

/** Merged into the stored global appearance. */
export const SetGlobalAppearanceRequestSchema = z.object({ patch: TerminalAppearanceOverridesSchema }).strict();
export type SetGlobalAppearanceRequest = z.infer<typeof SetGlobalAppearanceRequestSchema>;

export const SetTerminalBehaviorRequestSchema = z.object({ patch: TerminalBehaviorSchema.partial().strict() }).strict();
export type SetTerminalBehaviorRequest = z.infer<typeof SetTerminalBehaviorRequestSchema>;

/** Replaces the project's overrides (`{}` = inherit everything). */
export const SetProjectAppearanceRequestSchema = z
  .object({ projectId: UuidSchema, overrides: TerminalAppearanceOverridesSchema })
  .strict();
export type SetProjectAppearanceRequest = z.infer<typeof SetProjectAppearanceRequestSchema>;

/** Replaces the session's overrides (`{}` = inherit everything). */
export const SetSessionAppearanceRequestSchema = z
  .object({ sessionId: UuidSchema, overrides: TerminalAppearanceOverridesSchema })
  .strict();
export type SetSessionAppearanceRequest = z.infer<typeof SetSessionAppearanceRequestSchema>;

/**
 * Creates a custom theme, or replaces an existing CUSTOM theme with the same
 * id only when `replace` is true (explicit edit). Built-in ids are refused.
 */
export const SaveCustomThemeRequestSchema = z.object({ theme: TerminalThemeSchema, replace: z.boolean() }).strict();
export type SaveCustomThemeRequest = z.infer<typeof SaveCustomThemeRequestSchema>;

/** Every reference (global, projects, sessions) to the deleted theme moves to `replacementThemeId`, atomically. */
export const DeleteCustomThemeRequestSchema = z
  .object({ themeId: ThemeIdSchema, replacementThemeId: ThemeIdSchema })
  .strict();
export type DeleteCustomThemeRequest = z.infer<typeof DeleteCustomThemeRequestSchema>;

/** Main looks the theme up itself and writes it through a native save dialog. */
export const ExportThemeRequestSchema = z.object({ themeId: ThemeIdSchema }).strict();
export type ExportThemeRequest = z.infer<typeof ExportThemeRequestSchema>;

export type ExportThemeResult = { saved: true; fileName: string } | { saved: false };
