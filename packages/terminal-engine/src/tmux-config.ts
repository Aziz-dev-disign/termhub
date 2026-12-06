import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

export interface BuildTmuxConfigOptions {
  /**
   * Value of tmux `default-terminal` (TERM inside panes). Default:
   * resolveDefaultTerminal() = 'tmux-256color' when its terminfo entry exists,
   * else 'screen-256color'.
   */
  defaultTerminal?: string;
}

/** Terminfo directories searched for tmux-256color (system, Homebrew, user). */
function terminfoDirs(): string[] {
  return [
    path.join(homedir(), '.terminfo'),
    '/usr/share/terminfo',
    '/opt/homebrew/share/terminfo',
    '/opt/homebrew/opt/ncurses/share/terminfo',
    '/usr/local/share/terminfo',
    '/usr/local/opt/ncurses/share/terminfo',
  ];
}

/** True if a compiled terminfo entry exists (macOS uses hex dirs, Linux letter dirs). */
export function hasTerminfo(name: string): boolean {
  const first = name.charAt(0);
  const hex = first.charCodeAt(0).toString(16);
  return terminfoDirs().some(
    (dir) => existsSync(path.join(dir, hex, name)) || existsSync(path.join(dir, first, name)),
  );
}

export function resolveDefaultTerminal(): string {
  return hasTerminfo('tmux-256color') ? 'tmux-256color' : 'screen-256color';
}

const SAFE_TERM = /^[A-Za-z0-9._+-]{1,64}$/;

/**
 * Content of the TermHub-owned tmux config. The Main process writes it to
 * `<userData>/tmux.conf` and passes the path as TerminalEngineOptions.configFile.
 * Every line is safe to re-apply with `source-file` on a running server
 * (ensureServer): array options are reset before being appended to.
 */
export function buildTmuxConfig(options: BuildTmuxConfigOptions = {}): string {
  const defaultTerminal = options.defaultTerminal ?? resolveDefaultTerminal();
  if (!SAFE_TERM.test(defaultTerminal)) {
    throw new TypeError(`Invalid default terminal: ${JSON.stringify(defaultTerminal)}`);
  }
  return `# TermHub tmux configuration (generated; do not edit, it is rewritten at startup).
# Loaded with -f on the dedicated TermHub socket only: the user's ~/.tmux.conf is never read here.

# --- tmux must be invisible: every key goes to the program -------------------
# No prefix key at all (input goes through send-keys -H anyway, which bypasses
# key tables; this also keeps a manual attach from intercepting Ctrl+B).
set -g prefix None
set -g prefix2 None
# Drop every key binding (also those a server started with the user's config
# may hold). TermHub drives tmux exclusively through its CLI.
unbind -aq -T prefix
unbind -aq -T root
unbind -aq -T copy-mode
unbind -aq -T copy-mode-vi
unbind -aq -T move
# No status bar (would also reduce the pane height for a manual attach).
set -g status off
# tmux never handles the mouse: xterm.js does (native selection/wheel scroll).
set -g mouse off

# --- control mode ---------------------------------------------------------------
# TermHub attaches with control mode (tmux -C): the renderer receives the pane's
# raw output and tmux never renders for it, so no outer-terminal capability
# matters. The overrides/features used by the former attach-session client are
# reset to tmux defaults (also on a server running an older TermHub config).
set -su terminal-overrides
set -su terminal-features
# History kept by tmux, used to prefill the scrollback on (re)attach.
set -g history-limit 50000

# --- terminal behaviour --------------------------------------------------------
# TERM inside panes: 256 colors (tmux-256color when its terminfo exists).
set -g default-terminal '${defaultTerminal}'
# Advertise truecolor to programs in the pane.
set-environment -g COLORTERM truecolor
# No delay after ESC: Esc must reach editors/agents immediately.
set -s escape-time 0
# Focus reporting (DEC 1004) is handled end-to-end by xterm.js: the program's
# request reaches xterm.js raw and xterm.js sends ESC[I / ESC[O as input. tmux
# must not inject its own focus events on attach/detach (duplicates).
set -g focus-events off
# OSC 52 clipboard writes are ignored: the renderer does not handle them
# (clipboard goes through native xterm.js selection + Cmd+C).
set -s set-clipboard off

# --- sizing ---------------------------------------------------------------------
# The window follows the most recently active client (one view per session).
set -g window-size latest
set -g aggressive-resize on

# --- lifecycle --------------------------------------------------------------------
# When the session's process exits, the pane and the session end (no dead pane).
set -g remain-on-exit off
# A destroyed session detaches its clients instead of switching them to
# another (possibly unrelated) session.
set -g detach-on-destroy on
# Sessions survive with no client attached (the core TermHub promise).
set -g destroy-unattached off
# Window names are not shown anywhere; avoid renames driven by programs.
set -g allow-rename off
set -g automatic-rename off
# Keep the server running when its last session ends (Phase 4). Reconciliation
# tells "the process exited" (server still up) from "lost with its server"
# (reboot / kill-server: server absent or started later). With the default
# (on), the last session's exit would also stop the server and be misreported
# as a loss. Cost: one idle tmux server on TermHub's own socket.
set -s exit-empty off
`;
}
