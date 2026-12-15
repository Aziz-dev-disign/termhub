import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { EventChannel, InvokeChannel, type TermHubApi } from '@termhub/shared';
import { SessionNotFoundError } from '@termhub/terminal-engine';
import type { Logger } from '../logger';
import type { AppContext } from '../services/app-context';
import type { InspectorService } from '../services/inspector-service';
import { registerInspectorHandlers } from './inspector';
import { createIpcRegistrar, type IpcMainLike } from './ipc-helper';
import { toIpcFailure } from './error-mapping';
import type { MainIpcRegistrar } from './index';

type Listener = (event: unknown, ...args: unknown[]) => unknown;
type Result = { ok: boolean; data?: unknown; error?: { code: string; message: string } };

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

const SID = '6f1c2a3e-0000-4000-8000-000000000001';
const SNAPSHOT = { sessionId: SID, checkedAt: 1 };

function setup(trusted = true) {
  const handlers = new Map<string, Listener>();
  const onHandlers = new Map<string, Listener>();
  const ipcMain: IpcMainLike<unknown, unknown> = {
    handle: (channel, listener) => void handlers.set(channel, listener),
    on: (channel, listener) => void onHandlers.set(channel, listener),
  };
  const logger: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const ipc = createIpcRegistrar({ ipcMain, isTrustedSender: () => trusted, logger });
  const service = { snapshot: vi.fn(async (_req: unknown) => SNAPSHOT) };
  registerInspectorHandlers(ipc as unknown as MainIpcRegistrar, { inspector: service as unknown as InspectorService } as AppContext);
  const invoke = (channel: string, payload: unknown) => handlers.get(channel)!({ sender: { id: 1 } }, payload) as Promise<Result>;
  return { service, invoke, handlers, onHandlers };
}

describe('inspector IPC', () => {
  it('registers exactly one channel, inspector:snapshot, and no send channel', () => {
    const { handlers, onHandlers } = setup();
    expect([...handlers.keys()]).toEqual(['inspector:snapshot']);
    expect(onHandlers.size).toBe(0);
  });

  it.each([[{ sessionId: SID }], [{ sessionId: SID, refresh: true }], [{ sessionId: SID, refresh: false }]])(
    'routes the valid request %j to the service',
    async (req) => {
      const { service, invoke } = setup();
      await expect(invoke(InvokeChannel.InspectorSnapshot, req)).resolves.toEqual({ ok: true, data: SNAPSHOT });
      expect(service.snapshot).toHaveBeenCalledWith(req);
    },
  );

  it.each([
    [{}],
    [{ refresh: true }],
    [{ sessionId: 'not-a-uuid' }],
    [{ sessionId: '' }],
    [{ sessionId: 42 }],
    [{ sessionId: [SID] }],
    [{ sessionId: null }],
    [{ sessionId: SID, refresh: 'true' }],
    [{ sessionId: SID, refresh: 1 }],
    [{ sessionId: SID, refresh: null }],
    [{ sessionId: SID, path: '/Users/me' }],
    [{ sessionId: SID, command: 'rm -rf /' }],
    [{ sessionId: SID, tmuxSessionName: 'termhub-abc' }],
    [{ sessionId: SID, cwd: '/tmp' }],
    [{ sessionId: SID, extra: true }],
    [{ sessionId: '../../etc/passwd' }],
    [{ sessionId: `${SID}; kill-server` }],
    [{ sessionId: SID.toUpperCase().replace(/-/g, '') }],
    [null],
    [SID],
    [[SID]],
    [undefined],
  ])('rejects %j with VALIDATION_ERROR (never reaching the service)', async (payload) => {
    const { service, invoke } = setup();
    expect(await invoke(InvokeChannel.InspectorSnapshot, payload)).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    expect(service.snapshot).not.toHaveBeenCalled();
  });

  it('rejects an untrusted sender', async () => {
    const { service, invoke } = setup(false);
    expect(await invoke(InvokeChannel.InspectorSnapshot, { sessionId: SID })).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN_SENDER' },
    });
    expect(service.snapshot).not.toHaveBeenCalled();
  });

  it('maps an unknown session to SESSION_NOT_FOUND and unknown errors to a generic INTERNAL_ERROR', async () => {
    const { service, invoke } = setup();
    service.snapshot.mockRejectedValueOnce(new SessionNotFoundError('This session no longer exists.'));
    expect(await invoke(InvokeChannel.InspectorSnapshot, { sessionId: SID })).toMatchObject({
      ok: false,
      error: { code: 'SESSION_NOT_FOUND' },
    });
    service.snapshot.mockRejectedValueOnce(new Error('spawn /Users/me/bin/tmux at stack'));
    expect(await invoke(InvokeChannel.InspectorSnapshot, { sessionId: SID })).toEqual({
      ok: false,
      error: { code: 'INTERNAL_ERROR', message: 'Internal error' },
    });
    expect(toIpcFailure(new SessionNotFoundError('x'))).toMatchObject({ ok: false, error: { code: 'SESSION_NOT_FOUND' } });
  });
});

describe('inspector security surface (read-only)', () => {
  const invokeValues = Object.values(InvokeChannel) as string[];
  const eventValues = Object.values(EventChannel) as string[];

  it('the only inspector:* channel of the contract is inspector:snapshot', () => {
    expect(invokeValues.filter((channel) => channel.startsWith('inspector:'))).toEqual(['inspector:snapshot']);
    expect(eventValues.filter((channel) => channel.startsWith('inspector:'))).toEqual([]);
  });

  it('no inspector channel writes, types, stops or opens anything', () => {
    const forbidden = /exec|run|insert|write|open|paste|type|send|launch|kill|stop|restart|delete|rename/i;
    const channels = [...invokeValues, ...eventValues].filter((channel) => /^inspector[:-]/i.test(channel));
    expect(channels.length).toBeGreaterThan(0);
    for (const channel of channels) expect(channel).not.toMatch(forbidden);
  });

  it('the preload exposes inspector.snapshot only, invoking inspector:snapshot with the request alone', async () => {
    await import('../../preload/index');
    const api = exposed.api!;
    expect(Object.keys(api.inspector)).toEqual(['snapshot']);
    const req = { sessionId: SID, refresh: true };
    await api.inspector.snapshot(req);
    expect(rendererInvoke).toHaveBeenLastCalledWith('inspector:snapshot', req);
  });

  it('the preload source wires the inspector namespace to InspectorSnapshot only', () => {
    const source = readFileSync(join(__dirname, '../../preload/index.ts'), 'utf8');
    const block = /\n {2}inspector: \{([\s\S]*?)\n {2}\},/.exec(source)?.[1] ?? '';
    expect(block).toContain('InvokeChannel.InspectorSnapshot');
    expect(block.match(/ipcRenderer\.\w+/g)).toEqual(['ipcRenderer.invoke']);
  });
});
