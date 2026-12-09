import { describe, expect, it, vi } from 'vitest';
import { InvokeChannel } from '@termhub/shared';
import type { Logger } from '../logger';
import type { AppContext } from '../services/app-context';
import { DatabaseUnavailableError } from '../services/errors';
import { createIpcRegistrar, type IpcMainLike } from './ipc-helper';
import type { MainIpcRegistrar } from './index';
import { registerWorkspacePreferencesHandlers } from './workspace-preferences';

type Listener = (event: unknown, ...args: unknown[]) => unknown;

const PREFS = {
  openSessionIn: 'new-tab',
  liveTabs: 6,
  defaultAgent: 'shell',
  enabledAgents: { 'claude-code': true, codex: true },
};

function setup(options: { trusted?: boolean } = {}) {
  const handlers = new Map<string, Listener>();
  const ipcMain: IpcMainLike<unknown, unknown> = {
    handle: (channel, listener) => void handlers.set(channel, listener),
    on: () => undefined,
  };
  const logger: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const ipc = createIpcRegistrar({ ipcMain, isTrustedSender: () => options.trusted ?? true, logger });
  const workspacePreferences = { get: vi.fn(() => PREFS), set: vi.fn(() => PREFS) };
  registerWorkspacePreferencesHandlers(ipc as unknown as MainIpcRegistrar, {
    workspacePreferences,
  } as unknown as AppContext);
  const invoke = (channel: string, ...payload: unknown[]) => handlers.get(channel)!({ sender: { id: 1 } }, ...payload);
  return { workspacePreferences, invoke, handlers };
}

describe('workspace-preferences:* IPC', () => {
  it('registers the 2 channels of the contract', () => {
    const { handlers } = setup();
    expect([...handlers.keys()].sort()).toEqual(
      Object.values(InvokeChannel)
        .filter((c) => c.startsWith('workspace-preferences:'))
        .sort(),
    );
    expect(handlers.size).toBe(2);
  });

  it('get takes no payload', async () => {
    const { workspacePreferences, invoke } = setup();
    await expect(invoke(InvokeChannel.WorkspacePreferencesGet)).resolves.toEqual({ ok: true, data: PREFS });
    expect(workspacePreferences.get).toHaveBeenCalled();
  });

  it.each([
    [{ patch: {} }],
    [{ patch: { openSessionIn: 'current-pane' } }],
    [{ patch: { liveTabs: 1 } }],
    [{ patch: { liveTabs: 6 } }],
    [{ patch: { defaultAgent: 'codex' } }],
    [{ patch: { enabledAgents: { codex: false } } }],
    [
      {
        patch: {
          openSessionIn: 'new-tab',
          liveTabs: 3,
          defaultAgent: 'claude-code',
          enabledAgents: { 'claude-code': false, codex: true },
        },
      },
    ],
  ])('set forwards a valid payload %j', async (payload) => {
    const { workspacePreferences, invoke } = setup();
    await expect(invoke(InvokeChannel.WorkspacePreferencesSet, payload)).resolves.toEqual({ ok: true, data: PREFS });
    expect(workspacePreferences.set).toHaveBeenCalledWith(payload);
  });

  it.each([
    ['missing patch', {}],
    ['extra key', { patch: {}, confirm: true }],
    ['unknown field', { patch: { executablePath: '/bin/sh' } }],
    ['openSessionIn not in enum', { patch: { openSessionIn: 'new-window' } }],
    ['liveTabs 0', { patch: { liveTabs: 0 } }],
    ['liveTabs 7', { patch: { liveTabs: 7 } }],
    ['liveTabs fractional', { patch: { liveTabs: 2.5 } }],
    ['liveTabs string', { patch: { liveTabs: '3' } }],
    ['defaultAgent unknown', { patch: { defaultAgent: 'gemini' } }],
    ['shell cannot be disabled', { patch: { enabledAgents: { shell: false } } }],
    ['unknown agent', { patch: { enabledAgents: { gemini: true } } }],
    ['enabled not a boolean', { patch: { enabledAgents: { codex: 'no' } } }],
    ['not an object', 'liveTabs=3'],
  ])('set: %s -> VALIDATION_ERROR, service never called', async (_label, payload) => {
    const { workspacePreferences, invoke } = setup();
    await expect(invoke(InvokeChannel.WorkspacePreferencesSet, payload)).resolves.toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_ERROR' },
    });
    expect(workspacePreferences.set).not.toHaveBeenCalled();
  });

  it('set without a database -> DATABASE_UNAVAILABLE', async () => {
    const { workspacePreferences, invoke } = setup();
    workspacePreferences.set.mockImplementation(() => {
      throw new DatabaseUnavailableError();
    });
    await expect(invoke(InvokeChannel.WorkspacePreferencesSet, { patch: { liveTabs: 2 } })).resolves.toMatchObject({
      ok: false,
      error: { code: 'DATABASE_UNAVAILABLE' },
    });
  });

  it('untrusted sender -> FORBIDDEN_SENDER for every channel, nothing called', async () => {
    const { workspacePreferences, invoke, handlers } = setup({ trusted: false });
    for (const channel of handlers.keys()) {
      await expect(invoke(channel, { patch: {} })).resolves.toMatchObject({ ok: false, error: { code: 'FORBIDDEN_SENDER' } });
    }
    expect(workspacePreferences.get).not.toHaveBeenCalled();
    expect(workspacePreferences.set).not.toHaveBeenCalled();
  });
});
