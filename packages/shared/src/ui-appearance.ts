import { z } from 'zod';

/**
 * Settings lot 4 — Application appearance (TERMHUB_SETTINGS_PREFERENCES.md
 * §4.1). Only the TermHub interface: terminal colors and fonts are the
 * separate terminal appearance (lot 2) and are never changed from here.
 *
 * - `theme`: 'dark' (the TermHub identity, default), 'light', or 'system'
 *   (follows macOS).
 * - `accentColor`: `#RRGGBB`; presets are listed in ACCENT_PRESETS, any
 *   other value is a custom color. The renderer derives hover / foreground
 *   shades and keeps text readable.
 * - `uiFontSize`: type scale of the interface (not the terminals).
 * - `motion`: 'system' follows macOS "Reduce motion"; 'reduced' turns
 *   interface animations and transitions off; 'full' keeps them.
 *
 * UI density and sidebar appearance from §4.1 are not part of this lot
 * (TermHub stays compact; the sidebar has no collapsed mode yet).
 */

export const AccentColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'expected #RRGGBB');

export const UiAppearanceSchema = z
  .object({
    theme: z.enum(['dark', 'light', 'system']),
    accentColor: AccentColorSchema,
    uiFontSize: z.enum(['small', 'default', 'large', 'larger']),
    motion: z.enum(['system', 'full', 'reduced']),
  })
  .strict();
export type UiAppearance = z.infer<typeof UiAppearanceSchema>;

export const ACCENT_PRESETS: readonly { id: string; name: string; color: string }[] = Object.freeze([
  { id: 'violet', name: 'Violet', color: '#9B80F5' },
  { id: 'blue', name: 'Blue', color: '#6CA0F0' },
  { id: 'teal', name: 'Teal', color: '#4FC1C0' },
  { id: 'green', name: 'Green', color: '#55C58A' },
  { id: 'amber', name: 'Amber', color: '#E5B567' },
  { id: 'orange', name: 'Orange', color: '#F0915A' },
  { id: 'pink', name: 'Pink', color: '#F078B4' },
]);

/** The current TermHub look (unchanged for existing users). */
export const DEFAULT_UI_APPEARANCE: UiAppearance = Object.freeze({
  theme: 'dark',
  accentColor: '#9B80F5',
  uiFontSize: 'default',
  motion: 'system',
});

/** Pixel offset applied to the whole interface type scale. */
export const UI_FONT_SIZE_OFFSET: Readonly<Record<UiAppearance['uiFontSize'], number>> = Object.freeze({
  small: -1,
  default: 0,
  large: 1,
  larger: 2,
});

export const SetUiAppearanceRequestSchema = z.object({ patch: UiAppearanceSchema.partial().strict() }).strict();
export type SetUiAppearanceRequest = z.infer<typeof SetUiAppearanceRequestSchema>;

export interface UiAppearanceState {
  appearance: UiAppearance;
  /** Effective theme after resolving 'system' (from macOS, via Electron nativeTheme). */
  resolvedTheme: 'dark' | 'light';
}
