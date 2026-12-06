import { describe, expect, it, vi } from 'vitest';
import { InvokeChannel } from '@termhub/shared';
import type { Logger } from '../logger';
import type { AppContext } from '../services/app-context';
import { createIpcRegistrar, type IpcMainLike } from './ipc-helper';
import type { MainIpcRegistrar } from './index';
import { registerSystemHandlers } from './system';

type Listener = (event: unknown, ...args: unknown[]) => unknown;

function setup(trusted: boolean) {
  const handlers = new Map<string, Listener>();
  const ipcMain: IpcMainLike<unknown, unknown> = {
    handle: (channel, listener) => void handlers.set(channel, listener),
    on: () => undefined,
  };
  const logger: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const ipc = createIpcRegistrar({ ipcMain, isTrustedSender: () => trusted, logger });
  registerSystemHandlers(ipc as unknown as MainIpcRegistrar, { systemInfo: { getInfo: vi.fn() } } as unknown as AppContext);
  const paste = vi.fn();
  const invoke = (payload?: unknown) =>
    handlers.get(InvokeChannel.EditPaste)!({ sender: { id: 1, paste } }, payload) as Promise<{ ok: boolean; error?: { code: string } }>;
  return { invoke, paste };
}

describe('edit:paste', () => {
  it('runs the native paste on the calling webContents only (no clipboard data crosses IPC)', async () => {
    const { invoke, paste } = setup(true);
    await expect(invoke()).resolves.toEqual({ ok: true, data: undefined });
    expect(paste).toHaveBeenCalledTimes(1);
  });

  it('untrusted sender -> FORBIDDEN_SENDER, nothing pasted', async () => {
    const { invoke, paste } = setup(false);
    await expect(invoke()).resolves.toMatchObject({ ok: false, error: { code: 'FORBIDDEN_SENDER' } });
    expect(paste).not.toHaveBeenCalled();
  });
});
