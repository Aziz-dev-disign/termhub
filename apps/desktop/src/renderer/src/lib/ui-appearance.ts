import type { UiAppearance, UiAppearanceState } from '@termhub/shared';
import { DEFAULT_UI_APPEARANCE, UI_FONT_SIZE_OFFSET, UiAppearanceSchema } from '@termhub/shared/ui-appearance';

/**
 * Settings lot 4 — application appearance, pure part (no DOM access except
 * through the narrow `AppearanceTarget` below, so everything is unit-tested).
 *
 * The interface palette lives in styles/globals.css: dark tokens on `:root`
 * (the TermHub identity, unchanged), light tokens on `:root[data-theme="light"]`.
 * This module only decides the attributes and the few variables that depend
 * on the user's choices: the accent shades, the type-scale offset.
 * Terminal colors are never derived from here (lot 2 terminal appearance).
 */

export type ResolvedTheme = UiAppearanceState['resolvedTheme'];
export type ResolvedMotion = 'full' | 'reduced';

/** `--th-bg` of each theme (kept in sync with globals.css and Main's window background). */
export const THEME_BACKGROUND: Readonly<Record<ResolvedTheme, string>> = Object.freeze({
  dark: '#171719',
  light: '#F7F7F8',
});

/** Text drawn on an accent background: the darkest / lightest of the palette. */
export const ACCENT_FOREGROUND_DARK = '#121214';
export const ACCENT_FOREGROUND_LIGHT = '#FFFFFF';

/**
 * Minimum contrast of the accent against the theme background: the accent is
 * used for text (links, active labels), icons and focus rings, so it must
 * read as body text (WCAG AA).
 */
export const MIN_ACCENT_CONTRAST = 4.5;

/** Hover shade: mixed toward white on dark, toward black on light. */
const HOVER_MIX: Readonly<Record<ResolvedTheme, number>> = Object.freeze({ dark: 0.16, light: 0.14 });

// ---------------------------------------------------------------------------
// Color math (sRGB, WCAG 2.x relative luminance)
// ---------------------------------------------------------------------------

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

const HEX_RE = /^#([0-9a-fA-F]{6})$/;

export function parseHex(hex: string): Rgb | null {
  const match = HEX_RE.exec(hex);
  if (!match?.[1]) return null;
  const n = Number.parseInt(match[1], 16);
  return { r: (n >> 16) & 0xff, g: (n >> 8) & 0xff, b: n & 0xff };
}

function clampByte(value: number): number {
  return Math.min(255, Math.max(0, Math.round(value)));
}

export function toHex({ r, g, b }: Rgb): string {
  return `#${[r, g, b].map((c) => clampByte(c).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

function channel(c: number): number {
  const v = c / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(rgb: Rgb): number {
  return 0.2126 * channel(rgb.r) + 0.7152 * channel(rgb.g) + 0.0722 * channel(rgb.b);
}

/** WCAG contrast ratio (1–21) of two `#RRGGBB` colors. */
export function contrastRatio(a: string, b: string): number {
  const ca = parseHex(a);
  const cb = parseHex(b);
  if (!ca || !cb) return 1;
  const la = relativeLuminance(ca);
  const lb = relativeLuminance(cb);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Linear sRGB mix: `t` = 0 gives `a`, 1 gives `b`. */
export function mixHex(a: string, b: string, t: number): string {
  const ca = parseHex(a);
  const cb = parseHex(b);
  if (!ca || !cb) return a;
  return toHex({
    r: ca.r + (cb.r - ca.r) * t,
    g: ca.g + (cb.g - ca.g) * t,
    b: ca.b + (cb.b - ca.b) * t,
  });
}

function rgbToHsl({ r, g, b }: Rgb): { h: number; s: number; l: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return { h: h / 6, s, l };
}

function hslToRgb({ h, s, l }: { h: number; s: number; l: number }): Rgb {
  if (s === 0) return { r: l * 255, g: l * 255, b: l * 255 };
  const hue = (p: number, q: number, t: number): number => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return { r: hue(p, q, h + 1 / 3) * 255, g: hue(p, q, h) * 255, b: hue(p, q, h - 1 / 3) * 255 };
}

// ---------------------------------------------------------------------------
// Accent derivations
// ---------------------------------------------------------------------------

/**
 * The accent as used on `theme`: the chosen color when it already reads on
 * the theme background (always the case for the presets on dark, so the
 * default look is unchanged), otherwise the same hue made darker (light
 * theme) or lighter (dark theme) until it reaches MIN_ACCENT_CONTRAST.
 */
export function legibleAccent(color: string, theme: ResolvedTheme): string {
  const rgb = parseHex(color);
  if (!rgb) return color;
  const canonical = toHex(rgb);
  const background = THEME_BACKGROUND[theme];
  if (contrastRatio(canonical, background) >= MIN_ACCENT_CONTRAST) return canonical;
  const hsl = rgbToHsl(rgb);
  const step = theme === 'light' ? -0.01 : 0.01;
  for (let l = hsl.l + step; l >= 0 && l <= 1; l += step) {
    const candidate = toHex(hslToRgb({ ...hsl, l }));
    if (contrastRatio(candidate, background) >= MIN_ACCENT_CONTRAST) return candidate;
  }
  return theme === 'light' ? ACCENT_FOREGROUND_DARK : ACCENT_FOREGROUND_LIGHT;
}

/** Text / icon color on an accent background: whichever of dark or white contrasts more. */
export function accentForeground(accent: string): string {
  return contrastRatio(accent, ACCENT_FOREGROUND_DARK) >= contrastRatio(accent, ACCENT_FOREGROUND_LIGHT)
    ? ACCENT_FOREGROUND_DARK
    : ACCENT_FOREGROUND_LIGHT;
}

export function accentHover(accent: string, theme: ResolvedTheme): string {
  return mixHex(accent, theme === 'dark' ? '#FFFFFF' : '#000000', HOVER_MIX[theme]);
}

export interface AccentTokens {
  accent: string;
  hover: string;
  foreground: string;
}

/** For the default violet on dark: #9B80F5 / #AB94F7 / #121214, the historical tokens. */
export function deriveAccentTokens(color: string, theme: ResolvedTheme): AccentTokens {
  const accent = legibleAccent(color, theme);
  return { accent, hover: accentHover(accent, theme), foreground: accentForeground(accent) };
}

// ---------------------------------------------------------------------------
// Theme, motion, type scale
// ---------------------------------------------------------------------------

export function resolveTheme(theme: UiAppearance['theme'], systemPrefersDark: boolean): ResolvedTheme {
  if (theme === 'system') return systemPrefersDark ? 'dark' : 'light';
  return theme;
}

export function resolveMotion(motion: UiAppearance['motion'], systemPrefersReduced: boolean): ResolvedMotion {
  if (motion === 'system') return systemPrefersReduced ? 'reduced' : 'full';
  return motion;
}

export function fontSizeOffsetPx(size: UiAppearance['uiFontSize']): number {
  return UI_FONT_SIZE_OFFSET[size];
}

/** Attributes and CSS variables written on `<html>` for an appearance. */
export interface DocumentAppearance {
  attributes: {
    'data-theme': ResolvedTheme;
    'data-theme-setting': UiAppearance['theme'];
    'data-motion': ResolvedMotion;
    'data-ui-font-size': UiAppearance['uiFontSize'];
  };
  properties: {
    '--th-accent': string;
    '--th-accent-hover': string;
    '--th-accent-fg': string;
    '--th-font-offset': string;
  };
  /** `dark` class kept for the Tailwind `dark:` variant (index.html starts with it). */
  darkClass: boolean;
}

export function documentAppearance(
  appearance: UiAppearance,
  resolvedTheme: ResolvedTheme,
  systemPrefersReducedMotion: boolean,
): DocumentAppearance {
  const accent = deriveAccentTokens(appearance.accentColor, resolvedTheme);
  return {
    attributes: {
      'data-theme': resolvedTheme,
      'data-theme-setting': appearance.theme,
      'data-motion': resolveMotion(appearance.motion, systemPrefersReducedMotion),
      'data-ui-font-size': appearance.uiFontSize,
    },
    properties: {
      '--th-accent': accent.accent,
      '--th-accent-hover': accent.hover,
      '--th-accent-fg': accent.foreground,
      '--th-font-offset': `${fontSizeOffsetPx(appearance.uiFontSize)}px`,
    },
    darkClass: resolvedTheme === 'dark',
  };
}

/** The part of `<html>` touched here (a real element in the app, a fake in tests). */
export interface AppearanceTarget {
  setAttribute(name: string, value: string): void;
  style: { setProperty(name: string, value: string): void };
  classList: { toggle(token: string, force?: boolean): boolean };
}

export function applyDocumentAppearance(target: AppearanceTarget, view: DocumentAppearance): void {
  for (const [name, value] of Object.entries(view.attributes)) target.setAttribute(name, value);
  for (const [name, value] of Object.entries(view.properties)) target.style.setProperty(name, value);
  target.classList.toggle('dark', view.darkClass);
}

// ---------------------------------------------------------------------------
// Startup cache (no flash): the last applied appearance, read synchronously
// ---------------------------------------------------------------------------

/** localStorage key (per userData, like the other renderer caches). */
export const UI_APPEARANCE_CACHE_KEY = 'termhub.ui-appearance.v1';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** The cached appearance, or null when absent or invalid (the caller then uses the defaults). */
export function readCachedAppearance(storage: StorageLike | null | undefined): UiAppearance | null {
  if (!storage) return null;
  let raw: string | null;
  try {
    raw = storage.getItem(UI_APPEARANCE_CACHE_KEY);
  } catch {
    return null;
  }
  if (raw === null) return null;
  try {
    const parsed = UiAppearanceSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function writeCachedAppearance(storage: StorageLike | null | undefined, appearance: UiAppearance): void {
  if (!storage) return;
  try {
    storage.setItem(UI_APPEARANCE_CACHE_KEY, JSON.stringify(appearance));
  } catch {
    // Storage full or unavailable: the next start shows the defaults until Main answers.
  }
}

/** What the startup applies before Main answers: the cache, else the defaults. */
export function initialAppearance(storage: StorageLike | null | undefined): UiAppearance {
  return readCachedAppearance(storage) ?? DEFAULT_UI_APPEARANCE;
}
