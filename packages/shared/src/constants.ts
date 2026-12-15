/**
 * Zod-free shared constants. The renderer must import runtime values from
 * `@termhub/shared/constants` (not the package root, whose schemas pull zod
 * into the bundle). Types can be imported from anywhere with `import type`.
 */

/** Product name shown to the user (menus, About panel, window title). */
export const APP_DISPLAY_NAME = 'TermHub';

export const TMUX_SESSION_PREFIX = 'termhub_';
export const TMUX_SOCKET_NAME = 'termhub';

/** Allowed project colors (hex). The UI picks from this list only. */
export const PROJECT_COLORS = [
  '#9B80F5', // accent violet
  '#55C58A', // green
  '#6CA0F0', // blue
  '#E5B567', // amber
  '#F06C6C', // red
  '#F08CC0', // pink
  '#5CC8C8', // teal
  '#85858F', // gray
] as const;

/** Allowed project icons (lucide-react icon identifiers, kebab-case). */
export const PROJECT_ICONS = [
  'folder',
  'code',
  'terminal',
  'server',
  'database',
  'globe',
  'smartphone',
  'package',
  'box',
  'cpu',
  'cloud',
  'flask-conical',
  'rocket',
  'book-open',
  'wrench',
  'layers',
] as const;

export type ProjectColor = (typeof PROJECT_COLORS)[number];
export type ProjectIcon = (typeof PROJECT_ICONS)[number];

/** Phase 4: session statuses for which the tmux session exists (process presumed alive). */
export const LIVE_SESSION_STATUSES = ['running', 'detached'] as const;

/** Phase 4: max length of a session startup command line. */
export const MAX_STARTUP_COMMAND_LENGTH = 4096;

// ---------------------------------------------------------------------------
// Phase 6 — workspace layout (tabs + split panes)
// ---------------------------------------------------------------------------

/** Version of the persisted `WorkspaceLayout` JSON (workspace_state.layout_config). */
export const WORKSPACE_LAYOUT_VERSION = 1;
/** Max open tabs. */
export const MAX_WORKSPACE_TABS = 16;
/** Max panes in one tab (binary split tree, so depth <= 3). */
export const MAX_PANES_PER_TAB = 4;
/**
 * Tabs kept LIVE in the background: their xterms stay mounted (hidden) and
 * their tmux control clients stay attached, so switching between them is a
 * pure visibility toggle (no re-attach, no flash). The most recently used
 * tabs win; older tabs detach and re-attach when shown again.
 * LIVE_WORKSPACE_TABS * MAX_PANES_PER_TAB (24) stays under
 * MAX_TERMINAL_CLIENTS_PER_RENDERER (32), leaving room for transient clients.
 */
export const LIVE_WORKSPACE_TABS = 6;
/** Bounds of a split ratio (share of the FIRST child). */
export const SPLIT_RATIO_MIN = 0.15;
export const SPLIT_RATIO_MAX = 0.85;

/**
 * Commands sent by the native application menu (Main -> Renderer, event
 * `menu:command`). The renderer runs each one through the same code path as
 * its keyboard shortcut (same guards: dialog open, view, database).
 * - close-pane: Cmd+W, the only one whose accelerator the menu owns (so macOS
 *   does not apply its default, closing the window) — closes the active pane
 *   (detach only, never kills); the tab closes with its last pane. No-op
 *   without tabs (the window stays open).
 * - every other command: menu item WITHOUT accelerator (the renderer owns the
 *   key: a menu accelerator would be handled before the page sees it). Never
 *   starts, stops or kills a session.
 */
export const MENU_COMMANDS = [
  'close-pane',
  'settings',
  'keyboard-shortcuts',
  'new-session',
  'new-project',
  'new-tab',
  'palette',
  'split-right',
  'split-down',
  'next-tab',
  'previous-tab',
  'focus-pane-left',
  'focus-pane-right',
  'focus-pane-up',
  'focus-pane-down',
  'find',
  'clear-terminal',
  'open-changes',
  'open-skills',
] as const;
export type MenuCommand = (typeof MENU_COMMANDS)[number];

/** Runtime guard for a `menu:command` payload (the renderer ignores unknown commands). */
export function isMenuCommand(value: unknown): value is MenuCommand {
  return typeof value === 'string' && (MENU_COMMANDS as readonly string[]).includes(value);
}

/**
 * What a pane shows. A pane always refers to an EXISTING session (or is empty
 * while the user picks one): opening a pane never creates or starts anything.
 * - session:  a TermHub session (by id).
 * - unlinked: a managed tmux session without record (by tmux name).
 * - empty:    nothing chosen yet / its session was deleted.
 * Validated by `PaneTargetSchema` (ipc.ts).
 */
export type PaneTarget =
  | { kind: 'session'; sessionId: string }
  | { kind: 'unlinked'; tmuxName: string }
  | { kind: 'empty' };

export interface LayoutPane {
  type: 'pane';
  paneId: string;
  target: PaneTarget;
}

/**
 * Binary split. `direction` uses flex semantics:
 * - row:    children side by side, vertical divider (Cmd+D, "split vertical");
 * - column: children stacked, horizontal divider (Cmd+Shift+D, "split horizontal").
 * `ratio` is the share of `first` (SPLIT_RATIO_MIN..SPLIT_RATIO_MAX).
 */
export interface LayoutSplit {
  type: 'split';
  direction: 'row' | 'column';
  ratio: number;
  first: LayoutNode;
  second: LayoutNode;
}

export type LayoutNode = LayoutPane | LayoutSplit;

/** Leaves of a layout tree, left-to-right / top-to-bottom. */
export function layoutPanes(node: LayoutNode): LayoutPane[] {
  return node.type === 'pane' ? [node] : [...layoutPanes(node.first), ...layoutPanes(node.second)];
}

/** Stable key of a non-empty target ("one session per pane" across the whole workspace). */
export function paneTargetKey(target: PaneTarget): string | null {
  if (target.kind === 'session') return `session:${target.sessionId}`;
  if (target.kind === 'unlinked') return `tmux:${target.tmuxName}`;
  return null;
}

// ---------------------------------------------------------------------------
// Phase 7 — Git (read-only)
// ---------------------------------------------------------------------------

/** Max changed files returned in a GitStatus (counts stay complete). */
export const MAX_GIT_FILES = 500;
/** Renderer refresh period for the visible Git status (also refreshed on focus / selection / explicit Refresh). */
export const GIT_REFRESH_INTERVAL_MS = 10_000;

// Agent Intelligence phase 1 — File Changes Explorer limits (READ-ONLY).
/** Entries returned by `changes:list` (counts stay complete beyond it). */
export const MAX_CHANGES_ENTRIES = 5000;
/** Captured stdout of one `git diff` of a single file; above it the process is killed -> too-large. */
export const MAX_DIFF_BYTES = 2 * 1024 * 1024;
/** Diff lines returned (rendered); above it the diff is `truncated`. */
export const MAX_DIFF_LINES = 5000;
/** Characters kept per diff line; longer lines are cut (`cut: true`). */
export const MAX_DIFF_LINE_CHARS = 4000;
/** A worktree file larger than this is never diffed or read (too-large, Git not run). */
export const MAX_DIFF_FILE_BYTES = 10 * 1024 * 1024;
/** Bytes read from an untracked file to show it. */
export const MAX_UNTRACKED_READ_BYTES = 2 * 1024 * 1024;
/** Budget for counting the lines of untracked files in a listing (beyond: lines null, lineCounts 'partial'). */
export const UNTRACKED_LINECOUNT_BUDGET = { files: 2000, bytes: 32 * 1024 * 1024 } as const;
/** Scans kept per project for diff / reveal requests (older ids -> STALE_SCAN). */
export const CHANGES_SCANS_PER_PROJECT = 2;
/** Scans kept overall. */
export const CHANGES_SCANS_TOTAL = 32;
/** Main-side cache of a listing (unless `force`). */
export const CHANGES_CACHE_MS = 1_500;

// Agent Intelligence phase 2 — Skills Explorer (READ-ONLY) limits.
/** Entries returned by one listing (more -> `truncated`). */
export const MAX_SKILLS_ENTRIES = 2000;
/** Entries read from one location (more -> location state `truncated`). */
export const MAX_SKILLS_PER_LOCATION = 500;
/** Legacy `.claude/commands/**` recursion depth (0 = the commands folder itself). */
export const SKILL_COMMANDS_MAX_DEPTH = 3;
/** Entries listed per skill folder to count supporting files (never read). */
export const SKILL_DIR_MAX_LISTED = 200;
/** Bytes read per file while indexing (frontmatter + fingerprint). */
export const SKILL_INDEX_READ_BYTES = 64 * 1024;
/** Frontmatter block cap (between the `---` fences). */
export const SKILL_FRONTMATTER_MAX_BYTES = 16 * 1024;
/** Full read on demand (more -> `truncated`; over MAX_SKILL_FILE_BYTES -> `too-large`). */
export const MAX_SKILL_CONTENT_BYTES = 512 * 1024;
/** A skill file larger than this is never read in full. */
export const MAX_SKILL_FILE_BYTES = 5 * 1024 * 1024;
/** Description kept per entry. */
export const SKILL_DESCRIPTION_MAX_CHARS = 1024;
/** Description kept per entry in the persisted index. */
export const SKILL_INDEX_DESCRIPTION_CHARS = 300;
/** YAML aliases allowed in a frontmatter (billion laughs guard). */
export const SKILL_YAML_MAX_ALIASES = 100;
/** Whole scan deadline. */
export const SKILLS_SCAN_TIMEOUT_MS = 10_000;
/** Main-side cache of a listing (unless `force`). */
export const SKILLS_CACHE_MS = 3_000;
/** Watch events coalesced into one `skills:invalidated`. */
export const SKILLS_WATCH_DEBOUNCE_MS = 500;
/** Scans kept for read / reveal requests (older ids -> STALE_SCAN). */
export const SKILLS_SCANS_TOTAL = 8;
/** `preferences` key of the persisted skills index (D9, B10). */
export const SKILLS_INDEX_PREFERENCE_KEY = 'skills.index.v1';

// Agent Intelligence phase 3 — Agent Command Center (top-level --help parsing limits)
/** Bytes of a captured `--help` that are parsed (the rest is ignored: state `truncated`). */
export const HELP_PARSE_MAX_BYTES = 256 * 1024;
/** Lines of a captured `--help` that are parsed. */
export const HELP_PARSE_MAX_LINES = 4000;
/** Longer lines are ignored (not a help table row). */
export const HELP_PARSE_MAX_LINE_CHARS = 400;
/** Options / subcommands kept per help. */
export const HELP_PARSE_MAX_ITEMS = 500;
/** Description of a help item, after sanitizing. */
export const HELP_DESCRIPTION_MAX = 300;

// ---------------------------------------------------------------------------
// Phase 11 — Claude Code context usage (accepted-risk, best effort)
// ---------------------------------------------------------------------------

/** Renderer refresh period for a visible Claude Code usage bar. */
export const CLAUDE_USAGE_REFRESH_INTERVAL_MS = 15_000;

// ---------------------------------------------------------------------------
// Phase 12 — Terminal Art (background ASCII art), v1 reduced scope
// ---------------------------------------------------------------------------

/**
 * Default gallery entries' id/name only, for Settings to list without
 * pulling in `@termhub/terminal-art` (and its `jimp` dependency) into the
 * Renderer bundle. Must stay in sync with that package's `DEFAULT_GALLERY`
 * ids — Main is the only place that resolves an id to actual ASCII lines.
 */
export const DEFAULT_TERMINAL_ART_GALLERY = [
  { id: 'default-diamond', name: 'Diamond' },
  { id: 'default-waves', name: 'Waves' },
] as const;

// ---------------------------------------------------------------------------
// Phase 9 — hardening
// ---------------------------------------------------------------------------

/**
 * Max tmux control clients one renderer (window) may hold at once. Only the
 * VISIBLE tab's panes are attached (hidden tabs are detached), so the UI needs
 * at most MAX_PANES_PER_TAB (4) clients, plus a few transient ones while
 * switching tabs or re-attaching. 32 leaves a wide margin while bounding the
 * processes / file descriptors a buggy or compromised renderer can spawn.
 */
export const MAX_TERMINAL_CLIENTS_PER_RENDERER = 32;

/**
 * Structural bounds checked on every IPC payload BEFORE Zod parses it
 * (Zod recursion on a hostile, deeply nested payload can overflow the stack).
 * The deepest legitimate payload (a workspace layout) is < 16 levels deep and
 * has a few hundred values.
 */
export const MAX_IPC_PAYLOAD_DEPTH = 64;
export const MAX_IPC_PAYLOAD_NODES = 20_000;

// ---------------------------------------------------------------------------
// Agent Intelligence phase 4 — Agent Inspector
// ---------------------------------------------------------------------------

/** Refresh cadence while the Inspector panel is visible (same as Git status). */
export const INSPECTOR_REFRESH_INTERVAL_MS = 10_000;
/** Max time one source may take before its fields become `error: timeout`. */
export const INSPECTOR_SOURCE_TIMEOUT_MS = 5_000;
