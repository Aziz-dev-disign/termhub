import { describe, expect, it, vi } from 'vitest';
import { InvokeChannel } from '@termhub/shared';
import type { Logger } from '../logger';
import type { AppContext } from '../services/app-context';
import type { ChangesService } from '../services/changes-service';
import { NotOnDiskError, OutsideRepositoryError, ProjectNotFoundError, StaleScanError } from '../services/errors';
import { createIpcRegistrar, type IpcMainLike } from './ipc-helper';
import type { MainIpcRegistrar } from './index';
import { registerChangesHandlers } from './changes';

const PID = '3b241101-e2bb-4255-8caf-4136c566a962';
const SCAN = '9c858901-8a57-4791-81fe-4c455b099bc9';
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
  const service = {
    list: vi.fn(async () => ({ state: 'not-repository', projectId: PID, checkedAt: 1 })),
    diff: vi.fn(async () => ({ kind: 'stale', scanId: SCAN, entryId: 'e0' })),
    reveal: vi.fn(async () => undefined),
    releaseSender: vi.fn(),
  };
  registerChangesHandlers(ipc as unknown as MainIpcRegistrar, { changes: service as unknown as ChangesService } as AppContext);
  const destroyed = new Map<number, () => void>();
  const senders = new Map<number, { id: number; once: (event: string, cb: () => void) => void }>();
  const senderFor = (id: number) => {
    let sender = senders.get(id);
    if (!sender) {
      sender = { id, once: vi.fn((event: string, cb: () => void) => void (event === 'destroyed' && destroyed.set(id, cb))) };
      senders.set(id, sender);
    }
    return sender;
  };
  const invoke = (channel: string, payload: unknown, senderId = 1) =>
    handlers.get(channel)!({ sender: senderFor(senderId) }, payload) as Promise<Result>;
  return { service, invoke, destroyed, senderFor };
}

const IDS = { projectId: PID, scanId: SCAN, entryId: 'e0' };

describe('changes IPC', () => {
  it('registers the three channels', () => {
    const { invoke } = setup();
    for (const channel of [InvokeChannel.ChangesList, InvokeChannel.ChangesDiff, InvokeChannel.ChangesReveal]) {
      expect(() => invoke(channel, {})).not.toThrow();
    }
  });

  it('routes list, diff (with the sender id) and reveal', async () => {
    const { service, invoke } = setup();
    await expect(invoke(InvokeChannel.ChangesList, { projectId: PID, force: true })).resolves.toEqual({
      ok: true,
      data: { state: 'not-repository', projectId: PID, checkedAt: 1 },
    });
    expect(service.list).toHaveBeenCalledWith({ projectId: PID, force: true });
    await expect(invoke(InvokeChannel.ChangesDiff, IDS, 7)).resolves.toEqual({
      ok: true,
      data: { kind: 'stale', scanId: SCAN, entryId: 'e0' },
    });
    expect(service.diff).toHaveBeenCalledWith(IDS, 7);
    await expect(invoke(InvokeChannel.ChangesReveal, IDS)).resolves.toEqual({ ok: true, data: undefined });
    expect(service.reveal).toHaveBeenCalledWith(IDS);
  });

  it('a destroyed window releases its in-flight diff (listener registered once per window)', async () => {
    const { service, invoke, destroyed, senderFor } = setup();
    await invoke(InvokeChannel.ChangesDiff, IDS, 3);
    await invoke(InvokeChannel.ChangesDiff, IDS, 3);
    expect(senderFor(3).once).toHaveBeenCalledTimes(1);
    destroyed.get(3)?.();
    expect(service.releaseSender).toHaveBeenCalledWith(3);
  });

  it.each([
    [InvokeChannel.ChangesList, 'no payload', undefined],
    [InvokeChannel.ChangesList, 'path key', { projectId: PID, path: '/etc' }],
    [InvokeChannel.ChangesList, 'directory key', { projectId: PID, directory: '/etc' }],
    [InvokeChannel.ChangesList, 'path as project id', { projectId: '/etc' }],
    [InvokeChannel.ChangesList, 'force not boolean', { projectId: PID, force: 'yes' }],
    [InvokeChannel.ChangesDiff, 'path key', { ...IDS, path: '/etc/passwd' }],
    [InvokeChannel.ChangesDiff, 'root key', { ...IDS, root: '/' }],
    [InvokeChannel.ChangesDiff, 'traversal entry id', { ...IDS, entryId: '../../etc/passwd' }],
    [InvokeChannel.ChangesDiff, 'entry id too long', { ...IDS, entryId: 'e123456' }],
    [InvokeChannel.ChangesDiff, 'non-uuid scan id', { ...IDS, scanId: 'scan-1' }],
    [InvokeChannel.ChangesDiff, 'missing entry id', { projectId: PID, scanId: SCAN }],
    [InvokeChannel.ChangesReveal, 'path key', { ...IDS, path: '/Applications/Calculator.app' }],
    [InvokeChannel.ChangesReveal, 'absolutePath key', { ...IDS, absolutePath: '/etc' }],
    [InvokeChannel.ChangesReveal, 'string payload', '/etc'],
  ])('%s: %s -> VALIDATION_ERROR, service never called', async (channel, _label, payload) => {
    const { service, invoke } = setup();
    const result = await invoke(channel, payload);
    expect(result).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    expect(result.error?.message).not.toContain('/etc');
    expect(service.list).not.toHaveBeenCalled();
    expect(service.diff).not.toHaveBeenCalled();
    expect(service.reveal).not.toHaveBeenCalled();
  });

  it.each([InvokeChannel.ChangesList, InvokeChannel.ChangesDiff, InvokeChannel.ChangesReveal])(
    '%s: untrusted sender -> FORBIDDEN_SENDER',
    async (channel) => {
      const { service, invoke } = setup(false);
      const payload = channel === InvokeChannel.ChangesList ? { projectId: PID } : IDS;
      await expect(invoke(channel, payload)).resolves.toMatchObject({ ok: false, error: { code: 'FORBIDDEN_SENDER' } });
      expect(service.list).not.toHaveBeenCalled();
      expect(service.diff).not.toHaveBeenCalled();
      expect(service.reveal).not.toHaveBeenCalled();
    },
  );

  it('maps service errors to their codes', async () => {
    const { service, invoke } = setup();
    service.list.mockRejectedValueOnce(new ProjectNotFoundError());
    await expect(invoke(InvokeChannel.ChangesList, { projectId: PID })).resolves.toMatchObject({
      error: { code: 'PROJECT_NOT_FOUND' },
    });
    for (const [err, code] of [
      [new StaleScanError(), 'STALE_SCAN'],
      [new NotOnDiskError(), 'NOT_ON_DISK'],
      [new OutsideRepositoryError(), 'OUTSIDE_REPOSITORY'],
    ] as const) {
      service.reveal.mockRejectedValueOnce(err);
      await expect(invoke(InvokeChannel.ChangesReveal, IDS)).resolves.toMatchObject({ ok: false, error: { code } });
    }
  });
});
