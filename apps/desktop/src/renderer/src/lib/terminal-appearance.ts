import type { ITheme, ITerminalOptions } from '@xterm/xterm';
import type { TerminalAppearance, TerminalBehavior, TerminalTheme } from '@termhub/shared';

/**
 * Settings lot 2: pure mapping from the effective terminal appearance, its
 * theme and the global behavior to xterm.js options. No DOM, no xterm
 * instance: TerminalView applies the result (at creation and live, through
 * `term.options`), which never touches the tmux client or the buffer.
 */

/** Bundled with the app (@fontsource): always available, the fallback of every stack. */
export const BUNDLED_TERMINAL_FONT = 'JetBrains Mono';

/** Fully transparent background used while Terminal Art shows behind xterm (Phase 12). */
export const TRANSPARENT_BACKGROUND = 'rgba(0, 0, 0, 0)';

/** Smooth scrolling duration in ms when enabled (0 = instant, xterm's default). */
export const SMOOTH_SCROLL_DURATION_MS = 125;

/** CSS font-family stack: the chosen font, then the bundled one, then system monospace. */
export function terminalFontStack(fontFamily: string): string {
  const name = fontFamily.trim();
  if (name === '' || name === BUNDLED_TERMINAL_FONT) return `"${BUNDLED_TERMINAL_FONT}", Menlo, monospace`;
  return `"${name}", "${BUNDLED_TERMINAL_FONT}", Menlo, monospace`;
}

/** xterm weights for regular and bold text. */
export function terminalFontWeights(weight: TerminalAppearance['fontWeight']): {
  fontWeight: '400' | '500' | '700';
  fontWeightBold: '700' | '800';
} {
  switch (weight) {
    case 'medium':
      return { fontWeight: '500', fontWeightBold: '700' };
    case 'bold':
      return { fontWeight: '700', fontWeightBold: '800' };
    case 'normal':
      return { fontWeight: '400', fontWeightBold: '700' };
  }
}

/**
 * Inactive selection (terminal without focus): the selection color, fainter.
 * `#RRGGBBAA` keeps ~57% of its alpha (the original 0.35 -> 0.2); an opaque
 * `#RRGGBB` gets 60% alpha.
 */
export function inactiveSelectionColor(selection: string): string {
  const hex = selection.replace(/^#/, '');
  if (/^[0-9a-fA-F]{8}$/.test(hex)) {
    const alpha = Math.round(Number.parseInt(hex.slice(6, 8), 16) * (0.2 / 0.35));
    return `#${hex.slice(0, 6)}${alpha.toString(16).padStart(2, '0').toUpperCase()}`;
  }
  if (/^[0-9a-fA-F]{6}$/.test(hex)) return `#${hex}99`;
  return selection;
}

/** xterm theme of a TermHub theme. */
export function xtermTheme(theme: TerminalTheme, transparentBackground: boolean): ITheme {
  const c = theme.colors;
  const a = c.ansi;
  return {
    background: transparentBackground ? TRANSPARENT_BACKGROUND : c.background,
    foreground: c.foreground,
    cursor: c.cursor,
    cursorAccent: c.cursorAccent,
    selectionBackground: c.selectionBackground,
    selectionInactiveBackground: inactiveSelectionColor(c.selectionBackground),
    black: a[0],
    red: a[1],
    green: a[2],
    yellow: a[3],
    blue: a[4],
    magenta: a[5],
    cyan: a[6],
    white: a[7],
    brightBlack: a[8],
    brightRed: a[9],
    brightGreen: a[10],
    brightYellow: a[11],
    brightBlue: a[12],
    brightMagenta: a[13],
    brightCyan: a[14],
    brightWhite: a[15],
  };
}

/** Options that can change at runtime on a live terminal (everything but `scrollback`). */
export type LiveTerminalOptions = Required<
  Pick<
    ITerminalOptions,
    | 'theme'
    | 'fontFamily'
    | 'fontSize'
    | 'fontWeight'
    | 'fontWeightBold'
    | 'lineHeight'
    | 'letterSpacing'
    | 'cursorStyle'
    | 'cursorBlink'
    | 'scrollSensitivity'
    | 'smoothScrollDuration'
    | 'macOptionIsMeta'
  >
>;

export function liveTerminalOptions(
  appearance: TerminalAppearance,
  theme: TerminalTheme,
  behavior: TerminalBehavior,
  options: { transparentBackground: boolean },
): LiveTerminalOptions {
  return {
    theme: xtermTheme(theme, options.transparentBackground),
    fontFamily: terminalFontStack(appearance.fontFamily),
    fontSize: appearance.fontSize,
    ...terminalFontWeights(appearance.fontWeight),
    lineHeight: appearance.lineHeight,
    letterSpacing: appearance.letterSpacing,
    cursorStyle: appearance.cursorStyle,
    cursorBlink: appearance.cursorBlink,
    scrollSensitivity: behavior.scrollSensitivity,
    smoothScrollDuration: behavior.smoothScrolling ? SMOOTH_SCROLL_DURATION_MS : 0,
    macOptionIsMeta: behavior.optionAsMeta,
  };
}

/** Options for a NEW terminal: the live ones plus `scrollback` (fixed for the terminal's lifetime here). */
export function initialTerminalOptions(
  appearance: TerminalAppearance,
  theme: TerminalTheme,
  behavior: TerminalBehavior,
  options: { transparentBackground: boolean },
): LiveTerminalOptions & { scrollback: number } {
  return { ...liveTerminalOptions(appearance, theme, behavior, options), scrollback: behavior.scrollback };
}

/**
 * Identity of the cell metrics: two appearances with the same key draw cells
 * of the same size (used to key remembered fitted sizes).
 */
export function fontMetricsKey(appearance: TerminalAppearance): string {
  return [
    appearance.fontFamily,
    appearance.fontSize,
    appearance.fontWeight,
    appearance.lineHeight,
    appearance.letterSpacing,
  ].join('/');
}

/** CSS `font` shorthands to load before measuring (regular + bold weights). */
export function fontLoadDescriptors(appearance: TerminalAppearance): string[] {
  const { fontWeight, fontWeightBold } = terminalFontWeights(appearance.fontWeight);
  const families = [appearance.fontFamily, BUNDLED_TERMINAL_FONT].filter((f, i, all) => all.indexOf(f) === i);
  return families.flatMap((family) => [
    `${fontWeight} ${appearance.fontSize}px "${family}"`,
    `${fontWeightBold} ${appearance.fontSize}px "${family}"`,
  ]);
}

/** Live options that change cell metrics (a change needs a refit). */
export function metricsChanged(a: LiveTerminalOptions, b: LiveTerminalOptions): boolean {
  return (
    a.fontFamily !== b.fontFamily ||
    a.fontSize !== b.fontSize ||
    a.fontWeight !== b.fontWeight ||
    a.fontWeightBold !== b.fontWeightBold ||
    a.lineHeight !== b.lineHeight ||
    a.letterSpacing !== b.letterSpacing
  );
}
