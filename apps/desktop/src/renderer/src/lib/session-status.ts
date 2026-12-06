import type { AgentType, SessionStatus, TermHubSession } from '@termhub/shared';
import { LIVE_SESSION_STATUSES, MAX_STARTUP_COMMAND_LENGTH } from '@termhub/shared/constants';

import type { IndicatorState } from '@renderer/components/ui/status-indicator';

export type StatusBadgeVariant = 'success' | 'secondary' | 'outline' | 'warning' | 'destructive';

/**
 * Display metadata of a session status (CDC §5.4). Colors are distinct per
 * status: running = success, detached = neutral, process_exited = muted,
 * recovery_required = warning, error = destructive. `running` only means the
 * tmux session exists with a client attached, never that an agent is busy.
 */
export const SESSION_STATUS_META: Record<
  SessionStatus,
  { label: string; short: string; description: string; variant: StatusBadgeVariant; indicator: IndicatorState }
> = {
  running: {
    label: 'Running',
    short: 'Running',
    description: 'The tmux session exists and a terminal view is attached.',
    variant: 'success',
    indicator: 'running',
  },
  detached: {
    label: 'Detached',
    short: 'Detached',
    description: 'The tmux session is running with no terminal view attached.',
    variant: 'secondary',
    indicator: 'detached',
  },
  process_exited: {
    label: 'Process exited',
    short: 'Exited',
    description: 'The process exited. The tmux session no longer exists.',
    variant: 'outline',
    indicator: 'process_exited',
  },
  recovery_required: {
    label: 'Recovery required',
    short: 'Lost',
    description: 'Lost with its tmux server (Mac restart or tmux server stopped). It can be restarted, not restored.',
    variant: 'warning',
    indicator: 'recovery_required',
  },
  error: {
    label: 'Error',
    short: 'Error',
    description: 'The last operation on this session failed.',
    variant: 'destructive',
    indicator: 'error',
  },
};

export const AGENT_LABEL: Record<AgentType, string> = {
  'claude-code': 'Claude Code',
  codex: 'Codex',
  shell: 'Shell',
};

const LIVE: readonly SessionStatus[] = LIVE_SESSION_STATUSES;

/** The tmux session exists (process presumed alive). */
export function isLiveStatus(status: SessionStatus): boolean {
  return LIVE.includes(status);
}

export function isLiveSession(session: Pick<TermHubSession, 'status'>): boolean {
  return isLiveStatus(session.status);
}

/** Mirrors SessionNameSchema (trimmed, 1..100). Main validates again. */
export const SESSION_NAME_MAX_LENGTH = 100;

export function validateSessionName(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed.length === 0) return 'Enter a name.';
  if (trimmed.length > SESSION_NAME_MAX_LENGTH) return `At most ${SESSION_NAME_MAX_LENGTH} characters.`;
  return null;
}

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

/** Mirrors StartupCommandSchema (trimmed, 1..MAX, no control characters). Main validates again. */
export function validateStartupCommand(value: string): string | null {
  // Same order as StartupCommandSchema: control characters are checked before trimming.
  if (CONTROL_CHARS.test(value)) return 'One command line only: control characters (newline, tab, escape) are not allowed.';
  const trimmed = value.trim();
  if (trimmed.length === 0) return 'Enter a command, or choose "Shell only".';
  if (trimmed.length > MAX_STARTUP_COMMAND_LENGTH) {
    return `At most ${MAX_STARTUP_COMMAND_LENGTH} characters.`;
  }
  return null;
}

/**
 * "<prefix> N" with the first free N among `names` (mirrors Main's default:
 * "Shell N", "Claude N", "Codex N"; display only).
 */
export function defaultSessionName(names: readonly string[], prefix = 'Shell'): string {
  const taken = new Set(names);
  for (let n = 1; ; n += 1) {
    const candidate = `${prefix} ${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}
