import { describe, expect, it, vi } from 'vitest';

const electron = vi.hoisted(() => ({ openExternal: vi.fn(async () => undefined) }));
vi.mock('electron', () => ({ shell: { openExternal: electron.openExternal } }));

import { InvokeChannel } from '@termhub/shared';
import type { Logger } from '../logger';
import type { AppContext } from '../services/app-context';
import { LoginItemFailedError, LoginItemUnsupportedError } from '../services/errors';
import { LOGIN_ITEMS_SETTINGS_URL, registerGeneralHandlers } from './general';
import { createIpcRegistrar, type IpcMainLike } from './ipc-helper';
import type { MainIpcRegistrar } from './index';

type Listener = (event: unknown, ...args: unknown[]) => unknown;

const STATE = {
  preferences: { restoreWorkspace: true, confirmBeforeQuit: true, confirmSessionDeletion: true },
  loginItem: { supported: false, reason: 'development' },
};

function setup(options: { trusted?: boolean; useDefaultOpenExternal?: boolean } = {}) {
  const handlers = new Map<string, Listener>();
  const ipcMain: IpcMainLike<unknown, unknown> = {
    handle: (channel, listener) => void handlers.set(channel, listener),
    on: () => undefined,
  };
  const logger: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const ipc = createIpcRegistrar({ ipcMain, isTrustedSender: () => options.trusted ?? true, logger });
  const general = {
    getState: vi.fn(() => STATE),
    setPreferences: vi.fn(() => STATE),
    setLaunchAtLogin: vi.fn(() => STATE),
  };
  const openExternal = vi.fn(async (_url: string) => undefined);
  const ctx = { general } as unknown as AppContext;
  if (options.useDefaultOpenExternal) registerGeneralHandlers(ipc as unknown as MainIpcRegistrar, ctx);
  else registerGeneralHandlers(ipc as unknown as MainIpcRegistrar, ctx, openExternal);
  const invoke = (channel: string, ...payload: unknown[]) => handlers.get(channel)!({ sender: { id: 1 } }, ...payload);
  return { general, invoke, handlers, openExternal };
}

describe('general:* IPC', () => {
  it('registers the 4 channels of the contract', () => {
    const { handlers } = setup();
    expect([...handlers.keys()].sort()).toEqual(
      Object.values(InvokeChannel)
        .filter((c) => c.startsWith('general:'))
        .sort(),
    );
    expect(handlers.size).toBe(4);
  });

  it('get-state takes no payload', async () => {
    const { general, invoke } = setup();
    await expect(invoke(InvokeChannel.GeneralGetState)).resolves.toEqual({ ok: true, data: STATE });
    expect(general.getState).toHaveBeenCalled();
  });

  it.each([
    [InvokeChannel.GeneralSetPreferences, { patch: { confirmBeforeQuit: false } }, 'setPreferences'],
    [InvokeChannel.GeneralSetPreferences, { patch: {} }, 'setPreferences'],
    [
      InvokeChannel.GeneralSetPreferences,
      { patch: { restoreWorkspace: false, confirmBeforeQuit: true, confirmSessionDeletion: false } },
      'setPreferences',
    ],
    [InvokeChannel.GeneralSetLaunchAtLogin, { enabled: true }, 'setLaunchAtLogin'],
  ] as const)('%s forwards a valid payload %j', async (channel, payload, method) => {
    const { general, invoke } = setup();
    await expect(invoke(channel, payload)).resolves.toEqual({ ok: true, data: STATE });
    expect(general[method]).toHaveBeenCalledWith(payload);
  });

  it.each([
    ['set-preferences: unknown key', InvokeChannel.GeneralSetPreferences, { patch: { confirmProjectDeletion: false } }],
    ['set-preferences: not a boolean', InvokeChannel.GeneralSetPreferences, { patch: { confirmBeforeQuit: 'no' } }],
    ['set-preferences: missing patch', InvokeChannel.GeneralSetPreferences, {}],
    ['set-preferences: extra key', InvokeChannel.GeneralSetPreferences, { patch: {}, launchAtLogin: true }],
    ['set-launch-at-login: missing', InvokeChannel.GeneralSetLaunchAtLogin, {}],
    ['set-launch-at-login: not a boolean', InvokeChannel.GeneralSetLaunchAtLogin, { enabled: 1 }],
    ['set-launch-at-login: path', InvokeChannel.GeneralSetLaunchAtLogin, { enabled: true, path: '/bin/sh' }],
  ])('%s -> VALIDATION_ERROR, service never called', async (_label, channel, payload) => {
    const { general, invoke } = setup();
    await expect(invoke(channel, payload)).resolves.toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    for (const fn of Object.values(general)) expect(fn).not.toHaveBeenCalled();
  });

  it.each([
    [new LoginItemUnsupportedError('development'), 'LOGIN_ITEM_UNSUPPORTED'],
    [new LoginItemFailedError('Operation not permitted'), 'LOGIN_ITEM_FAILED'],
  ])('login item errors are mapped (%s)', async (error, code) => {
    const { general, invoke } = setup();
    general.setLaunchAtLogin.mockImplementation(() => {
      throw error;
    });
    await expect(invoke(InvokeChannel.GeneralSetLaunchAtLogin, { enabled: true })).resolves.toEqual({
      ok: false,
      error: { code, message: error.message },
    });
  });

  it('open-login-items-settings opens the fixed System Settings URL and ignores any argument', async () => {
    const { invoke, openExternal } = setup();
    await expect(invoke(InvokeChannel.GeneralOpenLoginItemsSettings, 'https://evil.example')).resolves.toEqual({
      ok: true,
      data: { opened: true },
    });
    expect(openExternal).toHaveBeenCalledTimes(1);
    expect(openExternal).toHaveBeenCalledWith('x-apple.systempreferences:com.apple.LoginItems-Settings.extension');
    expect(LOGIN_ITEMS_SETTINGS_URL).toBe('x-apple.systempreferences:com.apple.LoginItems-Settings.extension');
  });

  it('by default uses shell.openExternal (looked up at call time)', async () => {
    const { invoke } = setup({ useDefaultOpenExternal: true });
    await invoke(InvokeChannel.GeneralOpenLoginItemsSettings);
    expect(electron.openExternal).toHaveBeenCalledWith(LOGIN_ITEMS_SETTINGS_URL);
  });

  it('a failure to open System Settings is an INTERNAL_ERROR without details', async () => {
    const { invoke, openExternal } = setup();
    openExternal.mockRejectedValueOnce(new Error('LSOpenURLsWithRole() failed for /secret/path'));
    await expect(invoke(InvokeChannel.GeneralOpenLoginItemsSettings)).resolves.toEqual({
      ok: false,
      error: { code: 'INTERNAL_ERROR', message: 'Internal error' },
    });
  });

  it('untrusted sender -> FORBIDDEN_SENDER for every channel, nothing called', async () => {
    const { general, invoke, handlers, openExternal } = setup({ trusted: false });
    for (const channel of handlers.keys()) {
      await expect(invoke(channel, { enabled: true })).resolves.toMatchObject({
        ok: false,
        error: { code: 'FORBIDDEN_SENDER' },
      });
    }
    for (const fn of Object.values(general)) expect(fn).not.toHaveBeenCalled();
    expect(openExternal).not.toHaveBeenCalled();
  });
});
