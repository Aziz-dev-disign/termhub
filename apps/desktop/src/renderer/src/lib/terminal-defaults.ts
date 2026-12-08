/**
 * Fixed terminal rendering defaults (not configurable yet). Shared by
 * TerminalView and Settings, which shows them as the current behavior.
 */
export const TERMINAL_FONT_FAMILY = '"JetBrains Mono", ui-monospace, Menlo, monospace';
export const TERMINAL_FONT_SIZE = 13;
export const TERMINAL_LINE_HEIGHT = 1.15;
/** Lines kept by xterm. tmux pushes scrolled-off lines here (native scrollback). */
export const SCROLLBACK_LINES = 10_000;
