import type { Project, TermHubSession } from '@termhub/shared';
import { describe, expect, it } from 'vitest';

import { activeClaudeSessions, buildProjectOverviews } from './home-overview';

function project(overrides: Partial<Project> = {}): Project {
  return {
    id: 'p1',
    name: 'Project One',
    path: '/work/p1',
    color: null,
    icon: null,
    isFavorite: false,
    sortOrder: 0,
    createdAt: 0,
    updatedAt: 0,
    availability: 'available',
    sessionCount: 0,
    liveSessionCount: 0,
    ...overrides,
  };
}

function session(overrides: Partial<TermHubSession> = {}): TermHubSession {
  return {
    id: 's1',
    projectId: 'p1',
    name: 'Shell 1',
    agentType: 'shell',
    workingDirectory: '/work/p1',
    tmuxSessionName: 'termhub_s1',
    status: 'running',
    startup: { mode: 'shell' },
    startupUnreadable: false,
    externalSessionId: null,
    createdAt: 0,
    updatedAt: 0,
    lastActiveAt: null,
    ...overrides,
  };
}

describe('buildProjectOverviews', () => {
  it('counts sessions by status, per project, and ignores other projects', () => {
    const projects = [project({ id: 'p1' }), project({ id: 'p2', name: 'Project Two' })];
    const sessions = [
      session({ id: 's1', projectId: 'p1', status: 'running' }),
      session({ id: 's2', projectId: 'p1', status: 'error' }),
      session({ id: 's3', projectId: 'p2', status: 'detached' }),
    ];

    const result = buildProjectOverviews(projects, sessions);
    expect(result).toHaveLength(2);

    expect(result[0]?.sessionsByStatus).toEqual({ running: 1, detached: 0, process_exited: 0, recovery_required: 0, error: 1 });
    expect(result[1]?.sessionsByStatus).toEqual({ running: 0, detached: 1, process_exited: 0, recovery_required: 0, error: 0 });
  });

  it('lists active agents only for live sessions (running/detached), never exited/error/recovery', () => {
    const projects = [project()];
    const sessions = [
      session({ id: 's1', agentType: 'claude-code', status: 'running' }),
      session({ id: 's2', agentType: 'codex', status: 'process_exited' }),
      session({ id: 's3', agentType: 'shell', status: 'detached' }),
    ];

    const overview = buildProjectOverviews(projects, sessions)[0];

    expect(overview?.activeAgents.slice().sort()).toEqual(['claude-code', 'shell']);
  });

  it('reports the latest lastActiveAt among the project sessions, or null if none have one', () => {
    const projects = [project()];
    const withDates = buildProjectOverviews(projects, [
      session({ id: 's1', lastActiveAt: 100 }),
      session({ id: 's2', lastActiveAt: 300 }),
      session({ id: 's3', lastActiveAt: 200 }),
    ]);
    expect(withDates[0]?.lastActiveAt).toBe(300);

    const withNone = buildProjectOverviews(projects, [session({ id: 's1', lastActiveAt: null })]);
    expect(withNone[0]?.lastActiveAt).toBeNull();
  });

  it('a project with no sessions gets all-zero counts, no active agents, null lastActiveAt', () => {
    const overview = buildProjectOverviews([project()], [])[0];
    expect(overview?.sessionsByStatus).toEqual({ running: 0, detached: 0, process_exited: 0, recovery_required: 0, error: 0 });
    expect(overview?.activeAgents).toEqual([]);
    expect(overview?.lastActiveAt).toBeNull();
    expect(overview?.primaryClaudeSessionId).toBeNull();
  });

  it('primaryClaudeSessionId is the most recently active LIVE claude-code session, ignoring exited/error ones', () => {
    const projects = [project()];
    const overview = buildProjectOverviews(projects, [
      session({ id: 's1', agentType: 'claude-code', status: 'running', lastActiveAt: 100 }),
      session({ id: 's2', agentType: 'claude-code', status: 'detached', lastActiveAt: 300 }),
      session({ id: 's3', agentType: 'claude-code', status: 'process_exited', lastActiveAt: 500 }),
      session({ id: 's4', agentType: 'codex', status: 'running', lastActiveAt: 400 }),
    ])[0];
    expect(overview?.primaryClaudeSessionId).toBe('s2');
  });
});

describe('activeClaudeSessions', () => {
  it('keeps only live claude-code sessions, across every project, newest first', () => {
    const projects = [project({ id: 'p1', name: 'Alpha' }), project({ id: 'p2', name: 'Beta' })];
    const sessions = [
      session({ id: 's1', projectId: 'p1', agentType: 'claude-code', status: 'running', lastActiveAt: 100 }),
      session({ id: 's2', projectId: 'p2', agentType: 'claude-code', status: 'detached', lastActiveAt: 300 }),
      session({ id: 's3', projectId: 'p1', agentType: 'codex', status: 'running', lastActiveAt: 400 }),
      session({ id: 's4', projectId: 'p1', agentType: 'claude-code', status: 'process_exited', lastActiveAt: 500 }),
    ];

    const result = activeClaudeSessions(projects, sessions, 'Unknown project');

    expect(result.map((r) => r.session.id)).toEqual(['s2', 's1']);
    expect(result[0]?.projectName).toBe('Beta');
  });

  it('falls back to "Unknown project" for a session whose project is not in the list', () => {
    const result = activeClaudeSessions([], [session({ id: 's1', projectId: 'ghost', agentType: 'claude-code', status: 'running' })], 'Unknown project');
    expect(result[0]?.projectName).toBe('Unknown project');
  });
});
