import type { AgentType, SessionStatus, TermHubSession } from '@termhub/shared';
import { LIVE_SESSION_STATUSES, MAX_STARTUP_COMMAND_LENGTH } from '@termhub/shared/constants';

import type { IndicatorState } from '@renderer/components/ui/status-indicator';
import type { Messages } from '@renderer/lib/i18n/messages';

type ValidationMessages = Messages['sessions']['validation'];

export type StatusBadgeVariant = 'success' | 'secondary' | 'outline' | 'warning' | 'destructive';

/**
 * Display metadata of a session status (CDC §5.4). Colors are distinct per
 * status: running = success, detached = neutral, process_exited = muted,
 * recovery_required = warning, error = destructive. `running` only means the
 * tmux session exists with a client attached, never that an agent is busy.
 * Texts (label, short, description) live in `m.sessions.status`.
 */
export const SESSION_STATUS_META: Record<
  SessionStatus,
  { variant: StatusBadgeVariant; indicator: IndicatorState }
> = {
  running: {
    variant: 'success',
    indicator: 'running',
  },
  detached: {
    variant: 'secondary',
    indicator: 'detached',
  },
  process_exited: {
    variant: 'outline',
    indicator: 'process_exited',
  },
  recovery_required: {
    variant: 'warning',
    indicator: 'recovery_required',
  },
  error: {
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

export function validateSessionName(value: string, m: ValidationMessages): string | null {
  const trimmed = value.trim();
  if (trimmed.length === 0) return m.enterName;
  if (trimmed.length > SESSION_NAME_MAX_LENGTH) return m.atMost(SESSION_NAME_MAX_LENGTH);
  return null;
}

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

/** Mirrors StartupCommandSchema (trimmed, 1..MAX, no control characters). Main validates again. */
export function validateStartupCommand(value: string, m: ValidationMessages): string | null {
  // Same order as StartupCommandSchema: control characters are checked before trimming.
  if (CONTROL_CHARS.test(value)) return m.controlChars;
  const trimmed = value.trim();
  if (trimmed.length === 0) return m.enterCommand;
  if (trimmed.length > MAX_STARTUP_COMMAND_LENGTH) {
    return m.atMost(MAX_STARTUP_COMMAND_LENGTH);
  }
  return null;
}

/**
 * "<prefix> N" with the first free N among `names` (mirrors Main's default:
 * "Shell N", "Claude N", "Codex N"; display only). Not translated: Main
 * stores the session name in English and the preview must match it.
 */
export function defaultSessionName(names: readonly string[], prefix = 'Shell'): string {
  const taken = new Set(names);
  for (let n = 1; ; n += 1) {
    const candidate = `${prefix} ${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}
