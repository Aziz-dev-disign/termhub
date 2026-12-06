import { describe, expect, it, vi } from 'vitest';
import { InvokeChannel, type GitStatus } from '@termhub/shared';
import type { Logger } from '../logger';
import type { AppContext } from '../services/app-context';
import { ProjectNotFoundError, SessionRecordNotFoundError } from '../services/errors';
import type { GitService } from '../services/git-service';
import { createIpcRegistrar, type IpcMainLike } from './ipc-helper';
import type { MainIpcRegistrar } from './index';
import { registerGitHandlers } from './git';

const PID = '3b241101-e2bb-4255-8caf-4136c566a962';
type Listener = (event: unknown, ...args: unknown[]) => unknown;
type Result = { ok: boolean; data?: unknown; error?: { code: string; message: string } };

function setup(trusted = true) {
  const handlers = new Map<string, Listener>();
  const ipcMain: IpcMainLike<unknown, unknown> = {
    handle: (channel, listener) => void handlers.set(channel, listener),
    on: () => undefined,
  };
  const logger: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const ipc = createIpcRegistrar({ ipcMain, isTrustedSender: () => trusted, logger });
  const status = vi.fn(async (): Promise<GitStatus> => ({ state: 'not-repository', directory: '/p', checkedAt: 1 }));
  registerGitHandlers(ipc as unknown as MainIpcRegistrar, { git: { status } as unknown as GitService } as AppContext);
  const invoke = (payload: unknown) => handlers.get(InvokeChannel.GitStatus)!({ sender: { id: 1 } }, payload) as Promise<Result>;
  return { status, invoke };
}

describe('git:status', () => {
  it('forwards a valid request and returns the status', async () => {
    const { status, invoke } = setup();
    await expect(invoke({ projectId: PID, force: true })).resolves.toEqual({
      ok: true,
      data: { state: 'not-repository', directory: '/p', checkedAt: 1 },
    });
    expect(status).toHaveBeenCalledWith({ projectId: PID, force: true });
    await invoke({ sessionId: PID });
    expect(status).toHaveBeenLastCalledWith({ sessionId: PID });
  });

  it.each([
    ['no payload', undefined],
    ['empty', {}],
    ['both ids', { projectId: PID, sessionId: PID }],
    ['path instead of id', { projectId: '/etc' }],
    ['traversal id', { sessionId: '../../etc' }],
    ['extra directory field', { projectId: PID, directory: '/etc' }],
    ['extra command field', { projectId: PID, args: ['push'] }],
    ['force not boolean', { projectId: PID, force: 'yes' }],
    ['string payload', '/Users'],
  ])('%s -> VALIDATION_ERROR, service never called', async (_label, payload) => {
    const { status, invoke } = setup();
    const result = await invoke(payload);
    expect(result).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    expect(result.error?.message).not.toContain('/etc');
    expect(status).not.toHaveBeenCalled();
  });

  it('untrusted sender -> FORBIDDEN_SENDER', async () => {
    const { status, invoke } = setup(false);
    await expect(invoke({ projectId: PID })).resolves.toMatchObject({ ok: false, error: { code: 'FORBIDDEN_SENDER' } });
    expect(status).not.toHaveBeenCalled();
  });

  it('unknown project / session ids map to their codes', async () => {
    const { status, invoke } = setup();
    status.mockRejectedValueOnce(new ProjectNotFoundError());
    await expect(invoke({ projectId: PID })).resolves.toMatchObject({ ok: false, error: { code: 'PROJECT_NOT_FOUND' } });
    status.mockRejectedValueOnce(new SessionRecordNotFoundError());
    await expect(invoke({ sessionId: PID })).resolves.toMatchObject({ ok: false, error: { code: 'SESSION_RECORD_NOT_FOUND' } });
  });
});
