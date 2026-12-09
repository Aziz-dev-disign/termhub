import type { AgentType, Project, SessionStatus, TermHubSession } from '@termhub/shared';

import { isLiveStatus } from './session-status';

/** Per-project aggregation shown on the Home overview (Phase 11). Derived only from already-loaded store data: no new IPC call. */
export interface ProjectOverview {
  project: Project;
  sessionsByStatus: Record<SessionStatus, number>;
  /** Agent types with at least one live session (running or detached) on this project. */
  activeAgents: AgentType[];
  /** Latest `lastActiveAt` among this project's sessions, or null if none have one. */
  lastActiveAt: number | null;
  /**
   * The project's most recently active LIVE Claude Code session, if any (used
   * to query its context-usage bar). Not "the" Claude session of the
   * project: a project can have several; this is only which one to show.
   */
  primaryClaudeSessionId: string | null;
}

function emptyStatusCounts(): Record<SessionStatus, number> {
  return { running: 0, detached: 0, process_exited: 0, recovery_required: 0, error: 0 };
}

/** One overview per project, in the given order (callers sort/filter the project list beforehand). */
export function buildProjectOverviews(projects: Project[], sessions: TermHubSession[]): ProjectOverview[] {
  return projects.map((project) => {
    const sessionsByStatus = emptyStatusCounts();
    const agents = new Set<AgentType>();
    let lastActiveAt: number | null = null;
    let primaryClaude: TermHubSession | null = null;
    for (const session of sessions) {
      if (session.projectId !== project.id) continue;
      sessionsByStatus[session.status] += 1;
      if (isLiveStatus(session.status)) {
        agents.add(session.agentType);
        if (session.agentType === 'claude-code') {
          if (!primaryClaude || (session.lastActiveAt ?? 0) > (primaryClaude.lastActiveAt ?? 0)) {
            primaryClaude = session;
          }
        }
      }
      if (session.lastActiveAt !== null && (lastActiveAt === null || session.lastActiveAt > lastActiveAt)) {
        lastActiveAt = session.lastActiveAt;
      }
    }
    return {
      project,
      sessionsByStatus,
      activeAgents: [...agents],
      lastActiveAt,
      primaryClaudeSessionId: primaryClaude?.id ?? null,
    };
  });
}

export interface ActiveClaudeSession {
  session: TermHubSession;
  projectName: string;
}

/**
 * Claude Code sessions presumed alive (tmux session exists), across every
 * project, newest activity first. Out of scope for Phase 11 (CAHIER_DES_CHARGES
 * §16, decided with the user 2026-12-08): no token/cost figure, no
 * conversation content — only what is already tracked in `sessions`.
 */
export function activeClaudeSessions(
  projects: Project[],
  sessions: TermHubSession[],
  /** Name shown for a session whose project is not in the list (localized by the caller). */
  unknownProject: string,
): ActiveClaudeSession[] {
  const nameById = new Map(projects.map((p) => [p.id, p.name] as const));
  return sessions
    .filter((s) => s.agentType === 'claude-code' && isLiveStatus(s.status))
    .map((session) => ({ session, projectName: nameById.get(session.projectId) ?? unknownProject }))
    .sort((a, b) => (b.session.lastActiveAt ?? 0) - (a.session.lastActiveAt ?? 0));
}
