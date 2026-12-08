import { describe, expect, it, vi } from 'vitest';
import { InvokeChannel } from '@termhub/shared';
import type { Logger } from '../logger';
import type { AppContext } from '../services/app-context';
import { registerTerminalArtHandlers } from './terminal-art';
import { createIpcRegistrar, type IpcMainLike } from './ipc-helper';
import type { MainIpcRegistrar } from './index';

type Listener = (event: unknown, ...args: unknown[]) => unknown;

function setup(trusted = true) {
  const handlers = new Map<string, Listener>();
  const ipcMain: IpcMainLike<unknown, unknown> = {
    handle: (channel, listener) => void handlers.set(channel, listener),
    on: () => undefined,
  };
  const logger: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const ipc = createIpcRegistrar({ ipcMain, isTrustedSender: () => trusted, logger });
  const terminalArt = {
    getPreferences: vi.fn(() => ({ enabled: false, imageId: null })),
    setPreferences: vi.fn((req) => req),
    listImages: vi.fn(() => []),
    importImage: vi.fn(async () => ({ id: 'i1', importedAt: 1 })),
    deleteImage: vi.fn(async () => ({ deleted: true })),
    getRendered: vi.fn(async () => ({ available: false, reason: 'disabled' })),
  };
  registerTerminalArtHandlers(ipc as unknown as MainIpcRegistrar, { terminalArt } as unknown as AppContext);
  const invoke = (channel: string, ...payload: unknown[]) => handlers.get(channel)!({ sender: { id: 1 } }, ...payload);
  return { terminalArt, invoke, handlers };
}

describe('terminal-art:* IPC', () => {
  it('get-preferences / list-images take no payload', async () => {
    const { terminalArt, invoke } = setup();
    await expect(invoke(InvokeChannel.TerminalArtGetPreferences)).resolves.toEqual({
      ok: true,
      data: { enabled: false, imageId: null },
    });
    await expect(invoke(InvokeChannel.TerminalArtListImages)).resolves.toEqual({ ok: true, data: [] });
    expect(terminalArt.getPreferences).toHaveBeenCalled();
    expect(terminalArt.listImages).toHaveBeenCalled();
  });

  it('set-preferences forwards a valid payload', async () => {
    const { terminalArt, invoke } = setup();
    await expect(invoke(InvokeChannel.TerminalArtSetPreferences, { enabled: true, imageId: 'default-diamond' })).resolves.toEqual({
      ok: true,
      data: { enabled: true, imageId: 'default-diamond' },
    });
    expect(terminalArt.setPreferences).toHaveBeenCalledWith({ enabled: true, imageId: 'default-diamond' });
  });

  it.each([
    ['set-preferences: missing enabled', InvokeChannel.TerminalArtSetPreferences, { imageId: null }],
    ['set-preferences: unknown extra key', InvokeChannel.TerminalArtSetPreferences, { enabled: true, imageId: null, extra: 1 }],
    ['import-image: missing extension', InvokeChannel.TerminalArtImportImage, { data: 'AA==' }],
    ['import-image: bad extension', InvokeChannel.TerminalArtImportImage, { data: 'AA==', extension: 'gif' }],
    ['delete-image: missing imageId', InvokeChannel.TerminalArtDeleteImage, {}],
    ['get-rendered: columns too small', InvokeChannel.TerminalArtGetRendered, { columns: 1 }],
    ['get-rendered: columns too large', InvokeChannel.TerminalArtGetRendered, { columns: 10_000 }],
  ])('%s -> VALIDATION_ERROR, service never called', async (_label, channel, payload) => {
    const { invoke } = setup();
    await expect(invoke(channel, payload)).resolves.toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
  });

  it('import-image / delete-image / get-rendered forward valid payloads', async () => {
    const { terminalArt, invoke } = setup();
    await expect(invoke(InvokeChannel.TerminalArtImportImage, { data: 'AA==', extension: 'png' })).resolves.toEqual({
      ok: true,
      data: { id: 'i1', importedAt: 1 },
    });
    await expect(invoke(InvokeChannel.TerminalArtDeleteImage, { imageId: 'i1' })).resolves.toEqual({
      ok: true,
      data: { deleted: true },
    });
    await expect(invoke(InvokeChannel.TerminalArtGetRendered, { columns: 40 })).resolves.toEqual({
      ok: true,
      data: { available: false, reason: 'disabled' },
    });
  });

  it('untrusted sender -> FORBIDDEN_SENDER for every channel, service never called', async () => {
    const { terminalArt, invoke, handlers } = setup(false);
    expect(handlers.size).toBe(6);
    for (const channel of handlers.keys()) {
      await expect(invoke(channel, { columns: 40, imageId: 'x', enabled: true, data: 'AA==', extension: 'png' })).resolves.toMatchObject({
        ok: false,
        error: { code: 'FORBIDDEN_SENDER' },
      });
    }
    expect(terminalArt.getPreferences).not.toHaveBeenCalled();
    expect(terminalArt.setPreferences).not.toHaveBeenCalled();
    expect(terminalArt.listImages).not.toHaveBeenCalled();
    expect(terminalArt.importImage).not.toHaveBeenCalled();
    expect(terminalArt.deleteImage).not.toHaveBeenCalled();
    expect(terminalArt.getRendered).not.toHaveBeenCalled();
  });
});
