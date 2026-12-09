import { FontFamilyNameSchema } from './appearance-contract';
import { BUNDLED_TERMINAL_FONT } from './terminal-appearance';

/**
 * Settings lot 2: which common developer monospace fonts are installed.
 *
 * Each font is drawn on a canvas with a generic fallback behind it and
 * compared with the fallback alone: a different width means the font
 * exists. `document.fonts.check()` is NOT used (it reports true for missing
 * local fonts) and the Local Font Access API is not used either (every
 * renderer permission stays denied). JetBrains Mono is bundled with the app
 * and always available.
 */

export const CURATED_MONOSPACE_FONTS: readonly string[] = [
  BUNDLED_TERMINAL_FONT,
  'SF Mono',
  'Menlo',
  'Monaco',
  'Courier New',
  'Andale Mono',
  'PT Mono',
  'Fira Code',
  'Fira Mono',
  'Hack',
  'Source Code Pro',
  'Cascadia Code',
  'Cascadia Mono',
  'IBM Plex Mono',
  'Inconsolata',
  'MesloLGS NF',
  'Meslo LG S',
  'Meslo LG M',
  'Roboto Mono',
  'Ubuntu Mono',
  'Victor Mono',
  'Iosevka',
  'Hasklig',
  'Anonymous Pro',
  'DejaVu Sans Mono',
  'Noto Sans Mono',
  'Space Mono',
  'Geist Mono',
  'Monaspace Neon',
  'Commit Mono',
  'Berkeley Mono',
  'Operator Mono',
];

const FALLBACKS = ['monospace', 'serif', 'sans-serif'] as const;
/** Mixed widths so that a font with different metrics almost always differs. */
const SAMPLE = 'mmmmmmmmmmlli1WW@#0Oo — ->=<= {}[]';
const SAMPLE_SIZE_PX = 72;

/** Width of SAMPLE drawn with a CSS font-family stack. */
export type MeasureText = (fontFamilyStack: string) => number;

/** True when `family` changes the width of the sample over at least one generic fallback. */
export function isFontInstalled(family: string, measure: MeasureText): boolean {
  if (family === BUNDLED_TERMINAL_FONT) return true;
  return FALLBACKS.some((fallback) => measure(`"${family}", ${fallback}`) !== measure(fallback));
}

export function canvasMeasurer(): MeasureText | null {
  if (typeof document === 'undefined') return null;
  const context = document.createElement('canvas').getContext('2d');
  if (!context) return null;
  return (stack) => {
    context.font = `${SAMPLE_SIZE_PX}px ${stack}`;
    return context.measureText(SAMPLE).width;
  };
}

export interface FontAvailability {
  family: string;
  available: boolean;
}

let cached: FontAvailability[] | null = null;

/** The curated list with availability (measured once per renderer). */
export function detectMonospaceFonts(): FontAvailability[] {
  if (cached) return cached;
  const measure = canvasMeasurer();
  const result = CURATED_MONOSPACE_FONTS.map((family) => ({
    family,
    // Without a canvas nothing can be confirmed except the bundled font.
    available: family === BUNDLED_TERMINAL_FONT || (measure !== null && isFontInstalled(family, measure)),
  }));
  if (measure) cached = result;
  return result;
}

/** Availability of any (validated) font name, e.g. a free entry. */
export function isFontAvailable(family: string): boolean {
  if (family === BUNDLED_TERMINAL_FONT) return true;
  const known = detectMonospaceFonts().find((f) => f.family === family);
  if (known) return known.available;
  const measure = canvasMeasurer();
  return measure !== null && isFontInstalled(family, measure);
}

/**
 * Free font entry: a validated family name, or an error message in the
 * language of `invalidMessage` (`useMessages().settings.terminalAppearance.fontNameInvalid`).
 */
export function validateFontName(
  input: string,
  invalidMessage: string,
): { ok: true; family: string } | { ok: false; message: string } {
  const parsed = FontFamilyNameSchema.safeParse(input);
  if (parsed.success) return { ok: true, family: parsed.data };
  return { ok: false, message: invalidMessage };
}
