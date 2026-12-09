import type { MessageBoxOptions, MessageBoxReturnValue } from 'electron';
import type { GeneralPreferences } from '@termhub/shared';
import { en, type MainMessages } from '../i18n/en';
import { describeError, type Logger } from '../logger';

/** Button indexes of the quit confirmation (Cancel is the default and the Esc answer). */
export const QUIT_BUTTON_INDEX = 0;
export const CANCEL_BUTTON_INDEX = 1;

/** Options of the quit confirmation in the given language (Settings lot 6). */
export function quitConfirmationOptions(m: MainMessages['quitConfirmation'] = en.quitConfirmation): MessageBoxOptions {
  return {
    type: 'question',
    buttons: [m.quit, m.cancel],
    defaultId: CANCEL_BUTTON_INDEX,
    cancelId: CANCEL_BUTTON_INDEX,
    message: m.message,
    detail: m.detail,
    checkboxLabel: m.dontAskAgain,
    checkboxChecked: false,
    noLink: true,
  };
}

export interface QuitConfirmationDeps {
  /** Current General preferences (the defaults when the database is unavailable). */
  getPreferences: () => GeneralPreferences;
  /** Dialog texts in the current language (read when the dialog opens). English when omitted. */
  getMessages?: () => MainMessages['quitConfirmation'];
  /** Persists "Don't ask again" (broadcasts `general:changed`); may throw. */
  disableConfirmation: () => void;
  /** Native message box, attached to the focused window when there is one. */
  showMessageBox: (options: MessageBoxOptions) => Promise<MessageBoxReturnValue>;
  /** `app.quit()`: goes through `before-quit` (clients detached, tmux sessions kept). */
  quit: () => void;
  logger: Logger;
}

/**
 * Settings lot 3 — the explicit quit action (⌘Q / TermHub > Quit TermHub).
 * Only this path asks: closing the window, the Dock menu, a system shutdown
 * or logout, a signal and `app.quit()` called by code all go straight to
 * `before-quit`. Quitting never stops tmux sessions either way.
 *
 * Returns the handler for the menu item. A second ⌘Q while the dialog is
 * open is ignored (one dialog at a time).
 */
export function createQuitRequestHandler(deps: QuitConfirmationDeps): () => Promise<void> {
  let asking = false;
  return async () => {
    if (asking) return;
    if (!deps.getPreferences().confirmBeforeQuit) {
      deps.quit();
      return;
    }
    asking = true;
    let answer: MessageBoxReturnValue;
    try {
      answer = await deps.showMessageBox(quitConfirmationOptions(deps.getMessages?.()));
    } catch (err) {
      // No dialog could be shown: do not quit behind the user's back.
      deps.logger.error('quit confirmation failed', { error: describeError(err) });
      return;
    } finally {
      asking = false;
    }
    if (answer.response !== QUIT_BUTTON_INDEX) return;
    if (answer.checkboxChecked) {
      try {
        deps.disableConfirmation();
      } catch (err) {
        // The user chose to quit: a preference that could not be saved must not block it.
        deps.logger.warn('"Don\'t ask again" could not be saved', { error: describeError(err) });
      }
    }
    deps.quit();
  };
}
