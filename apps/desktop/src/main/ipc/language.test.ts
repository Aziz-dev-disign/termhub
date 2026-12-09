import { describe, expect, it, vi } from 'vitest';
import { InvokeChannel } from '@termhub/shared';
import type { Logger } from '../logger';
import type { AppContext } from '../services/app-context';
import { DatabaseUnavailableError } from '../services/errors';
import { createIpcRegistrar, type IpcMainLike } from './ipc-helper';
import type { MainIpcRegistrar } from './index';
import { registerLanguageHandlers } from './language';

type Listener = (event: unknown, ...args: unknown[]) => unknown;

const STATE = { preference: 'system', resolved: 'en' };

function setup(options: { trusted?: boolean } = {}) {
  const handlers = new Map<string, Listener>();
  const ipcMain: IpcMainLike<unknown, unknown> = {
    handle: (channel, listener) => void handlers.set(channel, listener),
    on: () => undefined,
  };
  const logger: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const ipc = createIpcRegistrar({ ipcMain, isTrustedSender: () => options.trusted ?? true, logger });
  const language = { getState: vi.fn(() => STATE), set: vi.fn(() => STATE) };
  registerLanguageHandlers(ipc as unknown as MainIpcRegistrar, { language } as unknown as AppContext);
  const invoke = (channel: string, ...payload: unknown[]) => handlers.get(channel)!({ sender: { id: 1 } }, ...payload);
  return { language, invoke, handlers };
}

describe('language:* IPC', () => {
  it('registers the 2 channels of the contract', () => {
    const { handlers } = setup();
    expect([...handlers.keys()].sort()).toEqual(
      Object.values(InvokeChannel)
        .filter((c) => c.startsWith('language:'))
        .sort(),
    );
    expect(handlers.size).toBe(2);
  });

  it('get-state takes no payload', async () => {
    const { language, invoke } = setup();
    await expect(invoke(InvokeChannel.LanguageGetState)).resolves.toEqual({ ok: true, data: STATE });
    expect(language.getState).toHaveBeenCalled();
  });

  it.each([{ preference: 'system' }, { preference: 'en' }, { preference: 'fr' }])(
    'set forwards a valid payload %j',
    async (payload) => {
      const { language, invoke } = setup();
      await expect(invoke(InvokeChannel.LanguageSet, payload)).resolves.toEqual({ ok: true, data: STATE });
      expect(language.set).toHaveBeenCalledWith(payload);
    },
  );

  it.each([
    ['unsupported language', { preference: 'de' }],
    ['region tag', { preference: 'fr-FR' }],
    ['upper case', { preference: 'FR' }],
    ['resolved instead of preference', { resolved: 'fr' }],
    ['extra key', { preference: 'fr', resolved: 'fr' }],
    ['missing preference', {}],
    ['not an object', 'fr'],
    ['null', null],
  ])('set: %s -> VALIDATION_ERROR, service never called', async (_label, payload) => {
    const { language, invoke } = setup();
    await expect(invoke(InvokeChannel.LanguageSet, payload)).resolves.toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_ERROR' },
    });
    expect(language.set).not.toHaveBeenCalled();
  });

  it('DATABASE_UNAVAILABLE is mapped', async () => {
    const { language, invoke } = setup();
    language.set.mockImplementation(() => {
      throw new DatabaseUnavailableError();
    });
    await expect(invoke(InvokeChannel.LanguageSet, { preference: 'fr' })).resolves.toMatchObject({
      ok: false,
      error: { code: 'DATABASE_UNAVAILABLE' },
    });
  });

  it('untrusted sender -> FORBIDDEN_SENDER for every channel, nothing called', async () => {
    const { language, invoke, handlers } = setup({ trusted: false });
    for (const channel of handlers.keys()) {
      await expect(invoke(channel, { preference: 'fr' })).resolves.toMatchObject({
        ok: false,
        error: { code: 'FORBIDDEN_SENDER' },
      });
    }
    expect(language.getState).not.toHaveBeenCalled();
    expect(language.set).not.toHaveBeenCalled();
  });
});
