import type { Project, TermHubSession } from '@termhub/shared';

import { AGENT_LABEL } from './session-status';

/**
 * Phase 8 — pure logic of the recovery panel (sessions interrupted when their
 * tmux server ended, e.g. after a Mac restart). Nothing here restarts
 * anything: it only decides what the UI lists and what an explicit grouped
 * "Restart all as plain shells" would do.
 */

/** Sessions lost with their tmux server, most recently active first. */
export function interruptedSessions(sessions: readonly TermHubSession[]): TermHubSession[] {
  return sessions
    .filter((s) => s.status === 'recovery_required')
    .sort((a, b) => (b.lastActiveAt ?? b.updatedAt) - (a.lastActiveAt ?? a.updatedAt) || a.createdAt - b.createdAt);
}

/** True when `dir` is `root` or lies inside it (plain path prefix, no filesystem access). */
export function isWithin(dir: string, root: string): boolean {
  const base = root.endsWith('/') ? root.slice(0, -1) : root;
  return dir === base || dir.startsWith(`${base}/`);
}

export type SkipReason = 'working-directory-missing' | 'already-running' | 'session-gone';

export type GroupedRestartPlanItem =
  | { session: TermHubSession; action: 'restart' }
  | { session: TermHubSession; action: 'skip'; reason: SkipReason };

/**
 * What "Restart all as plain shells" will do for each interrupted session.
 * A session is skipped up front when its working directory is known to be
 * unusable (it lies inside a project folder Main reported missing or
 * inaccessible). Other directories are checked by Main at restart time
 * (WORKING_DIRECTORY_INVALID is then reported as skipped too).
 */
export function planGroupedRestart(
  sessions: readonly TermHubSession[],
  projects: readonly Pick<Project, 'id' | 'path' | 'availability'>[],
): GroupedRestartPlanItem[] {
  const byId = new Map(projects.map((p) => [p.id, p]));
  return interruptedSessions(sessions).map((session) => {
    const project = byId.get(session.projectId);
    if (project && project.availability !== 'available' && isWithin(session.workingDirectory, project.path)) {
      return { session, action: 'skip', reason: 'working-directory-missing' };
    }
    return { session, action: 'restart' };
  });
}

/**
 * The exact request fields of a grouped restart: a login shell only. NEVER
 * the custom startup command, NEVER an agent (agentAction is ignored by Main
 * for shell sessions; sent anyway so the intent is explicit).
 */
export const PLAIN_SHELL_RESTART = { runStartupCommand: false, agentAction: 'none' } as const;

export type GroupedRestartOutcome =
  | { sessionId: string; name: string; outcome: 'restarted' }
  | { sessionId: string; name: string; outcome: 'skipped'; reason: SkipReason; message?: string }
  | { sessionId: string; name: string; outcome: 'failed'; code: string; message: string };

/** Maps a restart error to "skipped" (expected, nothing to do) or "failed". */
export function classifyRestartError(code: string): SkipReason | null {
  switch (code) {
    case 'WORKING_DIRECTORY_INVALID':
      return 'working-directory-missing';
    case 'SESSION_IS_LIVE':
      return 'already-running';
    case 'SESSION_RECORD_NOT_FOUND':
      return 'session-gone';
    default:
      return null;
  }
}

export const SKIP_REASON_LABEL: Record<SkipReason, string> = {
  'working-directory-missing': 'Working directory missing or not accessible',
  'already-running': 'Already running',
  'session-gone': 'Session no longer exists',
};

export interface GroupedRestartSummary {
  restarted: number;
  skipped: number;
  failed: number;
}

export function summarizeOutcomes(outcomes: readonly GroupedRestartOutcome[]): GroupedRestartSummary {
  const summary: GroupedRestartSummary = { restarted: 0, skipped: 0, failed: 0 };
  for (const o of outcomes) {
    if (o.outcome === 'restarted') summary.restarted += 1;
    else if (o.outcome === 'skipped') summary.skipped += 1;
    else summary.failed += 1;
  }
  return summary;
}

/** One-line description of what the session used to start (display only). */
export function startupSummary(session: Pick<TermHubSession, 'agentType' | 'startup' | 'startupUnreadable'>): string {
  if (session.startupUnreadable) return 'Startup settings unreadable';
  if (session.agentType !== 'shell') return AGENT_LABEL[session.agentType];
  return session.startup.mode === 'command' ? session.startup.command : 'Login shell';
}

/** "Last active" label: relative when recent, else a date. */
export function lastActiveLabel(epochMs: number | null, now: number): string {
  if (epochMs === null) return 'Never active';
  const minutes = Math.max(0, Math.floor((now - epochMs) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return new Date(epochMs).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
