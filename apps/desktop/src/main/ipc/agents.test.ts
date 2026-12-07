import { describe, expect, it, vi } from 'vitest';
import { InvokeChannel } from '@termhub/shared';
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
  registerAgentHandlers(ipc as unknown as MainIpcRegistrar, { agents: agents as unknown as AgentService } as AppContext);
  const invoke = (channel: string, ...payload: unknown[]) => handlers.get(channel)!({ sender: { id: 1 } }, ...payload);
  return { agents, invoke, handlers };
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
    const { agents, invoke, handlers } = setup(false);
    expect(handlers.size).toBe(2);
    for (const channel of handlers.keys()) {
      await expect(invoke(channel, { agentType: 'codex' })).resolves.toMatchObject({ ok: false, error: { code: 'FORBIDDEN_SENDER' } });
    }
    expect(agents.list).not.toHaveBeenCalled();
    expect(agents.openDocs).not.toHaveBeenCalled();
  });
});
