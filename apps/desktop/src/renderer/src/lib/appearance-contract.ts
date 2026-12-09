/**
 * Runtime values of the Settings lot 2 appearance contract
 * (`packages/shared/src/appearance.ts`) for the renderer.
 *
 * The renderer may only import TYPES from the `@termhub/shared` root (its
 * IPC schemas would otherwise be bundled; see
 * tests/unit/renderer-imports.test.ts). Runtime values come from the
 * `@termhub/shared/appearance` subpath, through this single module: it pulls
 * in zod (needed to validate imported theme files with `TerminalThemeSchema`)
 * but none of the IPC contract.
 */
export {
  BUILTIN_TERMINAL_THEMES,
  DEFAULT_TERMINAL_APPEARANCE,
  DEFAULT_TERMINAL_BEHAVIOR,
  DEFAULT_TERMINAL_THEME_ID,
  FontFamilyNameSchema,
  HexColorSchema,
  MAX_CUSTOM_THEMES,
  MAX_THEME_FILE_BYTES,
  TERMINAL_APPEARANCE_KEYS,
  TERMINAL_FONT_SIZE_RANGE,
  TERMINAL_LETTER_SPACING_RANGE,
  TERMINAL_LINE_HEIGHT_RANGE,
  TERMINAL_SCROLLBACK_RANGE,
  TERMINAL_SCROLL_SENSITIVITY_RANGE,
  TERMINAL_THEME_ANSI_COUNT,
  TerminalThemeSchema,
  ThemeIdSchema,
  ThemeNameSchema,
  findTerminalTheme,
  isBuiltinThemeId,
  resolveTerminalAppearance,
  resolveTerminalTheme,
} from '@termhub/shared/appearance';
