import { describe, expect, it, vi } from 'vitest';
import { InvokeChannel, type ClaudeUsageStatus } from '@termhub/shared';
import { AgentUnavailableError } from '@termhub/agents';
import type { Logger } from '../logger';
import type { AgentService } from '../services/agent-service';
import type { AppContext } from '../services/app-context';
import { fakeInfo } from '../services/agent-fakes.test-helper';
import { registerAgentHandlers } from './agents';
import { createIpcRegistrar, type IpcMainLike } from './ipc-helper';
import type { MainIpcRegistrar } from './index';

type Listener = (event: unknown, ...args: unknown[]) => unknown;

function setup(trusted = true) {
  const handlers = new Map<string, Listener>();
  const ipcMain: IpcMainLike<unknown, unknown> = {
    handle: (channel, listener) => void handlers.set(channel, listener),
    on: () => undefined,
  };
  const logger: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const ipc = createIpcRegistrar({ ipcMain, isTrustedSender: () => trusted, logger });
  const agents = {
    list: vi.fn(async () => [fakeInfo('claude-code')]),
    openDocs: vi.fn(async () => undefined),
  };
  const claudeUsage = {
    status: vi.fn(async (): Promise<ClaudeUsageStatus> => ({ available: false, reason: 'not-claude-code', checkedAt: 0 })),
  };
  registerAgentHandlers(ipc as unknown as MainIpcRegistrar, {
    agents: agents as unknown as AgentService,
    claudeUsage,
  } as unknown as AppContext);
  const invoke = (channel: string, ...payload: unknown[]) => handlers.get(channel)!({ sender: { id: 1 } }, ...payload);
  return { agents, claudeUsage, invoke, handlers };
}

describe('agents:* IPC', () => {
  it('agents:list: no payload / refresh flag', async () => {
    const { agents, invoke } = setup();
    await expect(invoke(InvokeChannel.AgentsList)).resolves.toMatchObject({ ok: true, data: [{ agentType: 'claude-code' }] });
    expect(agents.list).toHaveBeenLastCalledWith({ refresh: false });
    await invoke(InvokeChannel.AgentsList, { refresh: true });
    expect(agents.list).toHaveBeenLastCalledWith({ refresh: true });
    await invoke(InvokeChannel.AgentsList, {});
    expect(agents.list).toHaveBeenLastCalledWith({ refresh: false });
  });

  it.each([
    ['list: refresh not boolean', InvokeChannel.AgentsList, { refresh: 'yes' }],
    ['list: not an object', InvokeChannel.AgentsList, 'refresh'],
    ['open-docs: missing payload', InvokeChannel.AgentsOpenDocs, undefined],
    ['open-docs: unknown agent', InvokeChannel.AgentsOpenDocs, { agentType: 'gemini' }],
    ['open-docs: URL from the renderer', InvokeChannel.AgentsOpenDocs, { url: 'https://evil.example' }],
  ])('%s -> VALIDATION_ERROR, service never called', async (_label, channel, payload) => {
    const { agents, invoke } = setup();
    await expect(invoke(channel, payload)).resolves.toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    expect(agents.list).not.toHaveBeenCalled();
    expect(agents.openDocs).not.toHaveBeenCalled();
  });

  it('open-docs refuses a renderer-supplied URL (strict schema, Phase 9) and forwards only the agent type', async () => {
    const { agents, invoke } = setup();
    await expect(
      invoke(InvokeChannel.AgentsOpenDocs, { agentType: 'codex', url: 'https://evil.example' }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    expect(agents.openDocs).not.toHaveBeenCalled();
    await expect(invoke(InvokeChannel.AgentsOpenDocs, { agentType: 'codex' })).resolves.toEqual({
      ok: true,
      data: undefined,
    });
    expect(agents.openDocs).toHaveBeenCalledWith('codex');
  });

  it('maps agent errors', async () => {
    const { agents, invoke } = setup();
    agents.list.mockRejectedValueOnce(new AgentUnavailableError('Codex is not available.'));
    await expect(invoke(InvokeChannel.AgentsList)).resolves.toEqual({
      ok: false,
      error: { code: 'AGENT_UNAVAILABLE', message: 'Codex is not available.' },
    });
  });

  it('untrusted sender -> FORBIDDEN_SENDER, service never called', async () => {
    const { agents, claudeUsage, invoke, handlers } = setup(false);
    expect(handlers.size).toBe(3);
    for (const channel of handlers.keys()) {
      await expect(invoke(channel, { agentType: 'codex' })).resolves.toMatchObject({ ok: false, error: { code: 'FORBIDDEN_SENDER' } });
    }
    expect(agents.list).not.toHaveBeenCalled();
    expect(agents.openDocs).not.toHaveBeenCalled();
    expect(claudeUsage.status).not.toHaveBeenCalled();
  });
});

describe('agents:claude-usage IPC', () => {
  it('forwards a valid sessionId and returns the service result', async () => {
    const { claudeUsage, invoke } = setup();
    const sessionId = '123e4567-e89b-12d3-a456-426614174000';
    claudeUsage.status.mockResolvedValueOnce({
      available: true,
      usedTokens: 1000,
      contextWindow: 200_000,
      percent: 1,
      checkedAt: 1,
    });
    await expect(invoke(InvokeChannel.AgentsClaudeUsage, { sessionId })).resolves.toEqual({
      ok: true,
      data: { available: true, usedTokens: 1000, contextWindow: 200_000, percent: 1, checkedAt: 1 },
    });
    expect(claudeUsage.status).toHaveBeenCalledWith({ sessionId });
  });

  it.each([
    ['missing sessionId', undefined],
    ['sessionId not a uuid', { sessionId: 'not-a-uuid' }],
    ['unknown extra key', { sessionId: '123e4567-e89b-12d3-a456-426614174000', path: '/etc' }],
  ])('%s -> VALIDATION_ERROR, service never called', async (_label, payload) => {
    const { claudeUsage, invoke } = setup();
    await expect(invoke(InvokeChannel.AgentsClaudeUsage, payload)).resolves.toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_ERROR' },
    });
    expect(claudeUsage.status).not.toHaveBeenCalled();
  });
});
