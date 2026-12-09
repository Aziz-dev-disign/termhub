import type { Project, TermHubSession } from '@termhub/shared';
import { describe, expect, it } from 'vitest';

import { MESSAGES } from './i18n/messages';

import {
  classifyRestartError,
  interruptedSessions,
  isWithin,
  lastActiveLabel,
  PLAIN_SHELL_RESTART,
  planGroupedRestart,
  startupSummary,
  summarizeOutcomes,
} from './recovery';

function session(over: Partial<TermHubSession> = {}): TermHubSession {
  return {
    id: 's1',
    projectId: 'p1',
    name: 'Shell 1',
    agentType: 'shell',
    workingDirectory: '/work/app',
    tmuxSessionName: 'termhub_x',
    status: 'recovery_required',
    startup: { mode: 'shell' },
    startupUnreadable: false,
    externalSessionId: null,
    createdAt: 1,
    updatedAt: 1,
    lastActiveAt: 100,
    ...over,
  };
}

type ProjectLite = Pick<Project, 'id' | 'path' | 'availability'>;
const available: ProjectLite = { id: 'p1', path: '/work/app', availability: 'available' };

describe('interruptedSessions', () => {
  it('keeps only recovery_required sessions, most recently active first', () => {
    const list = [
      session({ id: 'a', lastActiveAt: 10 }),
      session({ id: 'live', status: 'detached' }),
      session({ id: 'exited', status: 'process_exited' }),
      session({ id: 'err', status: 'error' }),
      session({ id: 'b', lastActiveAt: 50 }),
      session({ id: 'never', lastActiveAt: null, updatedAt: 5 }),
    ];
    expect(interruptedSessions(list).map((s) => s.id)).toEqual(['b', 'a', 'never']);
  });
});

describe('isWithin', () => {
  it('matches the root itself and its descendants only', () => {
    expect(isWithin('/a/b', '/a/b')).toBe(true);
    expect(isWithin('/a/b/c', '/a/b')).toBe(true);
    expect(isWithin('/a/b/c', '/a/b/')).toBe(true);
    expect(isWithin('/a/bc', '/a/b')).toBe(false);
    expect(isWithin('/x', '/a/b')).toBe(false);
  });
});

describe('planGroupedRestart', () => {
  it('restarts every interrupted session whose project folder is available', () => {
    const plan = planGroupedRestart([session({ id: 'a' }), session({ id: 'live', status: 'running' })], [available]);
    expect(plan).toEqual([{ session: expect.objectContaining({ id: 'a' }), action: 'restart' }]);
  });

  it('skips sessions whose working directory lies inside a missing or inaccessible project folder', () => {
    const plan = planGroupedRestart(
      [
        session({ id: 'missing', projectId: 'p2', workingDirectory: '/gone/sub' }),
        session({ id: 'denied', projectId: 'p3', workingDirectory: '/denied' }),
        // Working directory outside the missing project folder: Main decides at restart time.
        session({ id: 'outside', projectId: 'p2', workingDirectory: '/elsewhere' }),
        session({ id: 'ok' }),
      ],
      [
        available,
        { id: 'p2', path: '/gone', availability: 'missing' },
        { id: 'p3', path: '/denied', availability: 'inaccessible' },
      ],
    );
    expect(plan.map((p) => [p.session.id, p.action, p.action === 'skip' ? p.reason : null])).toEqual([
      ['missing', 'skip', 'working-directory-missing'],
      ['denied', 'skip', 'working-directory-missing'],
      ['outside', 'restart', null],
      ['ok', 'restart', null],
    ]);
  });

  it('plans unknown projects as restart (Main validates the directory)', () => {
    expect(planGroupedRestart([session({ projectId: 'unknown' })], [])[0]?.action).toBe('restart');
  });
});

describe('PLAIN_SHELL_RESTART', () => {
  it('never runs the startup command nor an agent', () => {
    expect(PLAIN_SHELL_RESTART).toEqual({ runStartupCommand: false, agentAction: 'none' });
  });
});

describe('classifyRestartError / summarizeOutcomes', () => {
  it('maps expected refusals to skipped and anything else to failed', () => {
    expect(classifyRestartError('WORKING_DIRECTORY_INVALID')).toBe('working-directory-missing');
    expect(classifyRestartError('SESSION_IS_LIVE')).toBe('already-running');
    expect(classifyRestartError('SESSION_RECORD_NOT_FOUND')).toBe('session-gone');
    expect(classifyRestartError('TMUX_NOT_FOUND')).toBeNull();
    expect(classifyRestartError('INTERNAL_ERROR')).toBeNull();
  });

  it('counts outcomes', () => {
    expect(
      summarizeOutcomes([
        { sessionId: 'a', name: 'A', outcome: 'restarted' },
        { sessionId: 'b', name: 'B', outcome: 'restarted' },
        { sessionId: 'c', name: 'C', outcome: 'skipped', reason: 'working-directory-missing' },
        { sessionId: 'd', name: 'D', outcome: 'failed', code: 'INTERNAL_ERROR', message: 'x' },
      ]),
    ).toEqual({ restarted: 2, skipped: 1, failed: 1 });
  });
});

const en = MESSAGES.en.recovery;
const fr = MESSAGES.fr.recovery;

describe('startupSummary', () => {
  it('describes the previous startup without guessing', () => {
    expect(startupSummary(session(), en)).toBe('Login shell');
    expect(startupSummary(session({ startup: { mode: 'command', command: 'npm run dev' } }), en)).toBe('npm run dev');
    expect(startupSummary(session({ agentType: 'claude-code' }), en)).toBe('Claude Code');
    expect(startupSummary(session({ startupUnreadable: true }), en)).toBe('Startup settings unreadable');
  });

  it('translates its own words, never the command or the agent name', () => {
    expect(startupSummary(session(), fr)).toBe('Shell de connexion');
    expect(startupSummary(session({ startup: { mode: 'command', command: 'npm run dev' } }), fr)).toBe('npm run dev');
    expect(startupSummary(session({ agentType: 'claude-code' }), fr)).toBe('Claude Code');
  });
});

describe('lastActiveLabel', () => {
  it('is relative when recent', () => {
    const now = 10 * 3_600_000;
    expect(lastActiveLabel(null, now, en, 'en')).toBe('Never active');
    expect(lastActiveLabel(now - 10_000, now, en, 'en')).toBe('just now');
    expect(lastActiveLabel(now - 5 * 60_000, now, en, 'en')).toBe('5 min ago');
    expect(lastActiveLabel(now - 3 * 3_600_000, now, en, 'en')).toBe('3 h ago');
  });

  it('is translated in French', () => {
    const now = 10 * 3_600_000;
    expect(lastActiveLabel(null, now, fr, 'fr')).toBe('Jamais active');
    expect(lastActiveLabel(now - 10_000, now, fr, 'fr')).toBe("à l'instant");
    expect(lastActiveLabel(now - 5 * 60_000, now, fr, 'fr')).toBe('il y a 5 min');
    expect(lastActiveLabel(now - 3 * 3_600_000, now, fr, 'fr')).toBe('il y a 3 h');
  });
});
