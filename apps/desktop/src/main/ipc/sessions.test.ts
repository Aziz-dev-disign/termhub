import { describe, expect, it, vi } from 'vitest';
import { InvokeChannel } from '@termhub/shared';
import type { Logger } from '../logger';
import type { AppContext } from '../services/app-context';
import { SessionIsLiveError } from '../services/errors';
import type { SessionService } from '../services/session-service';
import type { WorkspaceService } from '../services/workspace-service';
import { createIpcRegistrar, type IpcMainLike } from './ipc-helper';
import type { MainIpcRegistrar } from './index';
import { registerSessionHandlers } from './sessions';
import { registerWorkspaceHandlers } from './workspace';

const ID = '3b241101-e2bb-4255-8caf-4136c566a962';
const PROJECT = '9f0c5a4e-1d2b-4c3d-8e9f-0a1b2c3d4e5f';
const SIZE = { cols: 80, rows: 24 };

type Listener = (event: unknown, ...args: unknown[]) => unknown;

function setup(trusted = true) {
  const handlers = new Map<string, Listener>();
  const ipcMain: IpcMainLike<unknown, unknown> = {
    handle: (channel, listener) => void handlers.set(channel, listener),
    on: () => undefined,
  };
  const logger: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const ipc = createIpcRegistrar({ ipcMain, isTrustedSender: () => trusted, logger });
  const sessions = {
    list: vi.fn(async () => ({ sessions: [], unlinked: [], reconciled: true, databaseAvailable: true })),
    create: vi.fn(async () => ({ id: ID })),
    rename: vi.fn(async () => ({ id: ID })),
    stop: vi.fn(async () => ({ id: ID })),
    restart: vi.fn(async () => ({ id: ID })),
    delete: vi.fn(async () => undefined),
    adopt: vi.fn(async () => ({ id: ID })),
  };
  const workspace = { get: vi.fn(), selectProject: vi.fn(), selectSession: vi.fn(() => ({ activeSessionId: ID })) };
  const ctx = {
    sessions: sessions as unknown as SessionService,
    workspace: workspace as unknown as WorkspaceService,
  } as AppContext;
  registerSessionHandlers(ipc as unknown as MainIpcRegistrar, ctx);
  registerWorkspaceHandlers(ipc as unknown as MainIpcRegistrar, ctx);
  const invoke = (channel: string, payload?: unknown) => handlers.get(channel)!({ sender: { id: 1 } }, payload);
  return { sessions, workspace, invoke, handlers };
}

const validCreate = { projectId: PROJECT, agentType: 'shell', startup: { mode: 'shell' }, ...SIZE };

describe('sessions:* validation', () => {
  it.each([
    ['create: bad project id', InvokeChannel.SessionsCreate, { ...validCreate, projectId: 'nope' }],
    ['create: agent without agentLaunch', InvokeChannel.SessionsCreate, { ...validCreate, agentType: 'claude-code' }],
    ['create: codex without agentLaunch', InvokeChannel.SessionsCreate, { ...validCreate, agentType: 'codex' }],
    ['create: shell with agentLaunch', InvokeChannel.SessionsCreate, { ...validCreate, agentLaunch: { mode: 'new' } }],
    ['create: unknown agent', InvokeChannel.SessionsCreate, { ...validCreate, agentType: 'gemini', agentLaunch: { mode: 'new' } }],
    [
      'create: agent with a startup command',
      InvokeChannel.SessionsCreate,
      { ...validCreate, agentType: 'claude-code', agentLaunch: { mode: 'new' }, startup: { mode: 'command', command: 'ls' } },
    ],
    ['create: unknown launch mode', InvokeChannel.SessionsCreate, { ...validCreate, agentType: 'codex', agentLaunch: { mode: 'yolo' } }],
    ['create: resume without id', InvokeChannel.SessionsCreate, { ...validCreate, agentType: 'codex', agentLaunch: { mode: 'resume' } }],
    [
      'create: resume id with shell metacharacters',
      InvokeChannel.SessionsCreate,
      { ...validCreate, agentType: 'claude-code', agentLaunch: { mode: 'resume', externalSessionId: 'abc; rm -rf ~' } },
    ],
    [
      'create: resume id starting with a dash (option injection)',
      InvokeChannel.SessionsCreate,
      { ...validCreate, agentType: 'claude-code', agentLaunch: { mode: 'resume', externalSessionId: '--dangerously-skip-permissions' } },
    ],
    [
      'create: resume id with newline',
      InvokeChannel.SessionsCreate,
      { ...validCreate, agentType: 'claude-code', agentLaunch: { mode: 'resume', externalSessionId: 'abc\nrm -rf ~' } },
    ],
    [
      'create: oversized resume id',
      InvokeChannel.SessionsCreate,
      { ...validCreate, agentType: 'codex', agentLaunch: { mode: 'resume', externalSessionId: 'a'.repeat(129) } },
    ],
    ['restart: unknown agentAction', InvokeChannel.SessionsRestart, { id: ID, runStartupCommand: false, agentAction: 'auto', ...SIZE }],
    ['create: relative cwd', InvokeChannel.SessionsCreate, { ...validCreate, workingDirectory: 'src' }],
    [
      'create: newline in command',
      InvokeChannel.SessionsCreate,
      { ...validCreate, startup: { mode: 'command', command: 'echo a\nrm -rf ~' } },
    ],
    [
      'create: escape in command',
      InvokeChannel.SessionsCreate,
      { ...validCreate, startup: { mode: 'command', command: 'echo \u001b[31m' } },
    ],
    ['create: empty command', InvokeChannel.SessionsCreate, { ...validCreate, startup: { mode: 'command', command: '  ' } }],
    [
      'create: oversized command',
      InvokeChannel.SessionsCreate,
      { ...validCreate, startup: { mode: 'command', command: 'x'.repeat(4097) } },
    ],
    ['create: missing size', InvokeChannel.SessionsCreate, { projectId: PROJECT, agentType: 'shell', startup: { mode: 'shell' } }],
    ['rename: bad id', InvokeChannel.SessionsRename, { id: '1', name: 'x' }],
    ['rename: empty name', InvokeChannel.SessionsRename, { id: ID, name: '   ' }],
    ['stop: confirm missing', InvokeChannel.SessionsStop, { id: ID }],
    ['stop: confirm false', InvokeChannel.SessionsStop, { id: ID, confirm: false }],
    ['stop: confirm "true"', InvokeChannel.SessionsStop, { id: ID, confirm: 'true' }],
    ['delete: confirm missing', InvokeChannel.SessionsDelete, { id: ID }],
    ['delete: bad id', InvokeChannel.SessionsDelete, { id: 'x', confirm: true }],
    ['restart: runStartupCommand missing', InvokeChannel.SessionsRestart, { id: ID, ...SIZE }],
    ['restart: bad size', InvokeChannel.SessionsRestart, { id: ID, runStartupCommand: false, cols: 0, rows: 24 }],
    ['adopt: foreign session name', InvokeChannel.SessionsAdopt, { sessionName: 'work', projectId: PROJECT, name: 'x' }],
    [
      'adopt: injection in name',
      InvokeChannel.SessionsAdopt,
      { sessionName: 'termhub_a;kill-server', projectId: PROJECT, name: 'x' },
    ],
    ['adopt: bad project', InvokeChannel.SessionsAdopt, { sessionName: 'termhub_a', projectId: 'p', name: 'x' }],
    ['select-session: bad id', InvokeChannel.WorkspaceSelectSession, { sessionId: 'abc' }],
    ['select-session: no payload', InvokeChannel.WorkspaceSelectSession, undefined],
  ])('%s -> VALIDATION_ERROR, service never called', async (_label, channel, payload) => {
    const { sessions, workspace, invoke } = setup();
    const result = (await invoke(channel, payload)) as { ok: boolean; error?: { code: string; message: string } };
    expect(result).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    expect(result.error?.message).not.toContain('rm -rf');
    expect(result.error?.message).not.toContain('dangerously');
    for (const fn of Object.values(sessions)) expect(fn).not.toHaveBeenCalled();
    expect(workspace.selectSession).not.toHaveBeenCalled();
  });

  it('forwards valid requests with parsed (trimmed) values', async () => {
    const { sessions, workspace, invoke } = setup();
    await expect(invoke(InvokeChannel.SessionsList)).resolves.toMatchObject({ ok: true });
    await invoke(InvokeChannel.SessionsCreate, {
      ...validCreate,
      name: '  Dev  ',
      startup: { mode: 'command', command: ' npm run dev ' },
    });
    expect(sessions.create).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Dev', startup: { mode: 'command', command: 'npm run dev' } }),
    );
    await invoke(InvokeChannel.SessionsCreate, {
      ...validCreate,
      agentType: 'claude-code',
      agentLaunch: { mode: 'resume', externalSessionId: '  0b6f3c2e-6b1f-4f5e-9a51-7a4f7f0f2d11 ' },
    });
    expect(sessions.create).toHaveBeenLastCalledWith(
      expect.objectContaining({
        agentType: 'claude-code',
        agentLaunch: { mode: 'resume', externalSessionId: '0b6f3c2e-6b1f-4f5e-9a51-7a4f7f0f2d11' },
      }),
    );
    await invoke(InvokeChannel.SessionsCreate, { ...validCreate, agentType: 'codex', agentLaunch: { mode: 'continue-last' } });
    expect(sessions.create).toHaveBeenLastCalledWith(expect.objectContaining({ agentType: 'codex', agentLaunch: { mode: 'continue-last' } }));
    await invoke(InvokeChannel.SessionsRestart, { id: ID, runStartupCommand: false, agentAction: 'resume', ...SIZE });
    expect(sessions.restart).toHaveBeenLastCalledWith({ id: ID, runStartupCommand: false, agentAction: 'resume', ...SIZE });
    await invoke(InvokeChannel.SessionsRename, { id: ID, name: 'New' });
    expect(sessions.rename).toHaveBeenCalledWith(ID, 'New');
    await invoke(InvokeChannel.SessionsStop, { id: ID, confirm: true });
    expect(sessions.stop).toHaveBeenCalledWith(ID);
    await invoke(InvokeChannel.SessionsRestart, { id: ID, runStartupCommand: true, ...SIZE });
    expect(sessions.restart).toHaveBeenCalledWith({ id: ID, runStartupCommand: true, ...SIZE });
    await expect(invoke(InvokeChannel.SessionsDelete, { id: ID, confirm: true })).resolves.toEqual({
      ok: true,
      data: undefined,
    });
    expect(sessions.delete).toHaveBeenCalledWith(ID);
    await invoke(InvokeChannel.SessionsAdopt, { sessionName: 'termhub_a', projectId: PROJECT, name: 'A' });
    expect(sessions.adopt).toHaveBeenCalledWith({ sessionName: 'termhub_a', projectId: PROJECT, name: 'A' });
    await invoke(InvokeChannel.WorkspaceSelectSession, { sessionId: null });
    expect(workspace.selectSession).toHaveBeenCalledWith(null);
  });

  it('maps domain errors', async () => {
    const { sessions, invoke } = setup();
    sessions.delete.mockRejectedValueOnce(new SessionIsLiveError('delete'));
    await expect(invoke(InvokeChannel.SessionsDelete, { id: ID, confirm: true })).resolves.toMatchObject({
      ok: false,
      error: { code: 'SESSION_IS_LIVE' },
    });
  });

  it('untrusted sender -> FORBIDDEN_SENDER on every channel, service never called', async () => {
    const { sessions, workspace, invoke, handlers } = setup(false);
    for (const channel of handlers.keys()) {
      await expect(invoke(channel, { id: ID, confirm: true })).resolves.toMatchObject({
        ok: false,
        error: { code: 'FORBIDDEN_SENDER' },
      });
    }
    expect(handlers.size).toBe(11);
    for (const fn of Object.values(sessions)) expect(fn).not.toHaveBeenCalled();
    expect(workspace.selectSession).not.toHaveBeenCalled();
  });
});
