import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { EventChannel, InvokeChannel, type TermHubApi } from '@termhub/shared';
import type { Logger } from '../logger';
import type { AppContext } from '../services/app-context';
import type { CommandsService } from '../services/commands-service';
import { CommandsListFailedError, COMMANDS_LIST_FAILED_MESSAGE } from '../services/errors';
import { registerCommandsHandlers } from './commands';
import { createIpcRegistrar, type IpcMainLike } from './ipc-helper';
import type { MainIpcRegistrar } from './index';

type Listener = (event: unknown, ...args: unknown[]) => unknown;
type Result = { ok: boolean; data?: unknown; error?: { code: string; message: string } };

// Preload under test (second describe): electron is mocked, the real module is loaded.
const exposed: { api?: TermHubApi } = {};
const rendererInvoke = vi.fn(async () => ({ ok: true, data: undefined }));
vi.mock('electron', () => ({
  contextBridge: {
    exposeInMainWorld: (key: string, api: TermHubApi) => {
      if (key === 'termhub') exposed.api = api;
    },
  },
  ipcRenderer: { invoke: rendererInvoke, send: vi.fn(), on: vi.fn(), removeListener: vi.fn() },
}));

const LISTING = {
  agent: 'codex',
  installation: { status: 'missing', version: null, path: null },
  meta: { agent: 'codex', verifiedOn: '2026-12-15', localVersionAtVerification: null, docs: [] },
  help: { state: 'unavailable', options: 0, subcommands: 0 },
  versionDrift: true,
  entries: [],
  checkedAt: 1,
};

function setup(trusted = true) {
  const handlers = new Map<string, Listener>();
  const onHandlers = new Map<string, Listener>();
  const ipcMain: IpcMainLike<unknown, unknown> = {
    handle: (channel, listener) => void handlers.set(channel, listener),
    on: (channel, listener) => void onHandlers.set(channel, listener),
  };
  const logger: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const ipc = createIpcRegistrar({ ipcMain, isTrustedSender: () => trusted, logger });
  const service = { list: vi.fn(async () => LISTING) };
  registerCommandsHandlers(ipc as unknown as MainIpcRegistrar, { commands: service as unknown as CommandsService } as AppContext);
  const invoke = (channel: string, payload: unknown) =>
    handlers.get(channel)!({ sender: { id: 1 } }, payload) as Promise<Result>;
  return { service, invoke, handlers, onHandlers };
}

describe('commands IPC', () => {
  it('registers exactly one channel, commands:list, and no send channel', () => {
    const { handlers, onHandlers } = setup();
    expect([...handlers.keys()]).toEqual(['commands:list']);
    expect(onHandlers.size).toBe(0);
  });

  it.each([
    [{ agent: 'claude-code' }],
    [{ agent: 'codex' }],
    [{ agent: 'codex', refresh: true }],
    [{ agent: 'claude-code', refresh: false }],
  ])('routes the valid request %j to the service', async (req) => {
    const { service, invoke } = setup();
    await expect(invoke(InvokeChannel.CommandsList, req)).resolves.toEqual({ ok: true, data: LISTING });
    expect(service.list).toHaveBeenCalledWith(req);
  });

  it.each([
    [{ agent: 'gemini' }],
    [{ agent: 'termhub' }],
    [{ agent: 'shell' }],
    [{ agent: 'Claude-Code' }],
    [{ agent: '/opt/homebrew/bin/claude' }],
    [{ agent: '../../bin/codex' }],
    [{ agent: 'codex', path: '/Users/me/.codex' }],
    [{ agent: 'codex', command: 'codex exec rm -rf /' }],
    [{ agent: 'codex', url: 'https://example.com' }],
    [{ agent: 'codex', cwd: '/tmp' }],
    [{ agent: 'codex', refresh: 'true' }],
    [{ agent: 'codex', refresh: 1 }],
    [{ agent: 'codex', refresh: null }],
    [{ agent: ['codex'] }],
    [{}],
    [{ refresh: true }],
    [null],
    ['codex'],
    [undefined],
  ])('rejects %j with VALIDATION_ERROR (never reaching the service)', async (payload) => {
    const { service, invoke } = setup();
    expect(await invoke(InvokeChannel.CommandsList, payload)).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_ERROR' },
    });
    expect(service.list).not.toHaveBeenCalled();
  });

  it('rejects an untrusted sender', async () => {
    const { service, invoke } = setup(false);
    expect(await invoke(InvokeChannel.CommandsList, { agent: 'codex' })).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN_SENDER' },
    });
    expect(service.list).not.toHaveBeenCalled();
  });

  it('maps a service failure to a fixed, user-safe message; unknown errors to INTERNAL_ERROR', async () => {
    const { service, invoke } = setup();
    service.list.mockRejectedValueOnce(new CommandsListFailedError());
    expect(await invoke(InvokeChannel.CommandsList, { agent: 'codex' })).toEqual({
      ok: false,
      error: { code: 'INTERNAL_ERROR', message: COMMANDS_LIST_FAILED_MESSAGE },
    });
    service.list.mockRejectedValueOnce(new Error('spawn /Users/me/bin/codex at stack'));
    const result = await invoke(InvokeChannel.CommandsList, { agent: 'codex' });
    expect(result).toEqual({ ok: false, error: { code: 'INTERNAL_ERROR', message: 'Internal error' } });
  });
});

describe('commands security surface (read-only)', () => {
  const invokeValues = Object.values(InvokeChannel) as string[];
  const eventValues = Object.values(EventChannel) as string[];

  it('the only commands:* channel of the contract is commands:list', () => {
    expect(invokeValues.filter((channel) => channel.startsWith('commands:'))).toEqual(['commands:list']);
    expect(eventValues.filter((channel) => channel.startsWith('commands:'))).toEqual([]);
  });

  it('no command channel executes, runs, inserts, writes or opens anything', () => {
    const forbidden = /exec|run|insert|write|open|paste|type|send|launch/i;
    const commandChannels = [...invokeValues, ...eventValues].filter((channel) => /^commands?[:-]/i.test(channel));
    expect(commandChannels.length).toBeGreaterThan(0);
    for (const channel of commandChannels) expect(channel).not.toMatch(forbidden);
  });

  it('the preload exposes commands.list only, invoking commands:list with the request alone', async () => {
    await import('../../preload/index');
    const api = exposed.api!;
    expect(Object.keys(api.commands)).toEqual(['list']);
    const req = { agent: 'codex' as const, refresh: true };
    await api.commands.list(req);
    expect(rendererInvoke).toHaveBeenLastCalledWith('commands:list', req);
  });

  it('the preload source wires the commands namespace to CommandsList only', () => {
    const source = readFileSync(join(__dirname, '../../preload/index.ts'), 'utf8');
    const block = /\n {2}commands: \{([\s\S]*?)\n {2}\},/.exec(source)?.[1] ?? '';
    expect(block).toContain('InvokeChannel.CommandsList');
    expect(block.match(/ipcRenderer\.\w+/g)).toEqual(['ipcRenderer.invoke']);
  });
});
