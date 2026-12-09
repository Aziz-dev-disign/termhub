import { app, BrowserWindow, dialog, Menu, type BaseWindow, type MessageBoxOptions } from 'electron';
import { APP_DISPLAY_NAME } from '@termhub/shared/constants';
import { EventChannel, type MenuCommand, type MenuCommandEvent } from '@termhub/shared';
import { createQuitRequestHandler } from '../lifecycle/quit-confirmation';
import { describeError, type Logger } from '../logger';
import type { AppContext } from '../services/app-context';
import { buildAppMenuTemplate } from './app-menu-template';

type MenuContext = Pick<AppContext, 'config' | 'senderValidator' | 'general' | 'language'>;

/**
 * Builds and sets the native application menu. Call once, after `ready`.
 * Menu commands are pushed to the renderer as `menu:command` events; Main
 * never acts on them itself (closing a pane is a renderer detach).
 *
 * Settings lot 6: labels follow the interface language; the menu is rebuilt
 * (same ids, roles, accelerators and handlers) each time the language is set.
 * Returns the unsubscribe of that rebuild.
 */
export function installAppMenu(ctx: MenuContext, logger: Logger): () => void {
  // Display name only: `app.name` stays the package name, because it decides
  // the userData directory (the database location must not move).
  app.setAboutPanelOptions({ applicationName: APP_DISPLAY_NAME, applicationVersion: app.getVersion() });
  // One quit handler for every rebuild: "one dialog at a time" survives a language change.
  const requestQuit = createMenuQuitHandler(ctx, logger);
  const setMenu = (): void => {
    const template = buildAppMenuTemplate({
      appName: APP_DISPLAY_NAME,
      m: ctx.language.messages().menu,
      isDev: ctx.config.devServerUrl !== null,
      sendCommand: (command, window) => sendMenuCommand(ctx, logger, command, window),
      requestQuit,
    });
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  };
  setMenu();
  return ctx.language.onChanged(() => setMenu());
}

/**
 * Settings lot 3: ⌘Q / TermHub > Quit. `dialog.showMessageBox` and
 * `app.quit` are looked up at call time (e2e tests stub the dialog with
 * `app.evaluate`).
 */
function createMenuQuitHandler(ctx: Pick<AppContext, 'general' | 'language'>, logger: Logger): () => void {
  const handle = createQuitRequestHandler({
    getPreferences: () => ctx.general.getPreferences(),
    getMessages: () => ctx.language.messages().quitConfirmation,
    disableConfirmation: () => {
      ctx.general.setPreferences({ patch: { confirmBeforeQuit: false } });
    },
    showMessageBox: (options: MessageBoxOptions) => {
      const window = BrowserWindow.getFocusedWindow();
      return window && !window.isDestroyed() ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options);
    },
    quit: () => app.quit(),
    logger,
  });
  return () => {
    handle().catch((err: unknown) => logger.error('quit request failed', { error: describeError(err) }));
  };
}

/**
 * Target: the window the menu was used from, else the focused window, else
 * the only window (a programmatic `MenuItem.click()` passes no window).
 * Only a live webContents created by TermHub receives the event.
 */
function sendMenuCommand(
  ctx: Pick<AppContext, 'senderValidator'>,
  logger: Logger,
  command: MenuCommand,
  window: BaseWindow | undefined,
): void {
  const all = BrowserWindow.getAllWindows();
  const target =
    (window ? BrowserWindow.fromId(window.id) : null) ??
    BrowserWindow.getFocusedWindow() ??
    (all.length === 1 ? all[0] : null);
  if (!target || target.isDestroyed() || !ctx.senderValidator.isTrustedContents(target.webContents)) {
    logger.warn('menu command without target window', { command });
    return;
  }
  const event: MenuCommandEvent = { command };
  target.webContents.send(EventChannel.MenuCommand, event);
}
