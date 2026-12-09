import type { MessageBoxReturnValue } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_GENERAL_PREFERENCES, type GeneralPreferences } from '@termhub/shared';
import type { Logger } from '../logger';
import {
  CANCEL_BUTTON_INDEX,
  createQuitRequestHandler,
  QUIT_BUTTON_INDEX,
  QUIT_CONFIRMATION_OPTIONS,
} from './quit-confirmation';

function setup(preferences: Partial<GeneralPreferences> = {}, answer?: Partial<MessageBoxReturnValue>) {
  const logger: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const deps = {
    getPreferences: vi.fn(() => ({ ...DEFAULT_GENERAL_PREFERENCES, ...preferences })),
    disableConfirmation: vi.fn(),
    showMessageBox: vi.fn(
      async (): Promise<MessageBoxReturnValue> => ({ response: CANCEL_BUTTON_INDEX, checkboxChecked: false, ...answer }),
    ),
    quit: vi.fn(),
    logger,
  };
  return { deps, request: createQuitRequestHandler(deps) };
}

describe('quit confirmation (⌘Q / TermHub > Quit)', () => {
  it('the dialog: Quit / Cancel, Cancel is the default and the Esc answer, "Don\'t ask again", sessions keep running', () => {
    expect(QUIT_CONFIRMATION_OPTIONS.buttons).toEqual(['Quit', 'Cancel']);
    expect(QUIT_CONFIRMATION_OPTIONS.buttons?.[QUIT_BUTTON_INDEX]).toBe('Quit');
    expect(QUIT_CONFIRMATION_OPTIONS.defaultId).toBe(CANCEL_BUTTON_INDEX);
    expect(QUIT_CONFIRMATION_OPTIONS.cancelId).toBe(CANCEL_BUTTON_INDEX);
    expect(QUIT_CONFIRMATION_OPTIONS.checkboxLabel).toBe("Don't ask again");
    expect(QUIT_CONFIRMATION_OPTIONS.detail).toMatch(/tmux sessions keep running/);
    expect(QUIT_CONFIRMATION_OPTIONS.detail).toMatch(/detached/);
  });

  it('confirmation off: quits at once, no dialog', async () => {
    const { deps, request } = setup({ confirmBeforeQuit: false });
    await request();
    expect(deps.showMessageBox).not.toHaveBeenCalled();
    expect(deps.quit).toHaveBeenCalledTimes(1);
  });

  it('Cancel: keeps running, nothing saved', async () => {
    const { deps, request } = setup({}, { response: CANCEL_BUTTON_INDEX, checkboxChecked: true });
    await request();
    expect(deps.showMessageBox).toHaveBeenCalledWith(expect.objectContaining({ buttons: ['Quit', 'Cancel'] }));
    expect(deps.quit).not.toHaveBeenCalled();
    expect(deps.disableConfirmation).not.toHaveBeenCalled();
  });

  it('Quit: quits without saving anything', async () => {
    const { deps, request } = setup({}, { response: QUIT_BUTTON_INDEX, checkboxChecked: false });
    await request();
    expect(deps.disableConfirmation).not.toHaveBeenCalled();
    expect(deps.quit).toHaveBeenCalledTimes(1);
  });

  it('Quit + "Don\'t ask again": saves the preference, then quits', async () => {
    const { deps, request } = setup({}, { response: QUIT_BUTTON_INDEX, checkboxChecked: true });
    await request();
    expect(deps.disableConfirmation).toHaveBeenCalledTimes(1);
    expect(deps.quit).toHaveBeenCalledTimes(1);
    expect(deps.disableConfirmation.mock.invocationCallOrder[0]).toBeLessThan(deps.quit.mock.invocationCallOrder[0]!);
  });

  it('a preference that cannot be saved does not block the quit (logged)', async () => {
    const { deps, request } = setup({}, { response: QUIT_BUTTON_INDEX, checkboxChecked: true });
    deps.disableConfirmation.mockImplementation(() => {
      throw new Error('database unavailable');
    });
    await request();
    expect(deps.quit).toHaveBeenCalledTimes(1);
    expect(deps.logger.warn).toHaveBeenCalled();
  });

  it('a dialog failure does not quit (logged)', async () => {
    const { deps, request } = setup();
    deps.showMessageBox.mockRejectedValueOnce(new Error('no display'));
    await request();
    expect(deps.quit).not.toHaveBeenCalled();
    expect(deps.logger.error).toHaveBeenCalled();
  });

  it('a second ⌘Q while the dialog is open is ignored; a later one asks again', async () => {
    const { deps, request } = setup();
    let answer!: (value: MessageBoxReturnValue) => void;
    deps.showMessageBox.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const first = request();
    await request();
    expect(deps.showMessageBox).toHaveBeenCalledTimes(1);
    answer({ response: CANCEL_BUTTON_INDEX, checkboxChecked: false });
    await first;
    await request();
    expect(deps.showMessageBox).toHaveBeenCalledTimes(2);
    expect(deps.quit).not.toHaveBeenCalled();
  });
});
