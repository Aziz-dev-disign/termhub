import type { AgentInfo, AgentType } from '@termhub/shared';
import type { WorkspacePreferences } from '@termhub/shared/workspace-preferences';

/**
 * Settings lot 5 (Workspace & Sessions, Agents & CLI): pure rules used by the
 * workspace store, the New session dialog and the Settings panels.
 */

export type OpenSessionIn = WorkspacePreferences['openSessionIn'];

/** Where a click opens a session: the setting, inverted while Option (⌥) is held. */
export function openTargetFor(openSessionIn: OpenSessionIn, optionHeld: boolean): OpenSessionIn {
  if (!optionHeld) return openSessionIn;
  return openSessionIn === 'new-tab' ? 'current-pane' : 'new-tab';
}

const TARGET_PHRASE: Record<OpenSessionIn, string> = {
  'new-tab': 'in a new tab',
  'current-pane': 'in the current pane',
};

/** "in a new tab" / "in the current pane": where a click (or ⌥-click) opens a session. */
export function openTargetPhrase(openSessionIn: OpenSessionIn, optionHeld: boolean): string {
  return TARGET_PHRASE[openTargetFor(openSessionIn, optionHeld)];
}

/** Tooltip line of a session row: what ⌥-click does with the current setting. */
export function optionClickHint(openSessionIn: OpenSessionIn): string {
  return `⌥-click: open ${openTargetPhrase(openSessionIn, true)}`;
}

/**
 * Whether an agent can be chosen for a NEW session. Disabled in Settings: no
 * (same rule as `isAgentEnabled`; the shell is always enabled). The shell
 * stays usable when detection is unknown (not loaded / listing failed): Main
 * validates anyway. Agents need a positive detection.
 */
export function isAgentSelectable(
  agentType: AgentType,
  info: AgentInfo | null,
  prefs: Pick<WorkspacePreferences, 'enabledAgents'>,
): boolean {
  if (agentType !== 'shell' && !prefs.enabledAgents[agentType]) return false;
  if (info === null) return agentType === 'shell';
  return info.status === 'available';
}

/**
 * Agent preselected in the New session dialog: the default agent when it is
 * enabled and detected as available, else the shell.
 */
export function initialAgent(
  prefs: Pick<WorkspacePreferences, 'defaultAgent' | 'enabledAgents'>,
  agents: readonly AgentInfo[] | null,
): AgentType {
  const wanted = prefs.defaultAgent;
  const info = agents?.find((a) => a.agentType === wanted) ?? null;
  return isAgentSelectable(wanted, info, prefs) ? wanted : 'shell';
}

/**
 * Why the default agent would not be preselected right now (null when it
 * would be): disabled in Settings, or not detected as available.
 */
export function defaultAgentFallbackReason(
  prefs: Pick<WorkspacePreferences, 'defaultAgent' | 'enabledAgents'>,
  agents: readonly AgentInfo[] | null,
  label: string,
): string | null {
  const wanted = prefs.defaultAgent;
  if (wanted === 'shell') return null;
  if (!prefs.enabledAgents[wanted]) {
    return `${label} is disabled for new sessions (Agents & CLI): the New session dialog preselects the shell.`;
  }
  if (agents === null) return null; // detection not known yet: nothing to say
  const info = agents.find((a) => a.agentType === wanted);
  if (!info || info.status !== 'available') {
    return `${label} is not available on this Mac: the New session dialog preselects the shell.`;
  }
  return null;
}
