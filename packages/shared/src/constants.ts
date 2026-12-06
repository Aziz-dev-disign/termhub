/**
 * Zod-free shared constants. The renderer must import runtime values from
 * `@termhub/shared/constants` (not the package root, whose schemas pull zod
 * into the bundle). Types can be imported from anywhere with `import type`.
 */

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
