import { describe, expect, it, vi } from 'vitest';
import { InvokeChannel } from '@termhub/shared';
import type { Logger } from '../logger';
import type { AppContext } from '../services/app-context';
import { createIpcRegistrar, type IpcMainLike } from './ipc-helper';
import type { MainIpcRegistrar } from './index';
import { registerUpdateHandlers } from './updates';

type Listener = (event: unknown, ...args: unknown[]) => unknown;

function setup(trusted = true) {
  const handlers = new Map<string, Listener>();
  const ipcMain: IpcMainLike<unknown, unknown> = {
    handle: (channel, listener) => void handlers.set(channel, listener),
    on: () => undefined,
  };
  const logger: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const ipc = createIpcRegistrar({ ipcMain, isTrustedSender: () => trusted, logger });
  const status = { enabled: true, state: 'idle' };
  const updates = {
    status: vi.fn(() => status),
    checkNow: vi.fn(async () => status),
    setEnabled: vi.fn((enabled: boolean) => ({ ...status, enabled })),
  };
  registerUpdateHandlers(ipc as unknown as MainIpcRegistrar, { updates } as unknown as AppContext);
  const invoke = (channel: string, ...args: unknown[]) =>
    handlers.get(channel)!({ sender: { id: 1 } }, ...args) as Promise<{ ok: boolean; data?: unknown; error?: { code: string } }>;
  return { invoke, updates, status };
}

describe('updates IPC handlers', () => {
  it('get-status / check-now take no payload', async () => {
    const { invoke, updates, status } = setup();
    await expect(invoke(InvokeChannel.UpdatesGetStatus)).resolves.toEqual({ ok: true, data: status });
    await expect(invoke(InvokeChannel.UpdatesCheckNow)).resolves.toEqual({ ok: true, data: status });
    expect(updates.checkNow).toHaveBeenCalledTimes(1);
  });

  it('set-enabled accepts only { enabled: boolean } (strict)', async () => {
    const { invoke, updates } = setup();
    for (const bad of [undefined, {}, { enabled: 'false' }, { enabled: true, url: 'https://evil.example' }]) {
      await expect(invoke(InvokeChannel.UpdatesSetEnabled, bad)).resolves.toMatchObject({
        ok: false,
        error: { code: 'VALIDATION_ERROR' },
      });
    }
    expect(updates.setEnabled).not.toHaveBeenCalled();
    await expect(invoke(InvokeChannel.UpdatesSetEnabled, { enabled: false })).resolves.toMatchObject({
      ok: true,
      data: { enabled: false },
    });
    expect(updates.setEnabled).toHaveBeenCalledWith(false);
  });

  it('untrusted sender -> FORBIDDEN_SENDER on every channel, nothing called', async () => {
    const { invoke, updates } = setup(false);
    for (const [channel, arg] of [
      [InvokeChannel.UpdatesGetStatus, undefined],
      [InvokeChannel.UpdatesCheckNow, undefined],
      [InvokeChannel.UpdatesSetEnabled, { enabled: false }],
    ] as const) {
      await expect(invoke(channel, arg)).resolves.toMatchObject({ ok: false, error: { code: 'FORBIDDEN_SENDER' } });
    }
    expect(updates.status).not.toHaveBeenCalled();
    expect(updates.checkNow).not.toHaveBeenCalled();
    expect(updates.setEnabled).not.toHaveBeenCalled();
  });
});
