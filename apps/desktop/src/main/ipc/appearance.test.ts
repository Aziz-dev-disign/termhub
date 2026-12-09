import { describe, expect, it, vi } from 'vitest';

const electron = vi.hoisted(() => ({
  fromWebContents: vi.fn(),
  showSaveDialog: vi.fn(),
}));
vi.mock('electron', () => ({
  BrowserWindow: { fromWebContents: electron.fromWebContents },
  dialog: { showSaveDialog: electron.showSaveDialog },
}));

import { BUILTIN_TERMINAL_THEMES, InvokeChannel } from '@termhub/shared';
import type { Logger } from '../logger';
import type { AppContext } from '../services/app-context';
import { ThemeNotFoundError } from '../services/errors';
import { registerAppearanceHandlers, saveDialogFor } from './appearance';
import { createIpcRegistrar, type IpcMainLike } from './ipc-helper';
import type { MainIpcRegistrar } from './index';

type Listener = (event: unknown, ...args: unknown[]) => unknown;

const ID = '3b241101-e2bb-4255-8caf-4136c566a962';
const STATE = { global: {}, behavior: {}, customThemes: [], projectOverrides: {}, sessionOverrides: {} };
const THEME = { ...(BUILTIN_TERMINAL_THEMES[0] as object), id: 'mine', name: 'Mine' };

function setup(trusted = true) {
  const handlers = new Map<string, Listener>();
  const ipcMain: IpcMainLike<unknown, unknown> = {
    handle: (channel, listener) => void handlers.set(channel, listener),
    on: () => undefined,
  };
  const logger: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const ipc = createIpcRegistrar({ ipcMain, isTrustedSender: () => trusted, logger });
  const appearance = {
    getState: vi.fn(() => STATE),
    setGlobal: vi.fn(() => STATE),
    setBehavior: vi.fn(() => STATE),
    setProject: vi.fn(() => STATE),
    setSession: vi.fn(() => STATE),
    saveTheme: vi.fn(() => STATE),
    deleteTheme: vi.fn(() => STATE),
    exportTheme: vi.fn(async (_req: unknown, choose: (name: string) => Promise<string | null>) => {
      const path = await choose('mine.json');
      return path === null ? { saved: false } : { saved: true, fileName: 'mine.json' };
    }),
  };
  const choosePath = vi.fn(async (_name: string): Promise<string | null> => '/tmp/mine.json');
  const chooseFactory = vi.fn(() => choosePath);
  registerAppearanceHandlers(ipc as unknown as MainIpcRegistrar, { appearance } as unknown as AppContext, chooseFactory);
  const event = { sender: { id: 1 } };
  const invoke = (channel: string, ...payload: unknown[]) => handlers.get(channel)!(event, ...payload);
  return { appearance, invoke, handlers, chooseFactory, choosePath, event };
}

const VALID: Array<[string, string, unknown, keyof ReturnType<typeof setup>['appearance']]> = [
  ['set-global', InvokeChannel.AppearanceSetGlobal, { patch: { fontSize: 14, themeId: 'nord' } }, 'setGlobal'],
  ['set-behavior', InvokeChannel.AppearanceSetBehavior, { patch: { scrollback: 2000 } }, 'setBehavior'],
  ['set-project', InvokeChannel.AppearanceSetProject, { projectId: ID, overrides: {} }, 'setProject'],
  ['set-session', InvokeChannel.AppearanceSetSession, { sessionId: ID, overrides: { cursorStyle: 'bar' } }, 'setSession'],
  ['save-theme', InvokeChannel.AppearanceSaveTheme, { theme: THEME, replace: false }, 'saveTheme'],
  ['delete-theme', InvokeChannel.AppearanceDeleteTheme, { themeId: 'mine', replacementThemeId: 'termhub' }, 'deleteTheme'],
];

describe('appearance:* IPC', () => {
  it('registers the 8 channels of the contract', () => {
    const { handlers } = setup();
    expect([...handlers.keys()].sort()).toEqual(
      Object.values(InvokeChannel)
        .filter((c) => c.startsWith('appearance:'))
        .sort(),
    );
    expect(handlers.size).toBe(8);
  });

  it('get-state takes no payload', async () => {
    const { appearance, invoke } = setup();
    await expect(invoke(InvokeChannel.AppearanceGetState)).resolves.toEqual({ ok: true, data: STATE });
    expect(appearance.getState).toHaveBeenCalled();
  });

  it.each(VALID)('%s forwards a valid payload and returns the state', async (_label, channel, payload, method) => {
    const { appearance, invoke } = setup();
    await expect(invoke(channel, payload)).resolves.toEqual({ ok: true, data: STATE });
    expect(appearance[method]).toHaveBeenCalledWith(payload);
  });

  it.each([
    ['set-global: unknown key', InvokeChannel.AppearanceSetGlobal, { patch: { fontSize: 14, shell: '/bin/sh' } }],
    ['set-global: font size out of range', InvokeChannel.AppearanceSetGlobal, { patch: { fontSize: 99 } }],
    ['set-global: CSS in font name', InvokeChannel.AppearanceSetGlobal, { patch: { fontFamily: 'x"; background:url(y)' } }],
    ['set-global: missing patch', InvokeChannel.AppearanceSetGlobal, {}],
    ['set-behavior: scrollback too large', InvokeChannel.AppearanceSetBehavior, { patch: { scrollback: 10_000_000 } }],
    ['set-project: not a uuid', InvokeChannel.AppearanceSetProject, { projectId: '../x', overrides: {} }],
    ['set-session: bad theme id', InvokeChannel.AppearanceSetSession, { sessionId: ID, overrides: { themeId: '../x' } }],
    ['save-theme: missing replace', InvokeChannel.AppearanceSaveTheme, { theme: THEME }],
    ['save-theme: extra key in theme', InvokeChannel.AppearanceSaveTheme, { theme: { ...THEME, cmd: 'x' }, replace: true }],
    ['delete-theme: missing replacement', InvokeChannel.AppearanceDeleteTheme, { themeId: 'mine' }],
    ['export-theme: path instead of id', InvokeChannel.AppearanceExportTheme, { themeId: '/etc/passwd' }],
    ['export-theme: extra filePath', InvokeChannel.AppearanceExportTheme, { themeId: 'nord', filePath: '/tmp/x' }],
  ])('%s -> VALIDATION_ERROR, service never called', async (_label, channel, payload) => {
    const { appearance, invoke } = setup();
    await expect(invoke(channel, payload)).resolves.toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    for (const fn of Object.values(appearance)) expect(fn).not.toHaveBeenCalled();
  });

  it('export-theme uses a save dialog bound to the calling event', async () => {
    const { appearance, invoke, chooseFactory, choosePath, event } = setup();
    await expect(invoke(InvokeChannel.AppearanceExportTheme, { themeId: 'mine' })).resolves.toEqual({
      ok: true,
      data: { saved: true, fileName: 'mine.json' },
    });
    expect(chooseFactory).toHaveBeenCalledWith(event);
    expect(choosePath).toHaveBeenCalledWith('mine.json');
    expect(appearance.exportTheme).toHaveBeenCalledWith({ themeId: 'mine' }, choosePath);
  });

  it('domain errors are mapped (THEME_NOT_FOUND)', async () => {
    const { appearance, invoke } = setup();
    appearance.deleteTheme.mockImplementation(() => {
      throw new ThemeNotFoundError();
    });
    await expect(
      invoke(InvokeChannel.AppearanceDeleteTheme, { themeId: 'mine', replacementThemeId: 'termhub' }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'THEME_NOT_FOUND' } });
  });

  it('untrusted sender -> FORBIDDEN_SENDER for every channel, service never called', async () => {
    const { appearance, invoke, handlers } = setup(false);
    for (const channel of handlers.keys()) {
      await expect(invoke(channel, { themeId: 'nord' })).resolves.toMatchObject({
        ok: false,
        error: { code: 'FORBIDDEN_SENDER' },
      });
    }
    for (const fn of Object.values(appearance)) expect(fn).not.toHaveBeenCalled();
  });
});

describe('saveDialogFor', () => {
  it('opens a JSON save sheet on the sender window with the default name', async () => {
    const window = { id: 7 };
    electron.fromWebContents.mockReturnValue(window);
    electron.showSaveDialog.mockResolvedValue({ canceled: false, filePath: '/Users/me/nord.json' });
    const sender = { id: 1 };
    await expect(saveDialogFor({ sender } as never)('nord.json')).resolves.toBe('/Users/me/nord.json');
    expect(electron.fromWebContents).toHaveBeenCalledWith(sender);
    expect(electron.showSaveDialog).toHaveBeenCalledWith(
      window,
      expect.objectContaining({ defaultPath: 'nord.json', filters: [{ name: 'JSON', extensions: ['json'] }] }),
    );
  });

  it('cancelled (or no path) -> null', async () => {
    electron.fromWebContents.mockReturnValue(null);
    electron.showSaveDialog.mockResolvedValue({ canceled: true, filePath: '' });
    await expect(saveDialogFor({ sender: {} } as never)('x.json')).resolves.toBeNull();
    electron.showSaveDialog.mockResolvedValue({ canceled: false, filePath: '' });
    await expect(saveDialogFor({ sender: {} } as never)('x.json')).resolves.toBeNull();
    // Without a window: app-modal dialog (options only).
    expect(electron.showSaveDialog).toHaveBeenLastCalledWith(expect.objectContaining({ defaultPath: 'x.json' }));
  });

  it('title: English by default, the given (localized) title otherwise', async () => {
    electron.fromWebContents.mockReturnValue(null);
    electron.showSaveDialog.mockResolvedValue({ canceled: true, filePath: '' });
    await saveDialogFor({ sender: {} } as never)('x.json');
    expect(electron.showSaveDialog).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Export terminal theme' }));
    await saveDialogFor({ sender: {} } as never, 'Exporter le thème du terminal')('x.json');
    expect(electron.showSaveDialog).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: 'Exporter le thème du terminal' }),
    );
  });
});
