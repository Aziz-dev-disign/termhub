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

describe('Phase 10 system handlers', () => {
  function setupPhase10(trusted = true) {
    const handlers = new Map<string, Listener>();
    const ipcMain: IpcMainLike<unknown, unknown> = {
      handle: (channel, listener) => void handlers.set(channel, listener),
      on: () => undefined,
    };
    const logger: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const ipc = createIpcRegistrar({ ipcMain, isTrustedSender: () => trusted, logger });
    const ctx = {
      systemInfo: { getInfo: vi.fn() },
      tmuxRecheck: { recheck: vi.fn(async () => ({ tmux: { available: true } })) },
      devImport: {
        getCandidate: vi.fn(async () => ({ available: true, projects: 2, sessions: 1 })),
        importDevData: vi.fn(async () => {
          const { ImportNotAvailableError } = await import('../services/errors');
          throw new ImportNotAvailableError('No data from the development version of TermHub was found.');
        }),
      },
    };
    registerSystemHandlers(ipc as unknown as MainIpcRegistrar, ctx as unknown as AppContext);
    const invoke = (channel: string, ...args: unknown[]) =>
      handlers.get(channel)!({ sender: { id: 1 } }, ...args) as Promise<{ ok: boolean; data?: unknown; error?: { code: string } }>;
    return { invoke, ctx };
  }

  it('system:recheck-tmux takes no payload and returns SystemInfo', async () => {
    const { invoke, ctx } = setupPhase10();
    await expect(invoke(InvokeChannel.SystemRecheckTmux)).resolves.toEqual({ ok: true, data: { tmux: { available: true } } });
    expect(ctx.tmuxRecheck.recheck).toHaveBeenCalledTimes(1);
  });

  it('system:get-import-candidate returns counts only', async () => {
    const { invoke } = setupPhase10();
    await expect(invoke(InvokeChannel.SystemGetImportCandidate)).resolves.toEqual({
      ok: true,
      data: { available: true, projects: 2, sessions: 1 },
    });
  });

  it('system:import-dev-data requires {confirm:true} (strict); never accepts a path', async () => {
    const { invoke, ctx } = setupPhase10();
    for (const bad of [undefined, {}, { confirm: false }, { confirm: true, path: '/tmp/x.db' }]) {
      await expect(invoke(InvokeChannel.SystemImportDevData, bad)).resolves.toMatchObject({
        ok: false,
        error: { code: 'VALIDATION_ERROR' },
      });
    }
    expect(ctx.devImport.importDevData).not.toHaveBeenCalled();
    await expect(invoke(InvokeChannel.SystemImportDevData, { confirm: true })).resolves.toMatchObject({
      ok: false,
      error: { code: 'IMPORT_NOT_AVAILABLE' },
    });
  });

  it('untrusted sender -> FORBIDDEN_SENDER on every Phase 10 channel', async () => {
    const { invoke, ctx } = setupPhase10(false);
    for (const channel of [InvokeChannel.SystemRecheckTmux, InvokeChannel.SystemGetImportCandidate]) {
      await expect(invoke(channel)).resolves.toMatchObject({ ok: false, error: { code: 'FORBIDDEN_SENDER' } });
    }
    await expect(invoke(InvokeChannel.SystemImportDevData, { confirm: true })).resolves.toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN_SENDER' },
    });
    expect(ctx.tmuxRecheck.recheck).not.toHaveBeenCalled();
    expect(ctx.devImport.importDevData).not.toHaveBeenCalled();
  });
});
