import { describe, expect, it, vi } from 'vitest';
import type { AgentSessionRecord, SessionRecord, TermHubDatabase } from '@termhub/database';
import { SessionRecordNotFoundError } from './errors';
import { ClaudeUsageService } from './claude-usage-service';

const SID = '9c858901-8a57-4791-81fe-4c455b099bc9';

function setup(options: {
  databaseOpen?: boolean;
  session?: Partial<SessionRecord> | null;
  agentSession?: Partial<AgentSessionRecord> | null;
  readUsage?: (transcriptPath: string) => Promise<{ usedTokens: number } | null>;
}) {
  const session =
    options.session === null
      ? null
      : { id: SID, workingDirectory: '/projects/app', ...options.session };
  const agentSession =
    options.agentSession === null
      ? null
      : { id: 'a1', sessionId: SID, provider: 'claude-code', externalSessionId: 'conv-1', externalSessionIdMalformed: false, metadata: null, ...options.agentSession };
  const db = {
    sessions: { getById: (id: string) => (id === SID ? session : null) },
    agentSessions: { getBySession: (id: string) => (id === SID ? agentSession : null) },
  } as unknown as TermHubDatabase;
  const provider = { database: options.databaseOpen === false ? null : db };
  const readUsage = vi.fn(options.readUsage ?? (async () => ({ usedTokens: 1000 })));
  const service = new ClaudeUsageService({
    database: provider,
    now: () => 42,
    claudeProjectsDir: '/home/user/.claude/projects',
    readUsage,
  });
  return { service, readUsage };
}

describe('ClaudeUsageService', () => {
  it('returns available: false with reason not-claude-code when no agent-session row, or provider is not claude-code', async () => {
    const { service, readUsage } = setup({ agentSession: null });
    await expect(service.status({ sessionId: SID })).resolves.toEqual({
      available: false,
      reason: 'not-claude-code',
      checkedAt: 42,
    });
    expect(readUsage).not.toHaveBeenCalled();

    const { service: service2 } = setup({ agentSession: { provider: 'codex' } });
    await expect(service2.status({ sessionId: SID })).resolves.toMatchObject({ available: false, reason: 'not-claude-code' });
  });

  it('returns available: false with reason no-external-session when externalSessionId is null', async () => {
    const { service, readUsage } = setup({ agentSession: { externalSessionId: null } });
    await expect(service.status({ sessionId: SID })).resolves.toEqual({
      available: false,
      reason: 'no-external-session',
      checkedAt: 42,
    });
    expect(readUsage).not.toHaveBeenCalled();
  });

  it('builds the transcript path from the slugified working directory and the external id, under claudeProjectsDir', async () => {
    const { service, readUsage } = setup({});
    await service.status({ sessionId: SID });
    expect(readUsage).toHaveBeenCalledWith('/home/user/.claude/projects/-projects-app/conv-1.jsonl');
  });

  it('computes percent from usedTokens / 200000, capped at 100', async () => {
    const { service } = setup({ readUsage: async () => ({ usedTokens: 50_000 }) });
    await expect(service.status({ sessionId: SID })).resolves.toEqual({
      available: true,
      usedTokens: 50_000,
      contextWindow: 200_000,
      percent: 25,
      checkedAt: 42,
    });

    const { service: overflowing } = setup({ readUsage: async () => ({ usedTokens: 999_999 }) });
    await expect(overflowing.status({ sessionId: SID })).resolves.toMatchObject({ percent: 100 });
  });

  it('returns available: false with reason not-found when the transcript reader returns null', async () => {
    const { service } = setup({ readUsage: async () => null });
    await expect(service.status({ sessionId: SID })).resolves.toEqual({
      available: false,
      reason: 'not-found',
      checkedAt: 42,
    });
  });

  it('returns available: false with reason error when the transcript reader throws', async () => {
    const { service } = setup({
      readUsage: async () => {
        throw new Error('boom');
      },
    });
    await expect(service.status({ sessionId: SID })).resolves.toEqual({
      available: false,
      reason: 'error',
      checkedAt: 42,
    });
  });

  it('throws SessionRecordNotFoundError for an unknown sessionId', async () => {
    const { service } = setup({ session: null });
    await expect(service.status({ sessionId: SID })).rejects.toBeInstanceOf(SessionRecordNotFoundError);
  });
});
