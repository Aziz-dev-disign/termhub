import type { AgentCapabilities, AgentInfo, AgentLaunch, AgentType, RestartSessionRequest } from '@termhub/shared';

/** Phase 5: launch modes of an agent session (AgentLaunch['mode']). */
export type LaunchMode = AgentLaunch['mode'];
/** Phase 5: what a restart does with the agent of an agent session. */
export type RestartAgentAction = NonNullable<RestartSessionRequest['agentAction']>;

export const AGENT_TYPES: readonly AgentType[] = ['shell', 'claude-code', 'codex'];

export function isAgentSession(agentType: AgentType): boolean {
  return agentType !== 'shell';
}

/** Prefix of the default session name (mirrors Main's "Claude N" / "Codex N" / "Shell N"; display only). */
export const DEFAULT_NAME_PREFIX: Record<AgentType, string> = {
  'claude-code': 'Claude',
  codex: 'Codex',
  shell: 'Shell',
};

/** Short user-facing label of a detection status. */
export const AGENT_STATUS_LABEL: Record<AgentInfo['status'], string> = {
  available: 'Available',
  missing: 'Not installed',
  unsupported: 'Unsupported version',
  error: 'Detection failed',
};

/** Which capability a launch mode needs (null = always possible for an available agent). */
const MODE_CAPABILITY: Record<LaunchMode, keyof AgentCapabilities | null> = {
  new: null,
  'continue-last': 'continueLast',
  resume: 'resumeById',
  picker: 'resumePicker',
};

export function supportsLaunchMode(capabilities: AgentCapabilities, mode: LaunchMode): boolean {
  const needed = MODE_CAPABILITY[mode];
  return needed === null || capabilities[needed];
}

export const EXTERNAL_SESSION_ID_MAX_LENGTH = 128;
const EXTERNAL_SESSION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** Mirrors ExternalSessionIdSchema (trimmed, 1..128, safe charset). Main validates again. */
export function validateExternalSessionId(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed.length === 0) return 'Enter a conversation id.';
  if (trimmed.length > EXTERNAL_SESSION_ID_MAX_LENGTH) return `At most ${EXTERNAL_SESSION_ID_MAX_LENGTH} characters.`;
  if (!EXTERNAL_SESSION_ID_RE.test(trimmed)) {
    return 'Letters, digits, ".", "_" and "-" only, starting with a letter or a digit.';
  }
  return null;
}

/** Detection info of one agent, if the list is loaded. */
export function findAgent(agents: readonly AgentInfo[] | null, agentType: AgentType): AgentInfo | null {
  return agents?.find((a) => a.agentType === agentType) ?? null;
}
