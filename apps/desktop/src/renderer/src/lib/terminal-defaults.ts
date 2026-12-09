import { DEFAULT_TERMINAL_APPEARANCE, DEFAULT_TERMINAL_BEHAVIOR } from './appearance-contract';
import { terminalFontStack } from './terminal-appearance';

/**
 * Default terminal rendering values (Settings lot 2: derived from the shared
 * defaults, which are the original fixed look). The effective values of a
 * terminal come from the appearance store (`useTerminalAppearance`).
 */
export const TERMINAL_FONT_FAMILY = terminalFontStack(DEFAULT_TERMINAL_APPEARANCE.fontFamily);
export const TERMINAL_FONT_SIZE = DEFAULT_TERMINAL_APPEARANCE.fontSize;
export const TERMINAL_LINE_HEIGHT = DEFAULT_TERMINAL_APPEARANCE.lineHeight;
/** Lines kept by xterm by default. tmux pushes scrolled-off lines here (native scrollback). */
export const SCROLLBACK_LINES = DEFAULT_TERMINAL_BEHAVIOR.scrollback;
