import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_UI_APPEARANCE, InvokeChannel } from '@termhub/shared';
import type { Logger } from '../logger';
import type { AppContext } from '../services/app-context';
import { DatabaseUnavailableError } from '../services/errors';
import { createIpcRegistrar, type IpcMainLike } from './ipc-helper';
import type { MainIpcRegistrar } from './index';
import { registerUiAppearanceHandlers } from './ui-appearance';

type Listener = (event: unknown, ...args: unknown[]) => unknown;

const STATE = { appearance: DEFAULT_UI_APPEARANCE, resolvedTheme: 'dark' };

function setup(options: { trusted?: boolean } = {}) {
  const handlers = new Map<string, Listener>();
  const ipcMain: IpcMainLike<unknown, unknown> = {
    handle: (channel, listener) => void handlers.set(channel, listener),
    on: () => undefined,
  };
  const logger: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const ipc = createIpcRegistrar({ ipcMain, isTrustedSender: () => options.trusted ?? true, logger });
  const uiAppearance = { getState: vi.fn(() => STATE), set: vi.fn(() => STATE) };
  registerUiAppearanceHandlers(ipc as unknown as MainIpcRegistrar, { uiAppearance } as unknown as AppContext);
  const invoke = (channel: string, ...payload: unknown[]) => handlers.get(channel)!({ sender: { id: 1 } }, ...payload);
  return { uiAppearance, invoke, handlers };
}

describe('ui-appearance:* IPC', () => {
  it('registers the 2 channels of the contract', () => {
    const { handlers } = setup();
    expect([...handlers.keys()].sort()).toEqual(
      Object.values(InvokeChannel)
        .filter((c) => c.startsWith('ui-appearance:'))
        .sort(),
    );
    expect(handlers.size).toBe(2);
  });

  it('get-state takes no payload', async () => {
    const { uiAppearance, invoke } = setup();
    await expect(invoke(InvokeChannel.UiAppearanceGetState)).resolves.toEqual({ ok: true, data: STATE });
    expect(uiAppearance.getState).toHaveBeenCalled();
  });

  it.each([
    { patch: { theme: 'light' } },
    { patch: {} },
    { patch: { accentColor: '#abcDEF' } },
    { patch: { theme: 'system', accentColor: '#9B80F5', uiFontSize: 'larger', motion: 'reduced' } },
  ])('set forwards a valid payload %j', async (payload) => {
    const { uiAppearance, invoke } = setup();
    await expect(invoke(InvokeChannel.UiAppearanceSet, payload)).resolves.toEqual({ ok: true, data: STATE });
    expect(uiAppearance.set).toHaveBeenCalledWith(payload);
  });

  it.each([
    ['unknown theme', { patch: { theme: 'sepia' } }],
    ['short hex', { patch: { accentColor: '#fff' } }],
    ['css injection', { patch: { accentColor: '#9B80F5; background:url(x)' } }],
    ['named color', { patch: { accentColor: 'violet' } }],
    ['font size number', { patch: { uiFontSize: 14 } }],
    ['unknown motion', { patch: { motion: 'off' } }],
    ['unknown key', { patch: { density: 'compact' } }],
    ['missing patch', {}],
    ['extra key', { patch: {}, resolvedTheme: 'light' }],
    ['not an object', 'light'],
  ])('set: %s -> VALIDATION_ERROR, service never called', async (_label, payload) => {
    const { uiAppearance, invoke } = setup();
    await expect(invoke(InvokeChannel.UiAppearanceSet, payload)).resolves.toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_ERROR' },
    });
    expect(uiAppearance.set).not.toHaveBeenCalled();
  });

  it('DATABASE_UNAVAILABLE is mapped', async () => {
    const { uiAppearance, invoke } = setup();
    uiAppearance.set.mockImplementation(() => {
      throw new DatabaseUnavailableError();
    });
    await expect(invoke(InvokeChannel.UiAppearanceSet, { patch: { theme: 'light' } })).resolves.toMatchObject({
      ok: false,
      error: { code: 'DATABASE_UNAVAILABLE' },
    });
  });

  it('untrusted sender -> FORBIDDEN_SENDER for every channel, nothing called', async () => {
    const { uiAppearance, invoke, handlers } = setup({ trusted: false });
    for (const channel of handlers.keys()) {
      await expect(invoke(channel, { patch: { theme: 'light' } })).resolves.toMatchObject({
        ok: false,
        error: { code: 'FORBIDDEN_SENDER' },
      });
    }
    expect(uiAppearance.getState).not.toHaveBeenCalled();
    expect(uiAppearance.set).not.toHaveBeenCalled();
  });
});
