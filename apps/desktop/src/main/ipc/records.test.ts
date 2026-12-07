import { describe, expect, it, vi } from 'vitest';
import { InvokeChannel } from '@termhub/shared';
import type { Logger } from '../logger';
import type { AppContext } from '../services/app-context';
import { RecordNotUnreadableError } from '../services/errors';
import { createIpcRegistrar, type IpcMainLike } from './ipc-helper';
import type { MainIpcRegistrar } from './index';
import { registerRecordHandlers } from './records';

type Listener = (event: unknown, ...args: unknown[]) => unknown;
type Result = { ok: boolean; data?: unknown; error?: { code: string; message: string } };

function setup(trusted: boolean) {
  const handlers = new Map<string, Listener>();
  const ipcMain: IpcMainLike<unknown, unknown> = {
    handle: (channel, listener) => void handlers.set(channel, listener),
    on: () => undefined,
  };
  const logger: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const ipc = createIpcRegistrar({ ipcMain, isTrustedSender: () => trusted, logger });
  const records = { list: vi.fn(async () => []), delete: vi.fn(async () => ({ deleted: true as const })) };
  registerRecordHandlers(ipc as unknown as MainIpcRegistrar, { records } as unknown as AppContext);
  const invoke = (channel: string, payload?: unknown) =>
    handlers.get(channel)!({ sender: { id: 1 } }, payload) as Promise<Result>;
  return { invoke, records };
}

describe('records IPC (Phase 8 review fix)', () => {
  it('list-unreadable returns the service listing', async () => {
    const { invoke, records } = setup(true);
    await expect(invoke(InvokeChannel.RecordsListUnreadable)).resolves.toEqual({ ok: true, data: [] });
    expect(records.list).toHaveBeenCalledTimes(1);
  });

  it('delete-unreadable requires the strict confirmed request', async () => {
    const { invoke, records } = setup(true);
    const req = { table: 'sessions', id: 's1', confirm: true };
    await expect(invoke(InvokeChannel.RecordsDeleteUnreadable, req)).resolves.toEqual({ ok: true, data: { deleted: true } });
    expect(records.delete).toHaveBeenCalledWith(req);
    for (const bad of [
      { table: 'sessions', id: 's1' },
      { table: 'sessions', id: 's1', confirm: false },
      { table: 'preferences', id: 's1', confirm: true },
      { table: 'sessions', id: 's1', confirm: true, extra: 1 },
    ]) {
      await expect(invoke(InvokeChannel.RecordsDeleteUnreadable, bad)).resolves.toMatchObject({
        ok: false,
        error: { code: 'VALIDATION_ERROR' },
      });
    }
    expect(records.delete).toHaveBeenCalledTimes(1);
  });

  it('maps service refusals to their codes', async () => {
    const { invoke, records } = setup(true);
    records.delete.mockRejectedValueOnce(new RecordNotUnreadableError());
    await expect(
      invoke(InvokeChannel.RecordsDeleteUnreadable, { table: 'projects', id: 'p', confirm: true }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'RECORD_NOT_UNREADABLE' } });
  });

  it('untrusted sender -> FORBIDDEN_SENDER, service never called', async () => {
    const { invoke, records } = setup(false);
    await expect(invoke(InvokeChannel.RecordsListUnreadable)).resolves.toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN_SENDER' },
    });
    await expect(
      invoke(InvokeChannel.RecordsDeleteUnreadable, { table: 'sessions', id: 's1', confirm: true }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'FORBIDDEN_SENDER' } });
    expect(records.list).not.toHaveBeenCalled();
    expect(records.delete).not.toHaveBeenCalled();
  });
});
